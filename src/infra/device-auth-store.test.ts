import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  clearDeviceAuthToken,
  loadDeviceAuthToken,
  storeDeviceAuthToken,
} from "./device-auth-store.js";

describe("device-auth-store", () => {
  let tempDir: string;
  let testEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "moltbot-device-auth-"));
    testEnv = { CLAWDBOT_STATE_DIR: tempDir };
  });

  afterEach(async () => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe("storeDeviceAuthToken", () => {
    it("creates store file and stores token", () => {
      const entry = storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "secret-token",
        env: testEnv,
      });

      expect(entry.token).toBe("secret-token");
      expect(entry.role).toBe("gateway");
      expect(entry.scopes).toEqual([]);
      expect(entry.updatedAtMs).toBeGreaterThan(0);

      // Verify file was created
      const filePath = path.join(tempDir, "identity", "device-auth.json");
      expect(fs.existsSync(filePath)).toBe(true);

      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw);
      expect(parsed.version).toBe(1);
      expect(parsed.deviceId).toBe("device-123");
      expect(parsed.tokens.gateway.token).toBe("secret-token");
    });

    it("normalizes and sorts scopes", () => {
      const entry = storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "token",
        scopes: ["  write ", "read", "  write", "admin"],
        env: testEnv,
      });

      expect(entry.scopes).toEqual(["admin", "read", "write"]);
    });

    it("trims role names", () => {
      const entry = storeDeviceAuthToken({
        deviceId: "device-123",
        role: "  gateway  ",
        token: "token",
        env: testEnv,
      });

      expect(entry.role).toBe("gateway");
    });

    it("preserves existing tokens for same device", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "gateway-token",
        env: testEnv,
      });

      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "control",
        token: "control-token",
        env: testEnv,
      });

      const gateway = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });
      const control = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "control",
        env: testEnv,
      });

      expect(gateway?.token).toBe("gateway-token");
      expect(control?.token).toBe("control-token");
    });

    it("clears all tokens when device ID changes", () => {
      storeDeviceAuthToken({
        deviceId: "device-old",
        role: "gateway",
        token: "old-token",
        env: testEnv,
      });

      storeDeviceAuthToken({
        deviceId: "device-new",
        role: "control",
        token: "new-token",
        env: testEnv,
      });

      const oldEntry = loadDeviceAuthToken({
        deviceId: "device-old",
        role: "gateway",
        env: testEnv,
      });
      const newEntry = loadDeviceAuthToken({
        deviceId: "device-new",
        role: "control",
        env: testEnv,
      });

      expect(oldEntry).toBeNull();
      expect(newEntry?.token).toBe("new-token");
    });

    it("overwrites existing token for same role", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "old-token",
        env: testEnv,
      });

      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "new-token",
        env: testEnv,
      });

      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });

      expect(entry?.token).toBe("new-token");
    });

    it("sets restrictive file permissions", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "secret",
        env: testEnv,
      });

      const filePath = path.join(tempDir, "identity", "device-auth.json");
      const stats = fs.statSync(filePath);
      // Check that only owner has read/write (mode 0o600)
      expect(stats.mode & 0o777).toBe(0o600);
    });
  });

  describe("loadDeviceAuthToken", () => {
    it("returns null when file does not exist", () => {
      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });

      expect(entry).toBeNull();
    });

    it("returns null when device ID does not match", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "token",
        env: testEnv,
      });

      const entry = loadDeviceAuthToken({
        deviceId: "different-device",
        role: "gateway",
        env: testEnv,
      });

      expect(entry).toBeNull();
    });

    it("returns null when role does not exist", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "token",
        env: testEnv,
      });

      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "nonexistent",
        env: testEnv,
      });

      expect(entry).toBeNull();
    });

    it("returns entry when device ID and role match", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "secret-token",
        scopes: ["read", "write"],
        env: testEnv,
      });

      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });

      expect(entry).not.toBeNull();
      expect(entry?.token).toBe("secret-token");
      expect(entry?.role).toBe("gateway");
      expect(entry?.scopes).toEqual(["read", "write"]);
    });

    it("handles corrupted JSON gracefully", () => {
      const filePath = path.join(tempDir, "identity", "device-auth.json");
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, "not valid json {{{");

      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });

      expect(entry).toBeNull();
    });

    it("handles invalid version gracefully", () => {
      const filePath = path.join(tempDir, "identity", "device-auth.json");
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(
        filePath,
        JSON.stringify({ version: 99, deviceId: "device-123", tokens: {} }),
      );

      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });

      expect(entry).toBeNull();
    });

    it("handles missing tokens object gracefully", () => {
      const filePath = path.join(tempDir, "identity", "device-auth.json");
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify({ version: 1, deviceId: "device-123" }));

      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });

      expect(entry).toBeNull();
    });

    it("normalizes role for lookup", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "token",
        env: testEnv,
      });

      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "  gateway  ",
        env: testEnv,
      });

      expect(entry?.token).toBe("token");
    });
  });

  describe("clearDeviceAuthToken", () => {
    it("removes token for specified role", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "token",
        env: testEnv,
      });
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "control",
        token: "control-token",
        env: testEnv,
      });

      clearDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });

      const gateway = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });
      const control = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "control",
        env: testEnv,
      });

      expect(gateway).toBeNull();
      expect(control?.token).toBe("control-token");
    });

    it("does nothing when file does not exist", () => {
      // Should not throw
      clearDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });
    });

    it("does nothing when device ID does not match", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "token",
        env: testEnv,
      });

      clearDeviceAuthToken({
        deviceId: "different-device",
        role: "gateway",
        env: testEnv,
      });

      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });

      expect(entry?.token).toBe("token");
    });

    it("does nothing when role does not exist", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "token",
        env: testEnv,
      });

      clearDeviceAuthToken({
        deviceId: "device-123",
        role: "nonexistent",
        env: testEnv,
      });

      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });

      expect(entry?.token).toBe("token");
    });

    it("normalizes role for clearing", () => {
      storeDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        token: "token",
        env: testEnv,
      });

      clearDeviceAuthToken({
        deviceId: "device-123",
        role: "  gateway  ",
        env: testEnv,
      });

      const entry = loadDeviceAuthToken({
        deviceId: "device-123",
        role: "gateway",
        env: testEnv,
      });

      expect(entry).toBeNull();
    });
  });
});
