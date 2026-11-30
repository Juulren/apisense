// Apisense hive node: listens with the INMP441, learns the hive's usual sound, judges each window and
// builds the 8-byte uplink. It leaves by one of two ways, chosen by what is saved on the board:
//
//   USB (nothing saved)  the message is printed as `UPLINK <hex>` and apisense_audio/bridge.py can
//                        forward it to `lora-uplink`; the PC gives the time.
//   Wi-Fi (configured    the node takes the time from the internet, keeps each message in flash
//   with provision.py)   until `node-uplink` answers for it, and prints `COLA <hex>`, which the
//                        bridge ignores, so nothing is stored twice. Wi-Fi is off while listening.
//
// docs/PLAN_NODO_SOLAR.md has the plan. A LoRa radio would replace sendUplink().
//
// Wiring, channel choice, gain and DC filter are the ones of capture_inmp441, so what the node hears
// is what the recordings used to develop the detector hear:
//     INMP441  SCK -> GPIO14   WS -> GPIO15   SD -> GPIO32   VDD -> 3V3   GND -> GND
//
// Two builds:
//   field (default)   60 s window every 10 min, 7 days of learning
//   bench (-DAPISENSE_BENCH)  5 s windows back to back, "1 day" of learning (about 3 minutes):
//                     ONLY to check that the chain works. It says nothing about detection.
//   quick (-DAPISENSE_QUICK)  60 s windows back to back, ready after 30 of them (about 31 minutes). A
//                     short first baseline of one part of one day: expect changes of the day to look different.
// Changing build erases what was learned (windows of different length are not comparable).
//
// Serial, 921600, text lines. No password and no key is ever printed.
//   board -> PC   BOOT ... | CANAL ... | NEEDTIME | WINDOW key=value ... | UPLINK <16 hex> | COLA <16 hex>
//                 | NET ... | LOG ... | INFO ... | ERROR ...
//   PC -> board   TIME <unix seconds> | RESET | STATUS | ID | LOG | LOG clear | COLA borrar
//                 | CFG ssid|pass|url|key <value> | CFG show | CFG clear
//                 | SCAN (list the networks in range)
//                 | PAUSA (stop sending by itself, to be set up; answered once it is idle)
//                 | PRUEBA ssid|pass <value> (a network to try, kept in memory only) | PRUEBA (try it now,
//                   or the saved one when none was given)
//
// The board's BOOT button, held 5 to 15 seconds and let go (the LED lights while letting go counts),
// restarts the learning like RESET does. Wi-Fi settings and the key stay.
//
// Not done yet: sleep and power budget, temperature and battery sensors, the radio.
#include <ESP_I2S.h>
#include <Preferences.h>
#include <esp_mac.h>
#include <new>

#include "../apisense_edge/edge_payload.h"
#include "../apisense_edge/edge_storage.h"
#include "../apisense_edge/edge_wifi.h"

#ifdef APISENSE_BENCH
static const uint32_t WINDOW_SECONDS = 5;
static const uint32_t CYCLE_SECONDS = 0;  // back to back
static const int LEARN_DAYS = 1;
static const int LEARN_STRIDE = 1;
static const char *MODE = "bench";
#elif defined(APISENSE_QUICK)
static const uint32_t WINDOW_SECONDS = 60;  // the field's window length
static const uint32_t CYCLE_SECONDS = 0;    // back to back: ready after 30 windows, about 31 minutes
static const int LEARN_DAYS = 1;
static const int LEARN_STRIDE = 1;
static const char *MODE = "rapido";
#else
static const uint32_t WINDOW_SECONDS = 60;
static const uint32_t CYCLE_SECONDS = 600;
static const int LEARN_DAYS = 7;
static const int LEARN_STRIDE = 2;  // 18 windows per slot and day; every 2nd one makes 63 in 7 days (64 fit)
static const char *MODE = "campo";
#endif

