// What the node needs to send by itself over Wi-Fi (Arduino-ESP32 only): its
// settings, the queue in flash, a diagnostic log, the internet time and HTTPS.
// The rules are in edge_net.h and edge_outbox.h.
//
//   Preferences "apicfg"   Wi-Fi, address, the node's key and the count of starts. A namespace of its
//                          own: restarting the learning (which wipes "apisense") never touches it.
//   LittleFS /q/           the messages waiting to be sent
//   LittleFS /diag.log     what happened, to read back over USB; it holds no password and no key
//
// The flash is not encrypted: whoever holds the board can read the Wi-Fi password and the key.
#pragma once
#include <HTTPClient.h>
#include <LittleFS.h>
#include <NetworkClientSecure.h>
#include <Preferences.h>
#include <WiFi.h>
#include <esp_sntp.h>
#include <stdarg.h>
#include <time.h>

#include "edge_net.h"

namespace apisense {

class NodeSettings {
 public:
  NodeConfig config;

  void load() {
    Preferences p;
    if (!p.begin("apicfg", true)) return;  // nothing was saved yet
    for (const char* name : kNames) {
      // Checked again on the way in: a damaged value is as good as none.
      if (p.isKey(name)) setConfigValue(config, name, p.getString(name, "").c_str());
    }
    p.end();
  }
  bool save(const char* name) {
    const char* value = valueOf(name);
    Preferences p;
    if (!value || !p.begin("apicfg", false)) return false;
    const bool ok = p.putString(name, value) == strlen(value);
    p.end();
    return ok;
  }
  // Forgets how to connect, not the count of starts.
  bool clear() {
    Preferences p;
    if (!p.begin("apicfg", false)) return false;
    for (const char* name : kNames) p.remove(name);
    p.end();
    config = NodeConfig();
    return true;
  }
  // One more start. 0 when flash cannot be written; the measurement time in each
  // message still keeps messages apart.
  uint32_t countStart() {
    Preferences p;
    if (!p.begin("apicfg", false)) return 0;
    const uint32_t n = p.getUInt("boot", 0) + 1;
    p.putUInt("boot", n);
    p.end();
    return n;
  }

 private:
  static constexpr const char* kNames[4] = {"ssid", "pass", "url", "key"};
  const char* valueOf(const char* name) const {
    if (strcmp(name, "ssid") == 0) return config.ssid;
    if (strcmp(name, "pass") == 0) return config.pass;
    if (strcmp(name, "url") == 0) return config.url;
    if (strcmp(name, "key") == 0) return config.key;
    return nullptr;
  }
};

// LittleFS must already be mounted (edge_storage.h does it).
class LittleFsQueue : public QueueFiles {
 public:
  bool begin() { return LittleFS.exists("/q") || LittleFS.mkdir("/q"); }
  size_t list(uint32_t* out, size_t max) override {
    File folder = LittleFS.open("/q");
    if (!folder) return 0;
    size_t n = 0;
    for (File f = folder.openNextFile(); f && n < max; f = folder.openNextFile()) {
      const uint32_t id = strtoul(f.name(), nullptr, 10);
      if (id) out[n++] = id;
    }
    return n;
  }
  size_t size(uint32_t id) override {
    File f = LittleFS.open(path(id), "r");
    return f ? f.size() : 0;
  }
  size_t read(uint32_t id, uint8_t* out, size_t max) override {
    File f = LittleFS.open(path(id), "r");
    if (!f) return 0;
    const int got = f.read(out, max);
    return got > 0 ? got : 0;
  }
  bool append(uint32_t id, const uint8_t* data, size_t n) override {
    File f = LittleFS.open(path(id), "a", true);
    if (!f) return false;
    const bool ok = f.write(data, n) == n;
    f.close();
    return ok;
  }
  void remove(uint32_t id) override { LittleFS.remove(path(id)); }

