// Tests of edge_outbox.h and edge_net.h. They need no board: run_on_emulator.py
// builds them with the Android NDK and runs them on an x86_64 emulator.
// With the argument `batch` it prints the JSON the node would send for a fixed
// batch, which supabase/tests/nodeFirmware.test.ts feeds to the real function.
#include <map>
#include <stdio.h>
#include <string>
#include <vector>

#include "../apisense_edge/edge_net.h"
#include "../apisense_edge/edge_payload.h"

using namespace apisense;

static int failures = 0, checks = 0;
#define CHECK(cond)                                              \
  do {                                                           \
    checks++;                                                    \
    if (!(cond)) {                                               \
      failures++;                                                \
      printf("FALLA %s:%d  %s\n", __FILE__, __LINE__, #cond);    \
    }                                                            \
  } while (0)

class MemoryFiles : public QueueFiles {
 public:
  std::map<uint32_t, std::vector<uint8_t>> files;
  bool full = false;
  size_t list(uint32_t* out, size_t max) override {
    size_t n = 0;
    for (auto& f : files)
      if (n < max) out[n++] = f.first;
    return n;
  }
  size_t size(uint32_t id) override { return files.count(id) ? files[id].size() : 0; }
  size_t read(uint32_t id, uint8_t* out, size_t max) override {
    if (!files.count(id)) return 0;
    const size_t n = files[id].size() < max ? files[id].size() : max;
    memcpy(out, files[id].data(), n);
    return n;
  }
  bool append(uint32_t id, const uint8_t* data, size_t n) override {
    if (full) return false;
    files[id].insert(files[id].end(), data, data + n);
    return true;
  }
  void remove(uint32_t id) override { files.erase(id); }
};

static Pending make(uint32_t boot, uint32_t seq, uint32_t at, int classCode = 0) {
  Pending p = {boot, seq, at, {0}};
  UplinkInput in;
  in.classCode = classCode;
  in.confidence = 0.8f;
  in.hasBattery = true;
  in.batteryV = 3.3f;
  in.counter = seq & 15;
  encodePayload(in, p.data);
  return p;
}

static Pending batch[kSegmentRecords];

static void testQueue() {
  MemoryFiles files;
  static Outbox* box;
  box = new Outbox(files);
  CHECK(box->front(batch) == 0);
  CHECK(box->waiting() == 0);
  for (uint32_t i = 0; i < 120; i++) CHECK(box->push(make(1, i, 1000 + i)));
  CHECK(box->waiting() == 120);
  CHECK(files.files.size() == 3);

  // Oldest first, 50 at a time, and nothing leaves without popFront.
  CHECK(box->front(batch) == 50 && batch[0].seq == 0 && batch[49].seq == 49);
  CHECK(box->front(batch) == 50 && batch[0].seq == 0);
  box->popFront();
  box->popFront();  // twice by mistake removes nothing else
  CHECK(box->waiting() == 70);
  CHECK(box->front(batch) == 50 && batch[0].seq == 50 && batch[0].at == 1050 && batch[0].boot == 1);

  // It survives a restart: another Outbox over the same files sees the same.
  Outbox* again = new Outbox(files);
  CHECK(again->waiting() == 70);
  CHECK(again->front(batch) == 50 && batch[0].seq == 50);
  again->popFront();
  CHECK(again->front(batch) == 20 && batch[0].seq == 100 && batch[19].seq == 119);
  again->popFront();
  CHECK(again->front(batch) == 0 && files.files.empty());

  // The usual rhythm: one in, one batch out, one in.
  CHECK(again->push(make(2, 0, 5000)));
  CHECK(again->front(batch) == 1);
  again->popFront();
  CHECK(again->push(make(2, 1, 5600)));
  CHECK(again->front(batch) == 1 && batch[0].seq == 1);
  delete box;
  delete again;
}

static void testDamage() {
  MemoryFiles files;
  Outbox* box = new Outbox(files);
  for (uint32_t i = 0; i < 3; i++) box->push(make(1, i, 100 + i));
  files.files[1][kRecordBytes + 3] ^= 0xFF;  // the second record
  CHECK(box->front(batch) == 2 && batch[0].seq == 0 && batch[1].seq == 2);
  // A half written tail: the next message goes to a new file and reads back whole.
  files.files[1].resize(files.files[1].size() - 5);
  CHECK(box->push(make(1, 3, 103)));
  CHECK(files.files.size() == 2);
  CHECK(box->front(batch) == 1 && batch[0].seq == 0);
  box->popFront();
  CHECK(box->front(batch) == 1 && batch[0].seq == 3);
  box->popFront();
  // A file with nothing usable is removed instead of blocking the queue.
  files.files[7] = std::vector<uint8_t>(kRecordBytes * 2, 0x5A);
  files.files[8].resize(kRecordBytes);
  packPending(make(3, 9, 900), files.files[8].data());
  CHECK(box->front(batch) == 1 && batch[0].boot == 3);
  CHECK(!files.files.count(7));
  // No room in flash is reported.
  files.full = true;
  CHECK(!box->push(make(3, 10, 901)));
  delete box;
}

static void testFull() {
  MemoryFiles files;
  Outbox* box = new Outbox(files);
  const uint32_t capacity = kSegmentRecords * kMaxSegments;
  CHECK(capacity >= 1440);
  for (uint32_t i = 0; i < capacity; i++) box->push(make(1, i, i));
  CHECK(box->waiting() == capacity && box->dropped() == 0 && files.files.size() == kMaxSegments);
  CHECK(box->push(make(1, capacity, capacity)));
  CHECK(box->dropped() == kSegmentRecords);
  CHECK(files.files.size() == kMaxSegments);
  CHECK(box->front(batch) == 50 && batch[0].seq == 50);  // the oldest went
  CHECK(box->clear() == capacity - 49);
  CHECK(box->waiting() == 0 && files.files.empty() && box->front(batch) == 0);
  CHECK(box->clear() == 0);
  CHECK(box->push(make(2, 0, 1)) && box->front(batch) == 1);
  delete box;
}

static void testJson() {
  Pending two[2] = {make(1, 0, 100), make(4294967295u, 4294967295u, 4294967295u)};
  static char json[kBatchJsonBytes];
  const size_t n = buildBatchJson(two, 2, json, sizeof(json));
  CHECK(n > 0 && n == strlen(json));
  const char* start = "{\"messages\":[{\"boot\":1,\"seq\":0,\"at\":100,\"data\":\"";
  CHECK(strncmp(json, start, strlen(start)) == 0);
  CHECK(strstr(json, "\"boot\":4294967295,\"seq\":4294967295,\"at\":4294967295") != nullptr);
  // The largest possible batch fits, in the buffer and under the server's 16 KB.
  for (size_t i = 0; i < kSegmentRecords; i++) batch[i] = two[1];
  const size_t most = buildBatchJson(batch, kSegmentRecords, json, sizeof(json));
  CHECK(most > 0 && most < 16384);
  CHECK(buildBatchJson(batch, kSegmentRecords, json, most) == 0);  // one byte short
  CHECK(buildBatchJson(batch, 0, json, sizeof(json)) == 0);
  CHECK(buildBatchJson(batch, kSegmentRecords + 1, json, sizeof(json)) == 0);
  const uint8_t bytes[8] = {0x00, 0x01, 0x02, 0xfd, 0xfe, 0xff, 0x10, 0x80};
  char b64[13];
  base64Message(bytes, b64);
  CHECK(strcmp(b64, "AAEC/f7/EIA=") == 0);
}

static void testAnswers() {
  CHECK(classifyAnswer(200, "{\"status\":\"ok\",\"results\":[]}") == kDone);
  CHECK(classifyAnswer(200, "{\"status\":\"unknown_device\"}") == kDone);
  CHECK(classifyAnswer(200, "{\"status\":\"ignored\",\"reason\":\"hive_removed\"}") == kDone);
  // Anything else that says 200 must not delete messages.
  CHECK(classifyAnswer(200, "<html>Bienvenido a la red</html>") == kRetry);
  CHECK(classifyAnswer(200, "{\"status\":\"error\"}") == kRetry);
  CHECK(classifyAnswer(200, "") == kRetry);
  CHECK(classifyAnswer(200, nullptr) == kRetry);
  CHECK(classifyAnswer(201, "{\"status\":\"ok\"}") == kRetry);
  CHECK(classifyAnswer(500, "{\"error\":\"storage\"}") == kRetry);
  CHECK(classifyAnswer(503, "") == kRetry);
  CHECK(classifyAnswer(-1, "") == kRetry);
  CHECK(classifyAnswer(302, "") == kRetry);
  for (int code : {400, 401, 413, 429}) CHECK(classifyAnswer(code, "{}") == kRetrySlow);
}

static void testBackoff() {
  Backoff b;
  CHECK(b.ready(0));
  const uint32_t expected[] = {30000, 60000, 120000, 240000, 480000, 960000, 1800000, 1800000};
  uint32_t now = 1000;
  for (uint32_t e : expected) {
    b.failed(now);
    CHECK(b.delayMs() == e);
    CHECK(!b.ready(now + e - 1));
    CHECK(b.ready(now + e));
    now += e;
  }
  b.succeeded();
  CHECK(b.ready(now) && b.delayMs() == 0);
  b.failed(now, true);
  CHECK(b.delayMs() == Backoff::kSlowMs);
  // Across the wrap of millis().
  Backoff w;
  w.failed(0xFFFFFF00u);
  CHECK(!w.ready(0x00000100u));
  CHECK(w.ready(0xFFFFFF00u + 30000u));
}

static void testConfig() {
  NodeConfig c;
  char name[8];
  CHECK(!c.complete());
  CHECK(applyConfigLine(c, "ssid Casa de campo", name, sizeof(name)) && strcmp(c.ssid, "Casa de campo") == 0);
  CHECK(applyConfigLine(c, "pass  con espacios ", name, sizeof(name)) && strcmp(c.pass, " con espacios ") == 0);
  CHECK(applyConfigLine(c, "url https://abc.supabase.co/functions/v1/node-uplink", name, sizeof(name)));
  CHECK(!c.complete());
  std::string key = "key " + std::string(64, 'a');
  CHECK(applyConfigLine(c, key.c_str(), name, sizeof(name)) && strcmp(name, "key") == 0);
  CHECK(c.complete());
  // Refused values leave what was there.
  for (const char* bad : {"ssid ", "ssid", "pass corta", "pass 1234567", "url http://abc.supabase.co/x",
                          "url https://a b.test/x", "url https://user@evil.test/x", "url https://", "key abc",
                          "nombre x", "", " "})
    CHECK(!applyConfigLine(c, bad, name, sizeof(name)));
  CHECK(!applyConfigLine(c, ("key " + std::string(64, 'A')).c_str(), name, sizeof(name)));
  CHECK(!applyConfigLine(c, ("key " + std::string(65, 'a')).c_str(), name, sizeof(name)));
  CHECK(!applyConfigLine(c, ("ssid " + std::string(33, 's')).c_str(), name, sizeof(name)));
  CHECK(!applyConfigLine(c, ("pass " + std::string(64, 'p')).c_str(), name, sizeof(name)));
  CHECK(!applyConfigLine(c, "ssid a\tb", name, sizeof(name)));
  CHECK(strcmp(c.ssid, "Casa de campo") == 0 && strlen(c.key) == 64);
  CHECK(applyConfigLine(c, "pass", name, sizeof(name)) && c.pass[0] == 0 && c.complete());
  const uint8_t mac[6] = {0x24, 0x6F, 0x28, 0xAA, 0xBB, 0xCC};
  char id[17];
  nodeIdFromMac(mac, id);
  CHECK(strcmp(id, "246f28fffeaabbcc") == 0);
}

static void testButton() {
  HoldButton held;
  // Already down at the start (or stuck down): never counts.
  CHECK(!held.update(true, 0));
  CHECK(!held.armed(9000));
  CHECK(!held.update(false, 9000));
  auto press = [](uint32_t from, uint32_t length) {
    HoldButton b;
    b.update(false, from - 1);
    for (uint32_t t = 0; t < length; t += 100) b.update(true, from + t);
    return b.update(false, from + length);
  };
  CHECK(!press(100, 300));
  CHECK(!press(100, 4900));
  CHECK(press(100, 5000));
  CHECK(press(100, 15000));
  CHECK(!press(100, 15100));
  CHECK(!press(100, 600000));
  CHECK(press(0xFFFFF000u, 6000));  // across the wrap of millis()
  HoldButton once;
  once.update(false, 0);
  once.update(true, 10);
  CHECK(!once.armed(10 + 4999) && once.armed(10 + 5000) && !once.armed(10 + 15001));
  CHECK(once.update(false, 10 + 6000));
  CHECK(!once.update(false, 10 + 6100));  // once
}

int main(int argc, char** argv) {
  if (argc > 1 && strcmp(argv[1], "batch") == 0) {
    Pending three[3] = {make(3, 40, 1764200000u, 0), make(3, 41, 1764200600u, 1), make(4, 0, 1764201200u, 0)};
    static char json[kBatchJsonBytes];
    if (!buildBatchJson(three, 3, json, sizeof(json))) return 1;
    printf("%s\n", json);
    return 0;
  }
  testQueue();
  testDamage();
  testFull();
  testJson();
  testAnswers();
  testBackoff();
  testConfig();
  testButton();
  printf("%d comprobaciones, %d fallas\n", checks, failures);
  return failures ? 1 : 0;
}