static const int PIN_SCK = 14;
static const int PIN_WS = 15;
static const int PIN_SD = 32;
static const int PREFERRED_CHANNEL = 1;
static const int BLOCK_SAMPLES = 256;
static const int GAIN_SHIFT = 14;       // as capture_inmp441
static const float DC_R = 0.995f;       // as capture_inmp441
// A dead line reads as digital silence (about -120 dB) and a floating one as one bit of noise (about -90 dB).
// The recordings made so far sit near -44 dB, far above this.
static const float DEAD_MIC_DB = -85.0f;
static const uint32_t FEATURE_VERSION = 1;  // raise it when the features or the audio path change
static const uint32_t TIME_MIN = 1700000000UL, TIME_MAX = 4102444800UL;  // 2023 .. 2100
static const int RMS_MEAN = 2 * apisense::kBands;  // index of rms_db_mean in the window features
static const int SAVE_EVERY = 12;       // windows between flash writes: a power cut costs at most this many

// HTTPS runs on the loop task and the default 8 KB left little room for it. Each send logs what was
// left over (pila_libre), to be checked on the board.
SET_LOOP_TASK_STACK_SIZE(12 * 1024);

static I2SClass i2s;
static int channel = PREFERRED_CHANNEL;
static int32_t raw[BLOCK_SAMPLES * 2];
static int16_t block[BLOCK_SAMPLES];
static float prevX = 0.0f, prevY = 0.0f;
static bool primed = false;

static apisense::FrameAnalyzer analyzer;
static apisense::WindowAccumulator window;
// About 55 KB, most of it the learning windows. With Wi-Fi linked in it no longer fits in the fixed
// memory, so setup() asks the heap for it. Not earlier: before setup() the chip's large block of
// memory is not free yet, and the node restarted for ever.
static apisense::EdgeNode *node = nullptr;  // never null once setup() went past its first lines
static apisense::EdgeStorage store;
static uint8_t uplinkCounter = 0;
static int sinceSave = 0;
static uint32_t lastStartMs = 0;
static bool first = true;

static const int PIN_BUTTON = 0;  // BOOT
static const int PIN_LED = 2;     // the DevKit's blue LED
static const uint32_t WIFI_TIMEOUT_MS = 20000, TIME_TIMEOUT_MS = 10000;
static const int BATCHES_PER_SESSION = 30;  // a full queue, well within what the server takes at once

static apisense::NodeSettings settings;
static apisense::LittleFsQueue queueFiles;
static apisense::Outbox outbox(queueFiles);
static apisense::DiagLog diag;
static apisense::Backoff backoff;
static apisense::HoldButton button;
static apisense::Pending batch[apisense::kSegmentRecords];
static char batchJson[apisense::kBatchJsonBytes];
static char nodeId[17] = "";
static uint32_t startNumber = 0;
static uint32_t messageNumber = 0;  // only messages that were kept: a missing number is a lost message

// A SCAN, PRUEBA or PAUSA that was typed. loop() does it, never the command reader: it
// uses the radio for seconds and keeps reading commands meanwhile.
enum WifiJob : uint8_t { kNoJob, kScanJob, kTestJob, kPauseJob };
static WifiJob wifiJob = kNoJob;
// While somebody sets the node up it does not send by itself, so nothing happens with half a setup
// or with the key that is about to be replaced. It ends with CFG clear, a restart or after this long.
static const uint32_t PAUSE_MS = 20UL * 60UL * 1000UL;
static bool paused = false;
static uint32_t pausedAt = 0;
static apisense::NodeConfig trial;  // the network being tried; never saved

static bool wifiMode() { return settings.config.complete(); }
static uint32_t clockNow() { return node->unixNow(millis()); }
static bool maySend() {
  if (paused && millis() - pausedAt >= PAUSE_MS) paused = false;
  return wifiMode() && !paused && wifiJob == kNoJob;
}

// One block from the microphone into block[]; returns the number of samples (0 on timeout).
static int readBlock() {
  const size_t got = i2s.readBytes((char *)raw, sizeof(raw));
  const int n = got / (2 * sizeof(int32_t));
  for (int i = 0; i < n; i++) {
    const float x = (float)(raw[i * 2 + channel] >> GAIN_SHIFT);
    if (!primed) {
      prevX = x;
      prevY = 0.0f;
      primed = true;
    }
    const float y = x - prevX + DC_R * prevY;
    prevX = x;
    prevY = y;
    int32_t s = (int32_t)y;
    if (s > 32767) s = 32767;
    if (s < -32768) s = -32768;
    block[i] = (int16_t)s;
  }
  return n;
}

