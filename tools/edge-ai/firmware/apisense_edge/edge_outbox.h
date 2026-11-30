// Messages waiting to reach the server, kept in flash so they survive a power cut.
// Portable C++ (no Arduino): the files are behind QueueFiles, which edge_wifi.h
// implements with LittleFS and the tests with memory.
//
// The queue is a row of small numbered files of up to 50 records. A file is only
// appended to, and removed whole once the server answered for all of it. A power
// cut between that answer and the removal sends those messages again; the server
// recognises them. When the queue is full the oldest file is dropped.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include "edge_learn.h"  // crc32

namespace apisense {

constexpr size_t kSegmentRecords = 50;  // also the largest batch the server takes
constexpr size_t kMaxSegments = 30;     // 1500 messages: about ten days at one every 10 minutes
constexpr size_t kMessageBytes = 8;
constexpr size_t kRecordBytes = 24;  // boot, seq, at, the 8-byte message, CRC-32 of the rest

struct Pending {
  uint32_t boot;  // which start of the node made it
  uint32_t seq;   // its number within that start
  uint32_t at;    // Unix seconds when the sound was measured
  uint8_t data[kMessageBytes];
};

inline void putU32(uint8_t* out, uint32_t v) {
  for (int i = 0; i < 4; i++) out[i] = static_cast<uint8_t>(v >> (8 * i));
}
inline uint32_t getU32(const uint8_t* in) {
  uint32_t v = 0;
  for (int i = 0; i < 4; i++) v |= static_cast<uint32_t>(in[i]) << (8 * i);
  return v;
}
inline void packPending(const Pending& p, uint8_t out[kRecordBytes]) {
  putU32(out, p.boot);
  putU32(out + 4, p.seq);
  putU32(out + 8, p.at);
  memcpy(out + 12, p.data, kMessageBytes);
  putU32(out + 20, crc32(out, 20));
}
inline bool unpackPending(const uint8_t in[kRecordBytes], Pending& p) {
  if (getU32(in + 20) != crc32(in, 20)) return false;
  p.boot = getU32(in);
  p.seq = getU32(in + 4);
  p.at = getU32(in + 8);
  memcpy(p.data, in + 12, kMessageBytes);
  return true;
}

class QueueFiles {
 public:
  // The numbers of the files that exist, in any order; returns how many (at most max).
  virtual size_t list(uint32_t* out, size_t max) = 0;
  virtual size_t size(uint32_t id) = 0;
  virtual size_t read(uint32_t id, uint8_t* out, size_t max) = 0;
  virtual bool append(uint32_t id, const uint8_t* data, size_t n) = 0;
  virtual void remove(uint32_t id) = 0;
};

class Outbox {
 public:
  explicit Outbox(QueueFiles& files) : files_(files) {}

  bool push(const Pending& p) {
    Span s = span();
    uint32_t target = s.count ? s.newest : 1;
    if (s.count) {
      const size_t bytes = files_.size(s.newest);
      // A half written tail would shift every record after it: start a new file.
      if (bytes % kRecordBytes != 0 || bytes / kRecordBytes >= kSegmentRecords) target = s.newest + 1;
    }
    if (s.count && target != s.newest) {
      while (s.count >= kMaxSegments) {
        dropped_ += static_cast<uint32_t>(files_.size(s.oldest) / kRecordBytes);
        files_.remove(s.oldest);
        s = span();
      }
    }
    uint8_t record[kRecordBytes];
    packPending(p, record);
    return files_.append(target, record, kRecordBytes);
  }

  // The oldest batch (at most kSegmentRecords) in the order it was measured; 0 when
  // nothing waits. Damaged records are skipped.
  size_t front(Pending* out) {
    for (Span s = span(); s.count; s = span()) {
      front_ = s.oldest;
      const size_t got = files_.read(s.oldest, buffer_, sizeof(buffer_));
      size_t n = 0;
      for (size_t at = 0; at + kRecordBytes <= got; at += kRecordBytes)
        if (unpackPending(buffer_ + at, out[n])) n++;
      if (n) return n;
      files_.remove(s.oldest);  // nothing usable in it
    }
    return 0;
  }
  // Removes the batch the last front() gave.
  void popFront() {
    if (front_) files_.remove(front_);
    front_ = 0;
  }

  // Throws away everything that waits; returns how many messages that was.
  size_t clear() {
    size_t total = 0;
    for (Span s = span(); s.count; s = span()) {
      const size_t records = files_.size(s.oldest) / kRecordBytes;
      files_.remove(s.oldest);
      if (files_.size(s.oldest)) break;  // flash refused: do not spin, nor count it
      total += records;
    }
    front_ = 0;
    return total;
  }

  size_t waiting() {
    uint32_t ids[kListed];
    const size_t n = files_.list(ids, kListed);
    size_t total = 0;
    for (size_t i = 0; i < n; i++) total += files_.size(ids[i]) / kRecordBytes;
    return total;
  }
  uint32_t dropped() const { return dropped_; }  // lost to a full queue since this start

 private:
  static constexpr size_t kListed = kMaxSegments + 4;
  struct Span {
    size_t count;
    uint32_t oldest, newest;
  };
  Span span() {
    uint32_t ids[kListed];
    const size_t n = files_.list(ids, kListed);
    Span s = {n, 0, 0};
    for (size_t i = 0; i < n; i++) {
      if (!s.oldest || ids[i] < s.oldest) s.oldest = ids[i];
      if (ids[i] > s.newest) s.newest = ids[i];
    }
    return s;
  }

  QueueFiles& files_;
  uint32_t front_ = 0;
  uint32_t dropped_ = 0;
  uint8_t buffer_[kSegmentRecords * kRecordBytes];  // not on the 8 KB task stack
};

}  // namespace apisense
