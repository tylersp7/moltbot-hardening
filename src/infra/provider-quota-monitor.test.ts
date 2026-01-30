import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  checkProviderQuotas,
  formatQuotaAlerts,
  formatResetTime,
  getProviderQuotaStatus,
  resolveQuotaLevel,
  resetQuotaMonitorForTest,
  type QuotaAlert,
} from "./provider-quota-monitor.js";
import type { UsageSummary } from "./provider-usage.types.js";

describe("provider-quota-monitor", () => {
  beforeEach(() => {
    resetQuotaMonitorForTest();
  });

  afterEach(() => {
    resetQuotaMonitorForTest();
  });

  describe("resolveQuotaLevel", () => {
    it("returns ok for usage below warn threshold", () => {
      expect(resolveQuotaLevel(50)).toBe("ok");
      expect(resolveQuotaLevel(79)).toBe("ok");
    });

    it("returns warn for usage at or above warn threshold", () => {
      expect(resolveQuotaLevel(80)).toBe("warn");
      expect(resolveQuotaLevel(85)).toBe("warn");
      expect(resolveQuotaLevel(94)).toBe("warn");
    });

    it("returns critical for usage at or above critical threshold", () => {
      expect(resolveQuotaLevel(95)).toBe("critical");
      expect(resolveQuotaLevel(100)).toBe("critical");
    });

    it("respects custom thresholds", () => {
      expect(resolveQuotaLevel(60, 50, 75)).toBe("warn");
      expect(resolveQuotaLevel(76, 50, 75)).toBe("critical");
    });
  });

  describe("formatResetTime", () => {
    it("returns null for undefined resetAt", () => {
      expect(formatResetTime(undefined)).toBeNull();
    });

    it('returns "now" for past times', () => {
      const now = Date.now();
      expect(formatResetTime(now - 1000, now)).toBe("now");
    });

    it("formats minutes correctly", () => {
      const now = Date.now();
      expect(formatResetTime(now + 30 * 60 * 1000, now)).toBe("30m");
    });

    it("formats hours correctly", () => {
      const now = Date.now();
      expect(formatResetTime(now + 2 * 60 * 60 * 1000, now)).toBe("2h");
    });

    it("formats hours and minutes correctly", () => {
      const now = Date.now();
      expect(formatResetTime(now + 2 * 60 * 60 * 1000 + 30 * 60 * 1000, now)).toBe("2h 30m");
    });

    it("formats days correctly", () => {
      const now = Date.now();
      expect(formatResetTime(now + 2 * 24 * 60 * 60 * 1000, now)).toBe("2d 0h");
    });
  });

  describe("checkProviderQuotas", () => {
    it("returns empty alerts for healthy usage", () => {
      const summary: UsageSummary = {
        updatedAt: Date.now(),
        providers: [
          {
            provider: "anthropic",
            displayName: "Anthropic",
            windows: [{ label: "daily", usedPercent: 50 }],
          },
        ],
      };

      const result = checkProviderQuotas(summary);
      expect(result.alerts).toHaveLength(0);
      expect(result.providers).toBe(1);
    });

    it("returns alerts for high usage", () => {
      const summary: UsageSummary = {
        updatedAt: Date.now(),
        providers: [
          {
            provider: "anthropic",
            displayName: "Anthropic",
            windows: [
              { label: "daily", usedPercent: 85, resetAt: Date.now() + 3600000 },
              { label: "monthly", usedPercent: 50 },
            ],
          },
        ],
      };

      const result = checkProviderQuotas(summary);
      expect(result.alerts).toHaveLength(1);
      expect(result.alerts[0]).toMatchObject({
        provider: "anthropic",
        displayName: "Anthropic",
        window: "daily",
        usedPercent: 85,
        level: "warn",
      });
    });

    it("returns critical alerts first", () => {
      const summary: UsageSummary = {
        updatedAt: Date.now(),
        providers: [
          {
            provider: "anthropic",
            displayName: "Anthropic",
            windows: [{ label: "daily", usedPercent: 85 }],
          },
          {
            provider: "openai-codex",
            displayName: "OpenAI Codex",
            windows: [{ label: "daily", usedPercent: 98 }],
          },
        ],
      };

      const result = checkProviderQuotas(summary);
      expect(result.alerts).toHaveLength(2);
      expect(result.alerts[0].level).toBe("critical");
      expect(result.alerts[1].level).toBe("warn");
    });

    it("captures errors from providers", () => {
      const summary: UsageSummary = {
        updatedAt: Date.now(),
        providers: [
          {
            provider: "anthropic",
            displayName: "Anthropic",
            windows: [],
            error: "API error",
          },
        ],
      };

      const result = checkProviderQuotas(summary);
      expect(result.alerts).toHaveLength(0);
      expect(result.errors).toContain("Anthropic: API error");
    });
  });

  describe("formatQuotaAlerts", () => {
    it("returns empty array for no alerts", () => {
      expect(formatQuotaAlerts([])).toEqual([]);
    });

    it("formats alerts with level indicators", () => {
      const alerts: QuotaAlert[] = [
        {
          provider: "anthropic",
          displayName: "Anthropic",
          window: "daily",
          usedPercent: 85,
          level: "warn",
        },
        {
          provider: "openai-codex",
          displayName: "OpenAI Codex",
          window: "daily",
          usedPercent: 98,
          level: "critical",
        },
      ];

      const lines = formatQuotaAlerts(alerts);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain("🟡");
      expect(lines[0]).toContain("Anthropic");
      expect(lines[0]).toContain("15% left");
      expect(lines[1]).toContain("🔴");
      expect(lines[1]).toContain("OpenAI Codex");
      expect(lines[1]).toContain("2% left");
    });

    it("includes reset time when available", () => {
      const now = Date.now();
      const alerts: QuotaAlert[] = [
        {
          provider: "anthropic",
          displayName: "Anthropic",
          window: "daily",
          usedPercent: 85,
          level: "warn",
          resetAt: now + 2 * 60 * 60 * 1000,
        },
      ];

      const lines = formatQuotaAlerts(alerts, { now });
      expect(lines[0]).toContain("resets 2h");
    });
  });

  describe("getProviderQuotaStatus", () => {
    it("returns ok for healthy provider", () => {
      const snapshot = {
        provider: "anthropic" as const,
        displayName: "Anthropic",
        windows: [{ label: "daily", usedPercent: 50 }],
      };

      const status = getProviderQuotaStatus(snapshot);
      expect(status.level).toBe("ok");
      expect(status.highestUsage).toBe(50);
    });

    it("returns worst level across windows", () => {
      const snapshot = {
        provider: "anthropic" as const,
        displayName: "Anthropic",
        windows: [
          { label: "daily", usedPercent: 50 },
          { label: "monthly", usedPercent: 96 },
        ],
      };

      const status = getProviderQuotaStatus(snapshot);
      expect(status.level).toBe("critical");
      expect(status.highestUsage).toBe(96);
    });
  });
});