static void startMic() {
  i2s.setPins(PIN_SCK, PIN_WS, -1, PIN_SD, -1);
  if (!i2s.begin(I2S_MODE_STD, apisense::kSampleRate, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_STEREO, I2S_STD_SLOT_BOTH)) {
    Serial.println("ERROR no se pudo iniciar I2S; reinicio en 30 s");
    delay(30000);
    ESP.restart();
  }
  double energy[2] = {0.0, 0.0};
  long counted = 0;
  for (int k = 0; k < 32; k++) {  // skip the start-up transient, then see which slot carries sound
    const size_t got = i2s.readBytes((char *)raw, sizeof(raw));
    if (k < 16) continue;
    const int pairs = got / (2 * sizeof(int32_t));
    for (int i = 0; i < pairs; i++) {
      for (int c = 0; c < 2; c++) {
        const double v = (double)(raw[i * 2 + c] >> GAIN_SHIFT);
        energy[c] += v * v;
      }
      counted++;
    }
  }
  const double rms0 = counted ? sqrt(energy[0] / counted) : 0.0;
  const double rms1 = counted ? sqrt(energy[1] / counted) : 0.0;
  if (rms0 > 4.0 * rms1) channel = 0;
  else if (rms1 > 4.0 * rms0) channel = 1;
  else channel = PREFERRED_CHANNEL;
  Serial.printf("CANAL izquierdo=%.1f derecho=%.1f usando=%s\n", rms0, rms1, channel == 0 ? "izquierdo" : "derecho");
}

static void printStatus() {
  Serial.printf("INFO modo=%s estado=%d fase=%d dias=%d/%d ventanas=%d franjas=%d umbral=%.3f reloj=%d pila_libre=%u memoria_libre=%u bloque_mayor=%u\n",
                MODE, (int)node->status(), (int)node->meta().phase, node->daysSeen(), LEARN_DAYS, node->learner().total(),
                node->learner().coveredSlots(), node->meta().phase == apisense::kReady ? node->baseline().threshold : 0.0f,
                node->hasClock() ? 1 : 0, (unsigned)uxTaskGetStackHighWaterMark(NULL), (unsigned)ESP.getFreeHeap(),
                (unsigned)ESP.getMaxAllocHeap());
}

static void restartLearning(const char *from) {
  node->resetLearning();
  store.wipe();
  sinceSave = 0;
  diag.line(clockNow(), "RESET aprendizaje origen=%s", from);
  Serial.println("INFO aprendizaje reiniciado");
}

static void checkButton() {
  const uint32_t now = millis();
  const bool asked = button.update(digitalRead(PIN_BUTTON) == LOW, now);
  digitalWrite(PIN_LED, button.armed(now) ? HIGH : LOW);
  if (asked) restartLearning("boton");
}

static void printConfig() {
  const apisense::NodeConfig &c = settings.config;
  Serial.printf("INFO cfg modo=%s ssid=%s pass=%s url=%s key=%s\n", wifiMode() ? "wifi" : "usb", c.ssid[0] ? "si" : "no",
                c.pass[0] ? "si" : "no", c.url[0] ? c.url : "no", c.key[0] ? "si" : "no");
}

// `what` is "show", "clear" or "<name> <value>". The value is never printed back.
static void handleConfig(const char *what) {
  if (strcmp(what, "show") == 0) {
    printConfig();
    return;
  }
  if (strcmp(what, "clear") == 0) {
    paused = false;  // from empty: nothing is sent until the setup is whole again
    trial = apisense::NodeConfig();
    Serial.println(settings.clear() ? "INFO cfg borrada" : "ERROR cfg no se pudo borrar");
    backoff.succeeded();
    return;
  }
  char name[8];
  apisense::NodeConfig changed = settings.config;
  if (!apisense::applyConfigLine(changed, what, name, sizeof(name))) {
    Serial.println("ERROR cfg valor no valido");
    return;
  }
  const bool wasWifi = wifiMode();
  settings.config = changed;
  // Just set up: listen right away, so the first send does not wait for the next cycle (10 minutes in the field).
  if (!wasWifi && wifiMode()) first = true;
  if (settings.save(name)) Serial.printf("INFO cfg guardado %s\n", name);
  else Serial.printf("ERROR cfg no se pudo guardar %s\n", name);
  backoff.succeeded();  // try the new setting at once
}

