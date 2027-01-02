import { afterEach, describe, expect, it, vi } from "vitest";
import { secureCookies } from "@/lib/cookie-secure";

afterEach(() => vi.unstubAllEnvs());

describe("secureCookies", () => {
  it("is on in production by default", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("INSECURE_COOKIES", "");
    expect(secureCookies()).toBe(true);
  });
  it("is off outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(secureCookies()).toBe(false);
  });
  it("is off only when the test candidate sets INSECURE_COOKIES=true", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("INSECURE_COOKIES", "true");
    expect(secureCookies()).toBe(false);
    vi.stubEnv("INSECURE_COOKIES", "1");
    expect(secureCookies()).toBe(true);
  });
});
