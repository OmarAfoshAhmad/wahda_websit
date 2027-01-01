import { describe, expect, it } from "vitest";
import { clientIpFrom } from "@/lib/client-ip";

const h = (init: Record<string, string>) => new Headers(init);

describe("clientIpFrom", () => {
  it("prefers X-Real-IP, which nginx sets from the real connection", () => {
    expect(clientIpFrom(h({ "x-real-ip": "41.1.1.1", "x-forwarded-for": "6.6.6.6, 41.1.1.1" }))).toBe("41.1.1.1");
  });
  it("uses the last X-Forwarded-For entry, never the client-controlled first one", () => {
    expect(clientIpFrom(h({ "x-forwarded-for": "6.6.6.6, 7.7.7.7, 41.1.1.1" }))).toBe("41.1.1.1");
  });
  it("returns null without proxy headers", () => {
    expect(clientIpFrom(h({}))).toBeNull();
  });
});