static void handleCommands() {
  static char line[200];
  static size_t len = 0;
  static bool tooLong = false;
  while (Serial.available()) {
    const char c = (char)Serial.read();
    if (c != '\n' && c != '\r') {
      if (len < sizeof(line) - 1) line[len++] = c;
      else tooLong = true;
      continue;
    }
    line[len] = 0;
    len = 0;
    if (tooLong) {  // a cut value must not be saved as if it were whole
      tooLong = false;
      Serial.println("ERROR linea demasiado larga");
      continue;
    }
    if (strncmp(line, "CFG ", 4) == 0) {
      handleConfig(line + 4);
    } else if (strcmp(line, "SCAN") == 0) {
      wifiJob = kScanJob;
    } else if (strcmp(line, "PRUEBA") == 0) {
      wifiJob = kTestJob;
    } else if (strncmp(line, "PRUEBA ", 7) == 0) {
      char name[8];
      const bool network = strncmp(line + 7, "ssid", 4) == 0 || strncmp(line + 7, "pass", 4) == 0;
      if (network && apisense::applyConfigLine(trial, line + 7, name, sizeof(name)))
        Serial.printf("INFO prueba guardada %s\n", name);
      else
        Serial.println("ERROR prueba valor no valido");
    } else if (strcmp(line, "PAUSA") == 0) {
      wifiJob = kPauseJob;
    } else if (strcmp(line, "ID") == 0) {
      Serial.printf("INFO id=%s\n", nodeId);
    } else if (strcmp(line, "COLA borrar") == 0) {
      // What waits belongs to the hive the node was in: empty it before moving the node.
      Serial.printf("INFO cola borrada: %u mensajes\n", (unsigned)outbox.clear());
    } else if (strcmp(line, "LOG") == 0) {
      diag.dump(Serial);
    } else if (strcmp(line, "LOG clear") == 0) {
      diag.clear();
      Serial.println("INFO registro borrado");
    } else if (strncmp(line, "TIME ", 5) == 0) {
      const uint32_t t = strtoul(line + 5, NULL, 10);
      if (t > TIME_MIN && t < TIME_MAX) {  // refuse obviously wrong times (an overflow reads as 4294967295)
        const bool had = node->hasClock();
        node->setTime(t, millis());
        if (!had) Serial.println("INFO hora recibida");
      } else {
        Serial.println("ERROR hora no valida");
      }
    } else if (strcmp(line, "RESET") == 0) {
      restartLearning("usb");
    } else if (strcmp(line, "STATUS") == 0) {
      printStatus();
    } else if (line[0]) {
      Serial.println("ERROR orden desconocida");
    }
  }
}

// A LoRa radio would go here. Over Wi-Fi the message is only kept; wifiSession() delivers it.
static void sendUplink(const uint8_t message[apisense::kPayloadBytes]) {
  const bool wifi = wifiMode();
  Serial.print(wifi ? "COLA " : "UPLINK ");
  for (size_t i = 0; i < apisense::kPayloadBytes; i++) Serial.printf("%02x", message[i]);
  Serial.println();
  if (!wifi) return;
  const uint32_t at = clockNow();
  if (!at) {  // without the time of the measurement it cannot be sent later
    diag.line(0, "COLA sin hora: no se guarda");
    return;
  }
  apisense::Pending p = {startNumber, messageNumber, at, {0}};
  memcpy(p.data, message, apisense::kPayloadBytes);
  const uint32_t before = outbox.dropped();
  if (outbox.push(p)) messageNumber++;
  else diag.line(at, "COLA no se pudo guardar en la memoria");
  if (outbox.dropped() != before) diag.line(at, "COLA llena: se perdieron %lu", (unsigned long)(outbox.dropped() - before));
}

static void idleTasks() {
  checkButton();
  handleCommands();
}

