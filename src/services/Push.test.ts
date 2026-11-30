import { describe, expect, it } from "vitest";
import {
  createRegistrar,
  foregroundBehaviour,
  registerForPush,
  routeForNotification,
  type PushDeps,
  type PushOutcome,
} from "./Push";

function deps(over: Partial<PushDeps> = {}) {
  const claimed: string[][] = [];
  const d: PushDeps = {
    enabled: true,
    platform: "android",
    allowed: async () => true,
    token: async () => "fcm-token-aaaaaaaaaaaaaaaaaaaa",
    claim: async (t, p) => void claimed.push([t, p]),
    ...over,
  };
  return { d, claimed };
}

describe("push registration", () => {
  it("registers the device token for the account", async () => {
    const { d, claimed } = deps();
    expect(await registerForPush(d)).toEqual({
      outcome: "registered",
      token: "fcm-token-aaaaaaaaaaaaaaaaaaaa",
    });
    expect(claimed).toEqual([["fcm-token-aaaaaaaaaaaaaaaaaaaa", "android"]]);
  });
  it("does nothing when push is off or on another platform", async () => {
    const off = deps({ enabled: false });
    expect(await registerForPush(off.d)).toEqual({ outcome: "disabled" });
    const ios = deps({ platform: "ios" });
    expect(await registerForPush(ios.d)).toEqual({ outcome: "disabled" });
    expect(off.claimed.concat(ios.claimed)).toEqual([]);
  });
  it("stops quietly when the person refuses notifications", async () => {
    const { d, claimed } = deps({ allowed: async () => false });
    expect(await registerForPush(d)).toEqual({ outcome: "denied" });
    expect(claimed).toEqual([]);
  });
  it("never throws: a missing token or a failing server means no push", async () => {
    expect(await registerForPush(deps({ token: async () => null }).d)).toEqual({
      outcome: "failed",
    });
    expect(
      await registerForPush(
        deps({
          claim: async () => {
            throw new Error("sin red");
          },
        }).d,
      ),
    ).toEqual({ outcome: "failed" });
  });
});

describe("registration retries", () => {
  function counting(...outcomes: PushOutcome[]) {
    let calls = 0;
    return {
      attempt: async () => outcomes[Math.min(calls++, outcomes.length - 1)]!,
      calls: () => calls,
    };
  }
  it("tries again after a failure and stops once registered", async () => {
    const registrar = createRegistrar();
    const c = counting("failed", "registered");
    for (let i = 0; i < 4; i++) await registrar.run(c.attempt);
    expect(c.calls()).toBe(2);
  });
  it("does not ask again after a refusal", async () => {
    const registrar = createRegistrar();
    const c = counting("denied");
    await registrar.run(c.attempt);
    await registrar.run(c.attempt);
    expect(c.calls()).toBe(1);
  });
  it("tries again when the attempt itself throws", async () => {
    const registrar = createRegistrar();
    await registrar.run(async () => {
      throw new Error("sin red");
    });
    const c = counting("registered");
    await registrar.run(c.attempt);
    expect(c.calls()).toBe(1);
  });
  it("never runs two attempts at once", async () => {
    const registrar = createRegistrar();
    let finish: (o: PushOutcome) => void = () => {};
    const first = registrar.run(() => new Promise<PushOutcome>((r) => (finish = r)));
    const c = counting("registered");
    await registrar.run(c.attempt);
    expect(c.calls()).toBe(0);
    finish("failed");
    await first;
    await registrar.run(c.attempt);
    expect(c.calls()).toBe(1);
  });
  it("starts over for another session, ignoring what the old one finishes", async () => {
    const registrar = createRegistrar();
    let finish: (o: PushOutcome) => void = () => {};
    const old = registrar.run(() => new Promise<PushOutcome>((r) => (finish = r)));
    registrar.reset();
    finish("registered");
    await old;
    const c = counting("registered");
    await registrar.run(c.attempt);
    expect(c.calls()).toBe(1);
  });
});

describe("notifications with the app open", () => {
  it("shows them all; only node alerts make a sound", () => {
    for (const kind of ["verdict", "node_silent", "reminder"]) {
      const shown = foregroundBehaviour({ kind });
      expect(shown.shouldShowBanner && shown.shouldShowList).toBe(true);
      expect(shown.shouldPlaySound).toBe(kind !== "reminder");
    }
  });
});

describe("notification routing", () => {
  it("opens the alerts for node verdicts and the hive for a silent node", () => {
    expect(routeForNotification({ kind: "verdict", hive_id: "h1" })).toBe("/alerts");
    expect(routeForNotification({ kind: "node_silent", hive_id: "h1" })).toBe("/hive/h1");
    expect(routeForNotification({ kind: "node_silent" })).toBe("/alerts");
    expect(routeForNotification(undefined)).toBe("/alerts");
    // The reminder the phone schedules itself opens the hives.
    expect(routeForNotification({ kind: "reminder" })).toBe("/hive");
  });
});
