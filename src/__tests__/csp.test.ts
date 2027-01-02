import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy } from "@/lib/csp";

describe("buildContentSecurityPolicy", () => {
  it("allows scripts only with the request nonce and never unsafe-inline", () => {
    const csp = buildContentSecurityPolicy("abc123", true, true);
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).not.toMatch(/script-src[^;]*unsafe-eval/);
    expect(csp).toContain("script-src-attr 'none'");
  });

  it("allows unsafe-eval only outside production", () => {
    expect(buildContentSecurityPolicy("n", false, false)).toMatch(/script-src[^;]*unsafe-eval/);
  });

  it("upgrades insecure requests only in production over HTTPS (plain-HTTP test candidate must still load its assets)", () => {
    expect(buildContentSecurityPolicy("n", true, true)).toContain("upgrade-insecure-requests");
    expect(buildContentSecurityPolicy("n", true, false)).not.toContain("upgrade-insecure-requests");
    expect(buildContentSecurityPolicy("n", false, true)).not.toContain("upgrade-insecure-requests");
  });
});