// One Wi-Fi session: connect, set the clock, send what waits, switch Wi-Fi off.
static void wifiSession() {
  if (!wifiMode()) return;
  const apisense::NodeConfig config = settings.config;  // a CFG command may arrive meanwhile
  if (!apisense::wifiConnect(config, WIFI_TIMEOUT_MS, idleTasks)) {
    const unsigned freeOn = ESP.getFreeHeap(), blockOn = ESP.getMaxAllocHeap();
    apisense::wifiOff();
    backoff.failed(millis());
    const unsigned why = apisense::wifiWhy().last, firstWhy = apisense::wifiWhy().first;
    diag.line(clockNow(), "NET sin_wifi motivo=%u primero=%u reintento_en_s=%lu con_wifi_libre=%u bloque_mayor=%u", why,
              firstWhy, (unsigned long)(backoff.delayMs() / 1000), freeOn, blockOn);
    Serial.printf("NET sin Wi-Fi motivo=%u primero=%u con_wifi_libre=%u bloque_mayor=%u\n", why, firstWhy, freeOn, blockOn);
    return;
  }
  const uint32_t t = apisense::internetTime(TIME_TIMEOUT_MS, idleTasks);
  if (t > TIME_MIN && t < TIME_MAX) {
    const uint32_t before = clockNow();
    node->setTime(t, millis());
    Serial.println("NET hora ok");
    if (before) diag.line(t, "NET hora correccion_s=%ld", (long)((int32_t)(t - before)));
    else diag.line(t, "NET hora recibida");
  } else if (!node->hasClock()) {
    apisense::wifiOff();
    backoff.failed(millis());
    diag.line(0, "NET sin_hora");
    Serial.println("NET sin hora de internet");
    return;
  }
  bool failed = false;
  for (int i = 0; i < BATCHES_PER_SESSION; i++) {
    const size_t n = outbox.front(batch);
    if (!n) break;
    const size_t length = apisense::buildBatchJson(batch, n, batchJson, sizeof(batchJson));
    String answer;
    const int code = length ? apisense::postBatch(config, nodeId, batchJson, length, answer) : -101;
    const apisense::SendOutcome outcome = apisense::classifyAnswer(code, answer.c_str());
    // Margins to watch on the board: the stack, the lowest free memory and the largest single block.
    diag.line(clockNow(), "NET envio n=%u codigo=%d en_cola=%u pila_libre=%u memoria_minima=%u bloque_mayor=%u", (unsigned)n,
              code, (unsigned)outbox.waiting(), (unsigned)uxTaskGetStackHighWaterMark(NULL), (unsigned)ESP.getMinFreeHeap(),
              (unsigned)ESP.getMaxAllocHeap());
    Serial.printf("NET envio n=%u codigo=%d\n", (unsigned)n, code);
    // The server's words explain a refusal; they hold no key.
    if (outcome != apisense::kDone || answer.indexOf("\"rejected\"") >= 0 || answer.indexOf("\"results\"") < 0)
      diag.line(clockNow(), "NET respuesta %.140s", answer.c_str());
    if (outcome != apisense::kDone) {
      backoff.failed(millis(), outcome == apisense::kRetrySlow);
      failed = true;
      break;
    }
    outbox.popFront();
    idleTasks();
    if (wifiJob != kNoJob) break;  // somebody is waiting at the PC: the rest goes later
  }
  apisense::wifiOff();
  if (!failed) backoff.succeeded();
}

// SCAN, or PRUEBA: join the saved network and get the internet's time, sending
// nothing. It needs only the network's name, so it works before there is a key.
static void runWifiJob() {
  const WifiJob job = wifiJob;
  wifiJob = kNoJob;
  if (job == kPauseJob) {  // answered from here, so no send is under way any more
    paused = true;
    pausedAt = millis();
    trial = apisense::NodeConfig();
    Serial.println("INFO pausa");
    return;
  }
  if (job == kScanJob) {
    apisense::printNetworks(Serial);
    return;
  }
  const apisense::NodeConfig config = trial.ssid[0] ? trial : settings.config;
  if (!config.ssid[0]) {
    Serial.println("ERROR prueba sin red");
    return;
  }
  if (!apisense::wifiConnect(config, WIFI_TIMEOUT_MS, idleTasks)) {
    const unsigned why = apisense::wifiWhy().last, firstWhy = apisense::wifiWhy().first;
    apisense::wifiOff();
    diag.line(clockNow(), "NET prueba fallo motivo=%u primero=%u", why, firstWhy);
    Serial.printf("NET prueba fallo motivo=%u primero=%u\n", why, firstWhy);
    return;
  }
  const int rssi = WiFi.RSSI();
  const uint32_t t = apisense::internetTime(TIME_TIMEOUT_MS, idleTasks);
  const bool timed = t > TIME_MIN && t < TIME_MAX;
  if (timed) node->setTime(t, millis());
  apisense::wifiOff();
  diag.line(clockNow(), "NET prueba ok rssi=%d hora=%s", rssi, timed ? "si" : "no");
  Serial.printf("NET prueba ok rssi=%d hora=%s\n", rssi, timed ? "si" : "no");
}

