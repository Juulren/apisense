// The rules of sending over the internet to the `node-uplink` function, and the
// node's own settings. Portable C++ (no Arduino). The protocol is described at the
// top of supabase/functions/_shared/nodeUplinkHandler.ts.
#pragma once
#include <stdio.h>
#include <stdlib.h>

#include "edge_outbox.h"

namespace apisense {

// One message in the JSON takes under 90 bytes with the largest numbers.
constexpr size_t kBatchJsonBytes = 32 + kSegmentRecords * 90;

inline void base64Message(const uint8_t in[kMessageBytes], char out[13]) {
  static const char kAlphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  size_t o = 0;
  for (size_t i = 0; i < kMessageBytes; i += 3) {
    const size_t left = kMessageBytes - i;
    const uint32_t chunk = (static_cast<uint32_t>(in[i]) << 16) | (left > 1 ? static_cast<uint32_t>(in[i + 1]) << 8 : 0) |
                           (left > 2 ? static_cast<uint32_t>(in[i + 2]) : 0);
    out[o++] = kAlphabet[(chunk >> 18) & 63];
    out[o++] = kAlphabet[(chunk >> 12) & 63];
    out[o++] = left > 1 ? kAlphabet[(chunk >> 6) & 63] : '=';
    out[o++] = left > 2 ? kAlphabet[chunk & 63] : '=';
  }
  out[o] = 0;
}

// {"messages":[{"boot":..,"seq":..,"at":..,"data":".."},..]}; 0 when it does not fit.
inline size_t buildBatchJson(const Pending* batch, size_t n, char* out, size_t cap) {
  if (n < 1 || n > kSegmentRecords) return 0;
  size_t used = 0;
  int w = snprintf(out, cap, "{\"messages\":[");
  if (w < 0 || static_cast<size_t>(w) >= cap) return 0;
  used = w;
  for (size_t i = 0; i < n; i++) {
    char data[13];
    base64Message(batch[i].data, data);
    w = snprintf(out + used, cap - used, "%s{\"boot\":%lu,\"seq\":%lu,\"at\":%lu,\"data\":\"%s\"}", i ? "," : "",
                 static_cast<unsigned long>(batch[i].boot), static_cast<unsigned long>(batch[i].seq),
                 static_cast<unsigned long>(batch[i].at), data);
    if (w < 0 || static_cast<size_t>(w) >= cap - used) return 0;
    used += w;
  }
  w = snprintf(out + used, cap - used, "]}");
  if (w < 0 || static_cast<size_t>(w) >= cap - used) return 0;
  return used + w;
}

enum SendOutcome : uint8_t {
  kDone,       // the server answered for the whole batch: remove it
  kRetry,      // keep it, try again soon
  kRetrySlow,  // keep it; trying soon will not help (wrong key, limit reached, badly built batch)
};

// `code` is the HTTP status, or anything below 100 when there was no answer. A 200
// only counts when it is the function's own answer.
inline SendOutcome classifyAnswer(int code, const char* body) {
  if (code == 200 && body &&
      (strstr(body, "\"status\":\"ok\"") || strstr(body, "\"status\":\"unknown_device\"") ||
       strstr(body, "\"status\":\"ignored\"")))
    return kDone;
  if (code == 400 || code == 401 || code == 413 || code == 429) return kRetrySlow;
  return kRetry;
}

// Waits longer after each failure: 30 s, 1, 2, 4, 8, 16 and then every 30 minutes.
// Slow failures wait 10 minutes at least. Safe across the millis() wrap.
class Backoff {
 public:
  static constexpr uint32_t kFirstMs = 30000UL, kSlowMs = 600000UL, kMostMs = 1800000UL;
  bool ready(uint32_t nowMs) const { return delay_ == 0 || nowMs - failedAt_ >= delay_; }
  void failed(uint32_t nowMs, bool slow = false) {
    uint32_t next = delay_ == 0 ? kFirstMs : (delay_ >= kMostMs / 2 ? kMostMs : delay_ * 2);
    if (slow && next < kSlowMs) next = kSlowMs;
    delay_ = next;
    failedAt_ = nowMs;
  }
  void succeeded() { delay_ = 0; }
  uint32_t delayMs() const { return delay_; }

 private:
  uint32_t delay_ = 0, failedAt_ = 0;
};

struct NodeConfig {
  char ssid[33] = "";
  char pass[64] = "";  // empty: an open network
  char url[161] = "";
  char key[65] = "";
  bool complete() const { return ssid[0] && url[0] && key[0]; }
};

// Sets one value; false (and nothing changes) when it is not acceptable.
inline bool setConfigValue(NodeConfig& c, const char* name, const char* value) {
  const size_t n = strlen(value);
  for (size_t i = 0; i < n; i++)
    if (static_cast<unsigned char>(value[i]) < 32 || value[i] == 127) return false;
  char* target = nullptr;
  if (strcmp(name, "ssid") == 0) {
    if (n < 1 || n >= sizeof(c.ssid)) return false;
    target = c.ssid;
  } else if (strcmp(name, "pass") == 0) {
    if (n != 0 && (n < 8 || n >= sizeof(c.pass))) return false;
    target = c.pass;
  } else if (strcmp(name, "url") == 0) {
    // Only HTTPS: the key travels in a header.
    if (n < 12 || n >= sizeof(c.url) || strncmp(value, "https://", 8) != 0 || strchr(value, ' ') || strchr(value, '@'))
      return false;
    target = c.url;
  } else if (strcmp(name, "key") == 0) {
    if (n != 64) return false;
    for (size_t i = 0; i < n; i++)
      if (!((value[i] >= '0' && value[i] <= '9') || (value[i] >= 'a' && value[i] <= 'f'))) return false;
    target = c.key;
  } else {
    return false;
  }
  memcpy(target, value, n + 1);
  return true;
}

// "<name> <value>": the value is the rest of the line as it is (a password may hold
// spaces). `name` receives the name; false when the line or the value is refused.
inline bool applyConfigLine(NodeConfig& c, const char* line, char* name, size_t nameCap) {
  const char* space = strchr(line, ' ');
  const size_t len = space ? static_cast<size_t>(space - line) : strlen(line);
  if (len == 0 || len >= nameCap) return false;
  memcpy(name, line, len);
  name[len] = 0;
  return setConfigValue(c, name, space ? space + 1 : "");
}

// The button that restarts the learning: hold it between 5 and 15 seconds and let
// go. It must have been seen released first, and a line held low for longer never
// counts: some serial programs keep the BOOT pin down through USB.
class HoldButton {
 public:
  static constexpr uint32_t kFromMs = 5000UL, kToMs = 15000UL;
  // Call often. True once, on the release that asks for the action.
  bool update(bool down, uint32_t nowMs) {
    if (!down) {
      const bool asked = held_ && nowMs - since_ >= kFromMs && nowMs - since_ <= kToMs;
      held_ = false;
      released_ = true;
      return asked;
    }
    if (!held_ && released_) {
      held_ = true;
      released_ = false;
      since_ = nowMs;
    }
    return false;
  }
  // Letting go now would count (to light the board's LED).
  bool armed(uint32_t nowMs) const { return held_ && nowMs - since_ >= kFromMs && nowMs - since_ <= kToMs; }

 private:
  bool held_ = false, released_ = false;
  uint32_t since_ = 0;
};

// The node's 16-digit id from its MAC, the same one scripts/node-keys.mjs derives.
inline void nodeIdFromMac(const uint8_t mac[6], char out[17]) {
  snprintf(out, 17, "%02x%02x%02xfffe%02x%02x%02x", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

}  // namespace apisense
