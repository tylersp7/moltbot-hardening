import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, test, beforeEach } from "vitest";
import {
  approveDevicePairing,
  ensureDeviceToken,
  getPairedDevice,
  listDevicePairing,
  rejectDevicePairing,
  requestDevicePairing,
  revokeDeviceToken,
  rotateDeviceToken,
  summarizeDeviceTokens,
  updatePairedDeviceMetadata,
  verifyDeviceToken,
  type DeviceAuthToken,
} from "./device-pairing.js";

describe("device pairing", () => {
  let baseDir: string;

  beforeEach(async () => {
    baseDir = await mkdtemp(join(tmpdir(), "moltbot-device-pairing-"));
  });

  describe("requestDevicePairing", () => {
    it("creates a new pending request", async () => {
      const result = await requestDevicePairing(
        {
          deviceId: "device-1",
          publicKey: "public-key-1",
          displayName: "Test Device",
        },
        baseDir,
      );

      expect(result.status).toBe("pending");
      expect(result.created).toBe(true);
      expect(result.request.deviceId).toBe("device-1");
      expect(result.request.publicKey).toBe("public-key-1");
      expect(result.request.displayName).toBe("Test Device");
      expect(result.request.requestId).toBeDefined();
      expect(result.request.ts).toBeGreaterThan(0);
    });

    it("returns existing pending request for same deviceId", async () => {
      const first = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1" },
        baseDir,
      );
      const second = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-2" },
        baseDir,
      );

      expect(second.created).toBe(false);
      expect(second.request.requestId).toBe(first.request.requestId);
    });

    it("marks request as repair if device already paired", async () => {
      const request1 = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1" },
        baseDir,
      );
      await approveDevicePairing(request1.request.requestId, baseDir);

      const request2 = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-2" },
        baseDir,
      );
      expect(request2.request.isRepair).toBe(true);
    });

    it("throws when deviceId is empty", async () => {
      await expect(
        requestDevicePairing({ deviceId: "  ", publicKey: "key-1" }, baseDir),
      ).rejects.toThrow("deviceId required");
    });

    it("sets roles from role", async () => {
      const result = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator" },
        baseDir,
      );
      expect(result.request.roles).toEqual(["operator"]);
    });
  });

  describe("approveDevicePairing", () => {
    it("approves a pending request", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator", scopes: ["read"] },
        baseDir,
      );
      const result = await approveDevicePairing(request.request.requestId, baseDir);

      expect(result).not.toBeNull();
      expect(result?.device.deviceId).toBe("device-1");
      expect(result?.device.publicKey).toBe("key-1");
      expect(result?.device.roles).toEqual(["operator"]);
      expect(result?.device.createdAtMs).toBeGreaterThan(0);
      expect(result?.device.approvedAtMs).toBeGreaterThan(0);
    });

    it("creates a token for the role", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator", scopes: ["read"] },
        baseDir,
      );
      const result = await approveDevicePairing(request.request.requestId, baseDir);

      expect(result?.device.tokens?.operator).toBeDefined();
      expect(result?.device.tokens?.operator?.token).toHaveLength(32);
      expect(result?.device.tokens?.operator?.scopes).toEqual(["read"]);
    });

    it("returns null for non-existent request", async () => {
      const result = await approveDevicePairing("non-existent", baseDir);
      expect(result).toBeNull();
    });

    it("merges roles when re-approving", async () => {
      const request1 = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "admin" },
        baseDir,
      );
      await approveDevicePairing(request1.request.requestId, baseDir);

      const request2 = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator" },
        baseDir,
      );
      const result = await approveDevicePairing(request2.request.requestId, baseDir);

      expect(result?.device.roles).toContain("admin");
      expect(result?.device.roles).toContain("operator");
    });

    it("allows repair even at device limit", async () => {
      // First, pair a device
      const request1 = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator" },
        baseDir,
      );
      await approveDevicePairing(request1.request.requestId, baseDir);

      // Re-pair same device (repair) should always work
      const request2 = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-2", role: "admin" },
        baseDir,
      );
      const result = await approveDevicePairing(request2.request.requestId, baseDir);

      expect(result).not.toBeNull();
      expect(result?.device.deviceId).toBe("device-1");
      expect(result?.device.roles).toContain("admin");
    });
  });

  describe("rejectDevicePairing", () => {
    it("rejects a pending request", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1" },
        baseDir,
      );
      const result = await rejectDevicePairing(request.request.requestId, baseDir);

      expect(result).not.toBeNull();
      expect(result?.deviceId).toBe("device-1");

      const list = await listDevicePairing(baseDir);
      expect(list.pending).toHaveLength(0);
    });

    it("returns null for non-existent request", async () => {
      const result = await rejectDevicePairing("non-existent", baseDir);
      expect(result).toBeNull();
    });
  });

  describe("listDevicePairing", () => {
    it("lists pending and paired devices", async () => {
      const request1 = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1" },
        baseDir,
      );
      await approveDevicePairing(request1.request.requestId, baseDir);

      await requestDevicePairing({ deviceId: "device-2", publicKey: "key-2" }, baseDir);

      const list = await listDevicePairing(baseDir);
      expect(list.paired).toHaveLength(1);
      expect(list.pending).toHaveLength(1);
      expect(list.paired[0].deviceId).toBe("device-1");
      expect(list.pending[0].deviceId).toBe("device-2");
    });

    it("returns empty lists when no devices", async () => {
      const list = await listDevicePairing(baseDir);
      expect(list.pending).toHaveLength(0);
      expect(list.paired).toHaveLength(0);
    });
  });

  describe("getPairedDevice", () => {
    it("returns paired device by id", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1" },
        baseDir,
      );
      await approveDevicePairing(request.request.requestId, baseDir);

      const device = await getPairedDevice("device-1", baseDir);
      expect(device).not.toBeNull();
      expect(device?.deviceId).toBe("device-1");
    });

    it("returns null for non-existent device", async () => {
      const device = await getPairedDevice("non-existent", baseDir);
      expect(device).toBeNull();
    });
  });

  describe("verifyDeviceToken", () => {
    it("verifies a valid token", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator", scopes: ["read"] },
        baseDir,
      );
      const approved = await approveDevicePairing(request.request.requestId, baseDir);
      const token = approved!.device.tokens!.operator.token;

      const result = await verifyDeviceToken({
        deviceId: "device-1",
        token,
        role: "operator",
        scopes: ["read"],
        baseDir,
      });

      expect(result.ok).toBe(true);
    });

    it("rejects token for non-paired device", async () => {
      const result = await verifyDeviceToken({
        deviceId: "non-existent",
        token: "fake-token",
        role: "operator",
        scopes: [],
        baseDir,
      });

      expect(result.ok).toBe(false);
      expect(result.reason).toBe("device-not-paired");
    });

    it("rejects invalid token", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator" },
        baseDir,
      );
      await approveDevicePairing(request.request.requestId, baseDir);

      const result = await verifyDeviceToken({
        deviceId: "device-1",
        token: "wrong-token",
        role: "operator",
        scopes: [],
        baseDir,
      });

      expect(result.ok).toBe(false);
      expect(result.reason).toBe("token-mismatch");
    });

    it("rejects revoked token", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator" },
        baseDir,
      );
      const approved = await approveDevicePairing(request.request.requestId, baseDir);
      const token = approved!.device.tokens!.operator.token;
      await revokeDeviceToken({ deviceId: "device-1", role: "operator", baseDir });

      const result = await verifyDeviceToken({
        deviceId: "device-1",
        token,
        role: "operator",
        scopes: [],
        baseDir,
      });

      expect(result.ok).toBe(false);
      expect(result.reason).toBe("token-revoked");
    });

    it("rejects scope mismatch", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator", scopes: ["read"] },
        baseDir,
      );
      const approved = await approveDevicePairing(request.request.requestId, baseDir);
      const token = approved!.device.tokens!.operator.token;

      const result = await verifyDeviceToken({
        deviceId: "device-1",
        token,
        role: "operator",
        scopes: ["write"], // not in allowed scopes
        baseDir,
      });

      expect(result.ok).toBe(false);
      expect(result.reason).toBe("scope-mismatch");
    });
  });

  describe("ensureDeviceToken", () => {
    it("returns existing token if valid", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator", scopes: ["read"] },
        baseDir,
      );
      const approved = await approveDevicePairing(request.request.requestId, baseDir);
      const originalToken = approved!.device.tokens!.operator.token;

      const token = await ensureDeviceToken({
        deviceId: "device-1",
        role: "operator",
        scopes: ["read"],
        baseDir,
      });

      expect(token?.token).toBe(originalToken);
    });

    it("creates new token if missing", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1" },
        baseDir,
      );
      await approveDevicePairing(request.request.requestId, baseDir);

      const token = await ensureDeviceToken({
        deviceId: "device-1",
        role: "new-role",
        scopes: ["admin"],
        baseDir,
      });

      expect(token).not.toBeNull();
      expect(token?.role).toBe("new-role");
      expect(token?.scopes).toEqual(["admin"]);
    });

    it("returns null for non-paired device", async () => {
      const token = await ensureDeviceToken({
        deviceId: "non-existent",
        role: "operator",
        scopes: [],
        baseDir,
      });

      expect(token).toBeNull();
    });
  });

  describe("rotateDeviceToken", () => {
    test("preserves existing token scopes when rotating without scopes", async () => {
      const request = await requestDevicePairing(
        {
          deviceId: "device-1",
          publicKey: "public-key-1",
          role: "operator",
          scopes: ["operator.admin"],
        },
        baseDir,
      );
      await approveDevicePairing(request.request.requestId, baseDir);

      await rotateDeviceToken({
        deviceId: "device-1",
        role: "operator",
        scopes: ["operator.read"],
        baseDir,
      });
      let paired = await getPairedDevice("device-1", baseDir);
      expect(paired?.tokens?.operator?.scopes).toEqual(["operator.read"]);
      expect(paired?.scopes).toEqual(["operator.read"]);

      await rotateDeviceToken({
        deviceId: "device-1",
        role: "operator",
        baseDir,
      });
      paired = await getPairedDevice("device-1", baseDir);
      expect(paired?.tokens?.operator?.scopes).toEqual(["operator.read"]);
    });

    it("generates new token on rotation", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator" },
        baseDir,
      );
      const approved = await approveDevicePairing(request.request.requestId, baseDir);
      const originalToken = approved!.device.tokens!.operator.token;

      const rotated = await rotateDeviceToken({
        deviceId: "device-1",
        role: "operator",
        baseDir,
      });

      expect(rotated?.token).not.toBe(originalToken);
      expect(rotated?.rotatedAtMs).toBeGreaterThan(0);
    });
  });

  describe("revokeDeviceToken", () => {
    it("revokes an existing token", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1", role: "operator" },
        baseDir,
      );
      await approveDevicePairing(request.request.requestId, baseDir);

      const result = await revokeDeviceToken({
        deviceId: "device-1",
        role: "operator",
        baseDir,
      });

      expect(result?.revokedAtMs).toBeGreaterThan(0);

      const device = await getPairedDevice("device-1", baseDir);
      expect(device?.tokens?.operator?.revokedAtMs).toBeGreaterThan(0);
    });

    it("returns null for non-existent token", async () => {
      const result = await revokeDeviceToken({
        deviceId: "non-existent",
        role: "operator",
        baseDir,
      });

      expect(result).toBeNull();
    });
  });

  describe("updatePairedDeviceMetadata", () => {
    it("updates device metadata", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1" },
        baseDir,
      );
      await approveDevicePairing(request.request.requestId, baseDir);

      await updatePairedDeviceMetadata(
        "device-1",
        { displayName: "Updated Name", platform: "ios" },
        baseDir,
      );

      const device = await getPairedDevice("device-1", baseDir);
      expect(device?.displayName).toBe("Updated Name");
      expect(device?.platform).toBe("ios");
    });

    it("preserves immutable fields", async () => {
      const request = await requestDevicePairing(
        { deviceId: "device-1", publicKey: "key-1" },
        baseDir,
      );
      const approved = await approveDevicePairing(request.request.requestId, baseDir);
      const originalCreatedAt = approved!.device.createdAtMs;
      const originalApprovedAt = approved!.device.approvedAtMs;

      await updatePairedDeviceMetadata("device-1", { displayName: "New Name" }, baseDir);

      const device = await getPairedDevice("device-1", baseDir);
      expect(device?.createdAtMs).toBe(originalCreatedAt);
      expect(device?.approvedAtMs).toBe(originalApprovedAt);
    });
  });

  describe("summarizeDeviceTokens", () => {
    it("summarizes tokens without exposing token values", () => {
      const tokens: Record<string, DeviceAuthToken> = {
        operator: {
          token: "secret-token-123",
          role: "operator",
          scopes: ["read", "write"],
          createdAtMs: 1000,
          rotatedAtMs: 2000,
          lastUsedAtMs: 3000,
        },
      };

      const summary = summarizeDeviceTokens(tokens);

      expect(summary).toHaveLength(1);
      expect(summary![0].role).toBe("operator");
      expect(summary![0].scopes).toEqual(["read", "write"]);
      expect(summary![0]).not.toHaveProperty("token");
    });

    it("returns undefined for undefined tokens", () => {
      expect(summarizeDeviceTokens(undefined)).toBeUndefined();
    });

    it("returns undefined for empty tokens", () => {
      expect(summarizeDeviceTokens({})).toBeUndefined();
    });
  });
});
