import { describe, expect, it } from "vitest";
import { mapsLink } from "./mapsLink";

describe("the apiary's place in the phone's maps", () => {
  it("is an HTTPS address with only the two coordinates", () => {
    const url = new URL(mapsLink(20.5, -89.3));
    expect(url.protocol).toBe("https:");
    expect(url.hostname).toBe("www.google.com");
    expect([...url.searchParams.entries()]).toEqual([
      ["api", "1"],
      ["query", "20.5,-89.3"],
    ]);
  });
});
