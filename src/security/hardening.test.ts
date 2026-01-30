import { describe, expect, it } from "vitest";
import { isBrowserActionBlocked, generateSecureToken, isSecurityStrictMode } from "./hardening.js";

describe("hardening", () => {
  describe("isBrowserActionBlocked", () => {
    it("blocks evaluate action", () => {
      expect(isBrowserActionBlocked("evaluate")).toBe(true);
    });

    it("allows click action", () => {
      expect(isBrowserActionBlocked("click")).toBe(false);
    });

    it("allows type action", () => {
      expect(isBrowserActionBlocked("type")).toBe(false);
    });

    it("allows snapshot action", () => {
      expect(isBrowserActionBlocked("snapshot")).toBe(false);
    });
  });

  describe("generateSecureToken", () => {
    it("generates 43-character base64url token", () => {
      const token = generateSecureToken();
      expect(token).toHaveLength(43);
    });

    it("generates unique tokens", () => {
      const t1 = generateSecureToken();
      const t2 = generateSecureToken();
      expect(t1).not.toBe(t2);
    });

    it("uses only base64url characters", () => {
      const token = generateSecureToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    });
  });

  describe("isSecurityStrictMode", () => {
    it("returns true by default", () => {
      expect(isSecurityStrictMode({})).toBe(true);
    });

    it("returns false when MOLTBOT_SECURITY_STRICT=0", () => {
      expect(isSecurityStrictMode({ MOLTBOT_SECURITY_STRICT: "0" })).toBe(false);
    });

    it("returns true when MOLTBOT_SECURITY_STRICT=1", () => {
      expect(isSecurityStrictMode({ MOLTBOT_SECURITY_STRICT: "1" })).toBe(true);
    });
  });
});
