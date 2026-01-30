import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

describe("gateway strict security mode", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns false when MOLTBOT_SECURITY_STRICT=0", async () => {
    vi.stubEnv("MOLTBOT_SECURITY_STRICT", "0");
    const { isSecurityStrictMode } = await import("../security/hardening.js");
    expect(isSecurityStrictMode()).toBe(false);
  });

  it("returns true by default for strict mode", async () => {
    const { isSecurityStrictMode } = await import("../security/hardening.js");
    expect(isSecurityStrictMode({ MOLTBOT_SECURITY_STRICT: undefined })).toBe(true);
  });
});