 private:
  const char* path(uint32_t id) {
    snprintf(name_, sizeof(name_), "/q/%08lu", static_cast<unsigned long>(id));
    return name_;
  }
  char name_[20];
};

// Two files of at most 40 KB: about a week of a node that hears every 10 minutes.
class DiagLog {
 public:
  static constexpr size_t kFileBytes = 40 * 1024;
  // `unixNow` 0 means there is no clock yet: the line says the milliseconds since the start.
  void line(uint32_t unixNow, const char* format, ...) {
    char text[200];
    int used = unixNow ? snprintf(text, sizeof(text), "%lu ", static_cast<unsigned long>(unixNow))
                       : snprintf(text, sizeof(text), "+%lums ", static_cast<unsigned long>(millis()));
    va_list args;
    va_start(args, format);
    vsnprintf(text + used, sizeof(text) - used, format, args);
    va_end(args);
    File f = LittleFS.open("/diag.log", "a", true);
    if (!f) return;
    if (f.size() >= kFileBytes) {
      f.close();
      LittleFS.remove("/diag.old");
      LittleFS.rename("/diag.log", "/diag.old");
      f = LittleFS.open("/diag.log", "a", true);
      if (!f) return;
    }
    f.println(text);
    f.close();
  }
  void dump(Stream& out) {
    for (const char* name : {"/diag.old", "/diag.log"}) {
      if (!LittleFS.exists(name)) continue;
      File f = LittleFS.open(name, "r");
      while (f && f.available()) {
        out.print("LOG ");
        out.println(f.readStringUntil('\n'));
      }
    }
    out.println("INFO fin del registro");
  }
  void clear() {
    LittleFS.remove("/diag.old");
    LittleFS.remove("/diag.log");
  }
};

typedef void (*IdleTask)();  // run while waiting, so the button and USB keep working

// Why the latest try to join a network failed (wifi_err_reason_t); 0 when the
// radio gave none before the time ran out. The first and the last are kept: the
// library tries again by itself and the later reason can differ from the first.
struct WifiWhy {
  volatile uint8_t first = 0, last = 0;
};

inline WifiWhy& wifiWhy() {
  static WifiWhy why;
  return why;
}

// Call once, from setup().
inline void watchWifi() {
  WiFi.onEvent(
      [](arduino_event_id_t, arduino_event_info_t info) {
        const uint8_t reason = info.wifi_sta_disconnected.reason;
        if (reason == WIFI_REASON_ASSOC_LEAVE) return;  // we left: that is not a failure
        if (!wifiWhy().first) wifiWhy().first = reason;
        wifiWhy().last = reason;
      },
      ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
}

inline bool wifiConnect(const NodeConfig& c, uint32_t timeoutMs, IdleTask idle) {
  WiFi.persistent(false);  // the library must not keep its own copy of the password
  WiFi.mode(WIFI_STA);
  wifiWhy().first = wifiWhy().last = 0;
  WiFi.begin(c.ssid, c.pass[0] ? c.pass : nullptr);
  const uint32_t from = millis();
  while (WiFi.status() != WL_CONNECTED) {
    if (millis() - from >= timeoutMs) return false;
    idle();
    delay(50);
  }
  return true;
}

inline void wifiOff() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
}

// Prints the networks the board itself hears (it only has 2.4 GHz), one per
// line: `RED <signal dBm> <abierta|clave|vieja|empresa|otra> <name in hex>`. The
// name goes in hex so that any name arrives as it is.
inline void printNetworks(Print& out) {
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  const int found = WiFi.scanNetworks();
  if (found < 0) {
    out.println("ERROR redes no se pudo buscar");
  } else {
    const int shown = found < 40 ? found : 40;
    for (int i = 0; i < shown; i++) {
      const char* security = "otra";
      switch (WiFi.encryptionType(i)) {
        case WIFI_AUTH_OPEN: security = "abierta"; break;
        case WIFI_AUTH_WEP:
        case WIFI_AUTH_WPA_PSK: security = "vieja"; break;  // older than what the board accepts
        case WIFI_AUTH_WPA2_PSK:
        case WIFI_AUTH_WPA_WPA2_PSK:
        case WIFI_AUTH_WPA3_PSK:
        case WIFI_AUTH_WPA2_WPA3_PSK: security = "clave"; break;
        case WIFI_AUTH_WPA2_ENTERPRISE: security = "empresa"; break;
        default: break;
      }
      out.printf("RED %d %s ", static_cast<int>(WiFi.RSSI(i)), security);
      const String name = WiFi.SSID(i);
      for (size_t b = 0; b < name.length(); b++) out.printf("%02x", static_cast<uint8_t>(name[b]));
      out.println();
    }
    out.printf("INFO redes fin n=%d\n", shown);
  }
  WiFi.scanDelete();
  WiFi.mode(WIFI_OFF);
}

// The internet's time, in Unix seconds; 0 if none arrived.
inline uint32_t internetTime(uint32_t timeoutMs, IdleTask idle) {
  sntp_set_sync_status(SNTP_SYNC_STATUS_RESET);
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  const uint32_t from = millis();
  uint32_t now = 0;
  while (millis() - from < timeoutMs) {
    if (sntp_get_sync_status() == SNTP_SYNC_STATUS_COMPLETED) {
      now = static_cast<uint32_t>(time(nullptr));
      break;
    }
    idle();
    delay(50);
  }
  esp_sntp_stop();
  return now;
}

// Posts one batch. Returns the HTTP status, or a number below 100 when there was no
// answer. The server's certificate chain and name are always checked against the
// built-in roots. This build of the core (4.0.0) does not check its dates.
inline int postBatch(const NodeConfig& c, const char* nodeId, char* json, size_t length, String& answer) {
  NetworkClientSecure client;
  client.useBuiltinCACertBundle();
  client.setHandshakeTimeout(20);
  HTTPClient http;
  http.setConnectTimeout(15000);
  http.setTimeout(15000);
  // A redirect would carry the key somewhere else.
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  if (!http.begin(client, c.url)) return -100;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-node-id", nodeId);
  http.addHeader("x-node-key", c.key);
  const int code = http.POST(reinterpret_cast<uint8_t*>(json), length);
  answer = code > 0 ? http.getString() : String();
  http.end();
  return code;
}

}  // namespace apisense