static void listenOnce() {
  // Audio that waited in the driver while the node was idle is old: throw half a second away.
  for (int k = 0; k < 32; k++) readBlock();
  window.reset();
  const uint32_t wanted = WINDOW_SECONDS * apisense::kSampleRate;
  uint32_t taken = 0, processing = 0;
  int silentReads = 0;
  const uint32_t t0 = millis();
  while (taken < wanted) {
    int n = readBlock();
    if (n <= 0) {
      if (++silentReads >= 3) break;  // the driver stopped delivering
      continue;
    }
    idleTasks();  // a setting typed now is taken at once; a slow one costs this window, not the next
    if (wifiJob != kNoJob) {  // somebody is waiting at the PC: drop this window and listen again after
      first = true;
      return;
    }
    if (taken + n > wanted) n = wanted - taken;
    const uint32_t p0 = micros();
    window.feed(analyzer, block, n);
    processing += micros() - p0;
    taken += n;
  }
  // If the processing ever fell behind, the driver dropped audio and the window took longer than its length.
  const int32_t lostMs = (int32_t)(millis() - t0) - (int32_t)(taken / (apisense::kSampleRate / 1000));
  handleCommands();

  float features[apisense::kFeatures];
  window.result(features);
  const bool micFault = taken < wanted || window.frames() == 0 || features[RMS_MEAN] < DEAD_MIC_DB;
  // A window with a hole in it is not the sound of those seconds: more than 1 % (at least 500 ms) lost.
  const int32_t allowedMs = WINDOW_SECONDS > 50 ? (int32_t)(WINDOW_SECONDS * 10) : 500;
  const bool broken = lostMs > allowedMs;
  apisense::NodeResult r = {node->status(), 0, 0.0f, false, false};
  if (!micFault && !broken) {
    r = node->onWindow(features, millis());  // a broken microphone is never learned and never judged
  } else {
    r.status = apisense::kNoClock;  // sent as "not judging"
  }
  if (r.changed || (r.learned && ++sinceSave >= SAVE_EVERY)) {
    store.save(*node, r.changed);
    sinceSave = 0;
  }
  const float threshold = node->meta().phase == apisense::kReady ? node->baseline().threshold : 0.0f;
  Serial.printf("WINDOW estado=%d alarma=%d puntaje=%.3f umbral=%.3f aprendida=%d dias=%d ventanas=%d rms_db=%.1f perdido_ms=%d proceso_ms=%u micro=%s pila_libre=%u memoria_libre=%u memoria_minima=%u\n",
                (int)(micFault || broken ? node->status() : r.status), r.alarm, r.score, threshold, r.learned ? 1 : 0, node->daysSeen(),
                node->learner().total(), window.frames() ? features[RMS_MEAN] : -120.0f, (int)lostMs,
                (unsigned)(processing / 1000), micFault ? "FALLA" : "ok", (unsigned)uxTaskGetStackHighWaterMark(NULL),
                (unsigned)ESP.getFreeHeap(), (unsigned)ESP.getMinFreeHeap());
  if (wifiMode())
    diag.line(clockNow(), "W estado=%d alarma=%d aprendida=%d dias=%d ventanas=%d perdido_ms=%d micro=%d", (int)node->status(),
              r.alarm, r.learned ? 1 : 0, node->daysSeen(), node->learner().total(), (int)lostMs, micFault ? 0 : 1);
  uint8_t message[apisense::kPayloadBytes];
  apisense::encodePayload(
      apisense::uplinkFor(r, threshold, uplinkCounter++, micFault ? apisense::kFlagMicFault : 0), message);
  sendUplink(message);
}

