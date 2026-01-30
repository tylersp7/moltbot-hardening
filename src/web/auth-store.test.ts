import fs from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { withTempHome } from "../../test/helpers/temp-home.js";

describe("web/auth-store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("resolveWebCredsPath", () => {
    it("returns creds.json path within auth dir", async () => {
      const { resolveWebCredsPath } = await import("./auth-store.js");
      const result = resolveWebCredsPath("/auth/dir");
      expect(result).toBe("/auth/dir/creds.json");
    });
  });

  describe("resolveWebCredsBackupPath", () => {
    it("returns creds.json.bak path within auth dir", async () => {
      const { resolveWebCredsBackupPath } = await import("./auth-store.js");
      const result = resolveWebCredsBackupPath("/auth/dir");
      expect(result).toBe("/auth/dir/creds.json.bak");
    });
  });

  describe("hasWebCredsSync", () => {
    it("returns true when creds.json exists with content", async () => {
      await withTempHome(async (home) => {
        vi.resetModules();
        const { hasWebCredsSync, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), '{"me":{"id":"123"}}');

        expect(hasWebCredsSync(authDir)).toBe(true);
      });
    });

    it("returns false when creds.json does not exist", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { hasWebCredsSync, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        expect(hasWebCredsSync(authDir)).toBe(false);
      });
    });

    it("returns false when creds.json is empty", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { hasWebCredsSync, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), "");

        expect(hasWebCredsSync(authDir)).toBe(false);
      });
    });

    it("returns false when creds.json is a single character", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { hasWebCredsSync, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), "{");

        expect(hasWebCredsSync(authDir)).toBe(false);
      });
    });
  });

  describe("maybeRestoreCredsFromBackup", () => {
    it("does nothing when creds.json is valid", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { maybeRestoreCredsFromBackup, resolveDefaultWebAuthDir } =
          await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), '{"valid":true}');
        fs.writeFileSync(path.join(authDir, "creds.json.bak"), '{"backup":true}');

        maybeRestoreCredsFromBackup(authDir);

        const content = fs.readFileSync(path.join(authDir, "creds.json"), "utf-8");
        expect(JSON.parse(content)).toEqual({ valid: true });
      });
    });

    it("restores from backup when creds.json is missing", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { maybeRestoreCredsFromBackup, resolveDefaultWebAuthDir } =
          await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json.bak"), '{"backup":true}');

        maybeRestoreCredsFromBackup(authDir);

        const content = fs.readFileSync(path.join(authDir, "creds.json"), "utf-8");
        expect(JSON.parse(content)).toEqual({ backup: true });
      });
    });

    it("does not restore when creds.json has content but is invalid JSON", async () => {
      // The function only restores when creds.json is missing or <= 1 byte.
      // Invalid JSON content that's > 1 byte doesn't trigger restore (exception is caught).
      await withTempHome(async () => {
        vi.resetModules();
        const { maybeRestoreCredsFromBackup, resolveDefaultWebAuthDir } =
          await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), "not valid json {{");
        fs.writeFileSync(path.join(authDir, "creds.json.bak"), '{"backup":true}');

        maybeRestoreCredsFromBackup(authDir);

        // Original stays as-is since readCredsJsonRaw returns content (size > 1)
        const content = fs.readFileSync(path.join(authDir, "creds.json"), "utf-8");
        expect(content).toBe("not valid json {{");
      });
    });

    it("does nothing when both creds and backup are missing", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { maybeRestoreCredsFromBackup, resolveDefaultWebAuthDir } =
          await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });

        // Should not throw
        maybeRestoreCredsFromBackup(authDir);

        expect(fs.existsSync(path.join(authDir, "creds.json"))).toBe(false);
      });
    });

    it("does nothing when backup is also corrupted", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { maybeRestoreCredsFromBackup, resolveDefaultWebAuthDir } =
          await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), "bad");
        fs.writeFileSync(path.join(authDir, "creds.json.bak"), "also bad");

        maybeRestoreCredsFromBackup(authDir);

        // Original stays as-is since backup can't be parsed
        const content = fs.readFileSync(path.join(authDir, "creds.json"), "utf-8");
        expect(content).toBe("bad");
      });
    });
  });

  describe("webAuthExists", () => {
    it("returns true when valid creds.json exists", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { webAuthExists, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), '{"me":{"id":"123"}}');

        expect(await webAuthExists(authDir)).toBe(true);
      });
    });

    it("returns false when auth dir does not exist", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { webAuthExists, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        expect(await webAuthExists(authDir)).toBe(false);
      });
    });

    it("returns false when creds.json is missing", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { webAuthExists, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });

        expect(await webAuthExists(authDir)).toBe(false);
      });
    });

    it("returns false when creds.json has invalid JSON", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { webAuthExists, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), "not json {{");

        expect(await webAuthExists(authDir)).toBe(false);
      });
    });

    it("restores from backup and returns true if backup is valid", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { webAuthExists, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json.bak"), '{"me":{"id":"restored"}}');

        expect(await webAuthExists(authDir)).toBe(true);
      });
    });
  });

  describe("readWebSelfId", () => {
    it("returns e164 and jid when creds.json has me.id", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { readWebSelfId, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(
          path.join(authDir, "creds.json"),
          '{"me":{"id":"15551234567@s.whatsapp.net"}}',
        );

        const result = readWebSelfId(authDir);
        expect(result.jid).toBe("15551234567@s.whatsapp.net");
        expect(result.e164).toBe("+15551234567");
      });
    });

    it("returns null values when creds.json is missing", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { readWebSelfId, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        const result = readWebSelfId(authDir);
        expect(result.jid).toBeNull();
        expect(result.e164).toBeNull();
      });
    });

    it("returns null values when creds.json has no me field", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { readWebSelfId, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), "{}");

        const result = readWebSelfId(authDir);
        expect(result.jid).toBeNull();
        expect(result.e164).toBeNull();
      });
    });

    it("returns null values when creds.json is corrupted", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { readWebSelfId, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), "bad json");

        const result = readWebSelfId(authDir);
        expect(result.jid).toBeNull();
        expect(result.e164).toBeNull();
      });
    });
  });

  describe("getWebAuthAgeMs", () => {
    it("returns age in milliseconds when creds.json exists", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { getWebAuthAgeMs, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), "{}");

        const age = getWebAuthAgeMs(authDir);
        expect(age).not.toBeNull();
        expect(age).toBeGreaterThanOrEqual(0);
        expect(age).toBeLessThan(1000); // Just created, should be under 1 second
      });
    });

    it("returns null when creds.json does not exist", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { getWebAuthAgeMs, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        const age = getWebAuthAgeMs(authDir);
        expect(age).toBeNull();
      });
    });
  });

  describe("logWebSelfId", () => {
    it("logs identity info to runtime", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { logWebSelfId, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(
          path.join(authDir, "creds.json"),
          '{"me":{"id":"15551234567@s.whatsapp.net"}}',
        );

        const runtime = { log: vi.fn(), error: vi.fn(), exit: vi.fn() };
        logWebSelfId(authDir, runtime as never);

        expect(runtime.log).toHaveBeenCalledTimes(1);
        const loggedMessage = runtime.log.mock.calls[0][0];
        expect(loggedMessage).toContain("+15551234567");
      });
    });

    it("includes channel prefix when requested", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { logWebSelfId, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(
          path.join(authDir, "creds.json"),
          '{"me":{"id":"15551234567@s.whatsapp.net"}}',
        );

        const runtime = { log: vi.fn(), error: vi.fn(), exit: vi.fn() };
        logWebSelfId(authDir, runtime as never, true);

        const loggedMessage = runtime.log.mock.calls[0][0];
        expect(loggedMessage).toContain("Web Channel:");
      });
    });

    it("logs unknown when no identity found", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { logWebSelfId, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        const runtime = { log: vi.fn(), error: vi.fn(), exit: vi.fn() };
        logWebSelfId(authDir, runtime as never);

        const loggedMessage = runtime.log.mock.calls[0][0];
        expect(loggedMessage).toContain("unknown");
      });
    });
  });

  describe("pickWebChannel", () => {
    it("returns web channel when auth exists and pref is auto", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { pickWebChannel, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), '{"me":{}}');

        const result = await pickWebChannel("auto", authDir);
        expect(result).toBe("web");
      });
    });

    it("returns specified channel when auth exists", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { pickWebChannel, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        fs.mkdirSync(authDir, { recursive: true });
        fs.writeFileSync(path.join(authDir, "creds.json"), '{"me":{}}');

        const result = await pickWebChannel("web", authDir);
        expect(result).toBe("web");
      });
    });

    it("throws when no web session found", async () => {
      await withTempHome(async () => {
        vi.resetModules();
        const { pickWebChannel, resolveDefaultWebAuthDir } = await import("./auth-store.js");
        const authDir = resolveDefaultWebAuthDir();

        await expect(pickWebChannel("auto", authDir)).rejects.toThrow(
          /No WhatsApp Web session found/,
        );
      });
    });
  });
});
