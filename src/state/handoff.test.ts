import { describe, expect, it, vi } from "vitest";
import { atMost, once, released, releaseLater, safeErrorText } from "./handoff";

const deferred = () => {
  let resolve!: () => void, reject!: (e: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

describe("handing the data over to a recreated screen", () => {
  it("makes the next opening wait for everything still closing, even if one part fails", async () => {
    const opening = deferred(),
      closingOld = deferred();
    releaseLater(opening.promise, undefined);
    releaseLater(closingOld.promise);
    let open = false;
    const next = released().then(() => {
      open = true;
    });
    opening.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(open).toBe(false);
    closingOld.reject(new Error("busy"));
    await next;
    expect(open).toBe(true);
  });
  it("closes only once however many times it is asked", async () => {
    const work = vi.fn(async () => {});
    const dispose = once(work);
    await Promise.all([dispose(), dispose()]);
    await dispose();
    expect(work).toHaveBeenCalledTimes(1);
  });
  it("does not wait for ever for something that hangs", async () => {
    vi.useFakeTimers();
    try {
      let done = false;
      const waiting = atMost(new Promise(() => {}), 3000).then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(2999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await waiting;
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it("never lets a database key reach the log", () => {
    const key = "0123456789abcdef".repeat(4);
    const text = safeErrorText(new Error(`near "x'${key}'": syntax error`));
    expect(text).not.toContain(key);
    expect(text).toContain("<oculto>");
    expect(safeErrorText("database is locked")).toBe("database is locked");
  });
});