void setup() {
  Serial.setTxBufferSize(2048);
  Serial.setRxBufferSize(512);
  Serial.begin(921600);
  pinMode(PIN_BUTTON, INPUT_PULLUP);
  pinMode(PIN_LED, OUTPUT);
  delay(200);
  // First of all, while the memory is still in one piece.
  node = new (std::nothrow) apisense::EdgeNode(LEARN_DAYS, -6.0f, LEARN_STRIDE);  // Yucatan, UTC-6, no daylight saving
  if (!node) {
    Serial.printf("\nERROR sin memoria para lo aprendido: hacen falta %u bytes y el bloque mayor es de %u; reinicio en 30 s\n",
                  (unsigned)sizeof(apisense::EdgeNode), (unsigned)ESP.getMaxAllocHeap());
    delay(30000);
    ESP.restart();
  }
  Serial.printf("\nBOOT apisense_node modo=%s ventana_s=%u ciclo_s=%u dias_aprendizaje=%d\n", MODE,
                (unsigned)WINDOW_SECONDS, (unsigned)CYCLE_SECONDS, LEARN_DAYS);
  if (!store.begin()) Serial.println("ERROR no se pudo abrir la memoria: lo aprendido no se conservara");
  Preferences build;
  if (build.begin("apinode", false)) {
    const uint32_t id = FEATURE_VERSION * 10000000UL + WINDOW_SECONDS * 1000 + LEARN_DAYS * 10 + LEARN_STRIDE;
    if (build.getUInt("build", 0) != id) {  // also on the first run: flash may hold test data
      store.wipe();
      Serial.println("INFO cambio de modo: se borra lo aprendido");
    }
    build.putUInt("build", id);
    build.end();
  }
  store.load(*node);
  uint8_t mac[6];
  // From the chip itself: WiFi.macAddress() gives nothing until Wi-Fi has been switched on once.
  if (esp_read_mac(mac, ESP_MAC_WIFI_STA) != ESP_OK) {
    Serial.println("ERROR no se pudo leer la direccion de la placa; reinicio en 30 s");
    delay(30000);
    ESP.restart();
  }
  apisense::nodeIdFromMac(mac, nodeId);
  apisense::watchWifi();
  settings.load();
  startNumber = settings.countStart();
  if (!queueFiles.begin()) Serial.println("ERROR no se pudo crear la cola de envio");
  diag.line(0, "BOOT arranque=%lu razon=%d modo=%s envio=%s en_cola=%u", (unsigned long)startNumber, (int)esp_reset_reason(), MODE,
            wifiMode() ? "wifi" : "usb", (unsigned)outbox.waiting());
  Serial.printf("INFO id=%s arranque=%lu\n", nodeId, (unsigned long)startNumber);
  printConfig();
  startMic();
  printStatus();
}

void loop() {
  idleTasks();
  if (wifiJob != kNoJob) {
    runWifiJob();
    return;
  }
  // Without a clock nothing is judged: over Wi-Fi, get the time before listening.
  if (maySend() && !node->hasClock() && backoff.ready(millis())) wifiSession();
  static uint32_t askedAt = 0;
  if (!wifiMode() && !node->hasClock() && (askedAt == 0 || millis() - askedAt >= 5000)) {
    askedAt = millis();
    Serial.println("NEEDTIME");
    // Give the PC a moment before the first window, so it is not wasted without a clock.
    for (int i = 0; i < 100 && !node->hasClock(); i++) {
      handleCommands();
      delay(10);
    }
  }
  if (first || millis() - lastStartMs >= CYCLE_SECONDS * 1000UL) {
    first = false;
    lastStartMs = millis();
    listenOnce();
    if (maySend() && backoff.ready(millis())) wifiSession();
  } else {
    // A failed send is tried again between windows, each time after a longer wait.
    if (maySend() && backoff.delayMs() && backoff.ready(millis()) && outbox.waiting()) wifiSession();
    delay(20);
  }
}
