/**
 * Provider quota monitoring with alerts.
 * Periodically checks provider usage and emits diagnostic events when thresholds are exceeded.
 */

import { createSubsystemLogger } from "../logging/subsystem.js";
import { emitDiagnosticEvent } from "./diagnostic-events.js";
import { loadProviderUsageSummary } from "./provider-usage.load.js";
import type { ProviderUsageSnapshot, UsageSummary } from "./provider-usage.types.js";

const log = createSubsystemLogger("quota-monitor");

// Default configuration
const DEFAULT_CHECK_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_WARN_THRESHOLD = 80; // 80% usage
const DEFAULT_CRITICAL_THRESHOLD = 95; // 95% usage

export type QuotaLevel = "ok" | "warn" | "critical";

export type QuotaAlert = {
  provider: string;
  displayName: string;
  window: string;
  usedPercent: number;
  level: QuotaLevel;
  resetAt?: number;
};

export type QuotaCheckResult = {
  checkedAt: number;
  providers: number;
  alerts: QuotaAlert[];
  errors: string[];
};

export type QuotaMonitorConfig = {
  enabled?: boolean;
  intervalMs?: number;
  warnThreshold?: number;
  criticalThreshold?: number;
  timeoutMs?: number;
};

/**
 * Determine quota level based on usage percentage.
 */
export function resolveQuotaLevel(
  usedPercent: number,
  warnThreshold = DEFAULT_WARN_THRESHOLD,
  criticalThreshold = DEFAULT_CRITICAL_THRESHOLD,
): QuotaLevel {
  if (usedPercent >= criticalThreshold) {
    return "critical";
  }
  if (usedPercent >= warnThreshold) {
    return "warn";
  }
  return "ok";
}

/**
 * Format remaining time until reset.
 */
export function formatResetTime(resetAt?: number, now?: number): string | null {
  if (!resetAt) {
    return null;
  }
  const base = now ?? Date.now();
  const diffMs = resetAt - base;
  if (diffMs <= 0) {
    return "now";
  }

  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 60) {
    return `${diffMins}m`;
  }

  const hours = Math.floor(diffMins / 60);
  const mins = diffMins % 60;
  if (hours < 24) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }

  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

/**
 * Check provider quotas and return alerts.
 */
export function checkProviderQuotas(
  summary: UsageSummary,
  opts?: {
    warnThreshold?: number;
    criticalThreshold?: number;
  },
): QuotaCheckResult {
  const warnThreshold = opts?.warnThreshold ?? DEFAULT_WARN_THRESHOLD;
  const criticalThreshold = opts?.criticalThreshold ?? DEFAULT_CRITICAL_THRESHOLD;
  const alerts: QuotaAlert[] = [];
  const errors: string[] = [];

  for (const provider of summary.providers) {
    if (provider.error) {
      errors.push(`${provider.displayName}: ${provider.error}`);
      continue;
    }

    for (const window of provider.windows) {
      const level = resolveQuotaLevel(window.usedPercent, warnThreshold, criticalThreshold);
      if (level !== "ok") {
        alerts.push({
          provider: provider.provider,
          displayName: provider.displayName,
          window: window.label,
          usedPercent: window.usedPercent,
          level,
          resetAt: window.resetAt,
        });
      }
    }
  }

  // Sort by severity (critical first) then by usage percent
  alerts.sort((a, b) => {
    if (a.level !== b.level) {
      return a.level === "critical" ? -1 : 1;
    }
    return b.usedPercent - a.usedPercent;
  });

  return {
    checkedAt: summary.updatedAt,
    providers: summary.providers.length,
    alerts,
    errors,
  };
}

/**
 * Emit diagnostic events for quota alerts.
 */
function emitQuotaAlerts(alerts: QuotaAlert[]): void {
  for (const alert of alerts) {
    emitDiagnosticEvent({
      type: "quota.alert",
      provider: alert.provider,
      displayName: alert.displayName,
      window: alert.window,
      usedPercent: alert.usedPercent,
      level: alert.level,
      resetAt: alert.resetAt,
    } as DiagnosticQuotaAlert);
  }
}

// Type extension for diagnostic events
type DiagnosticQuotaAlert = {
  type: "quota.alert";
  provider: string;
  displayName: string;
  window: string;
  usedPercent: number;
  level: QuotaLevel;
  resetAt?: number;
};

export type QuotaMonitor = {
  stop: () => void;
  checkNow: () => Promise<QuotaCheckResult>;
  getLastResult: () => QuotaCheckResult | null;
};

let monitorInstance: QuotaMonitor | null = null;
let lastResult: QuotaCheckResult | null = null;

/**
 * Start the quota monitor.
 * Runs periodic checks and emits alerts when thresholds are exceeded.
 */
export function startQuotaMonitor(opts?: QuotaMonitorConfig): QuotaMonitor {
  if (monitorInstance) {
    return monitorInstance;
  }

  const enabled = opts?.enabled !== false;
  if (!enabled) {
    const noopMonitor: QuotaMonitor = {
      stop: () => {},
      checkNow: async () => ({
        checkedAt: Date.now(),
        providers: 0,
        alerts: [],
        errors: ["Monitor disabled"],
      }),
      getLastResult: () => null,
    };
    return noopMonitor;
  }

  const intervalMs = opts?.intervalMs ?? DEFAULT_CHECK_INTERVAL_MS;
  const warnThreshold = opts?.warnThreshold ?? DEFAULT_WARN_THRESHOLD;
  const criticalThreshold = opts?.criticalThreshold ?? DEFAULT_CRITICAL_THRESHOLD;
  const timeoutMs = opts?.timeoutMs ?? 30000;

  let timer: NodeJS.Timeout | null = null;
  let stopped = false;

  const checkNow = async (): Promise<QuotaCheckResult> => {
    try {
      const summary = await loadProviderUsageSummary({ timeoutMs });
      const result = checkProviderQuotas(summary, { warnThreshold, criticalThreshold });
      lastResult = result;

      if (result.alerts.length > 0) {
        emitQuotaAlerts(result.alerts);
        const criticalCount = result.alerts.filter((a) => a.level === "critical").length;
        const warnCount = result.alerts.filter((a) => a.level === "warn").length;
        log.warn(
          `Quota alerts: ${criticalCount} critical, ${warnCount} warnings across ${result.providers} providers`,
        );
      } else {
        log.debug(`Quota check complete: ${result.providers} providers, all within limits`);
      }

      return result;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      log.error(`Quota check failed: ${error}`);
      return {
        checkedAt: Date.now(),
        providers: 0,
        alerts: [],
        errors: [error],
      };
    }
  };

  const scheduleNext = () => {
    if (stopped) {
      return;
    }
    timer = setTimeout(async () => {
      await checkNow();
      scheduleNext();
    }, intervalMs);
    timer.unref?.();
  };

  const stop = () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    monitorInstance = null;
  };

  // Initial check after a short delay to let the gateway fully start
  setTimeout(() => {
    if (!stopped) {
      void checkNow().then(() => scheduleNext());
    }
  }, 5000);

  log.info(`Quota monitor started: check every ${Math.round(intervalMs / 60000)}m`);

  monitorInstance = {
    stop,
    checkNow,
    getLastResult: () => lastResult,
  };

  return monitorInstance;
}

/**
 * Stop the quota monitor.
 */
export function stopQuotaMonitor(): void {
  if (monitorInstance) {
    monitorInstance.stop();
    monitorInstance = null;
  }
}

/**
 * Get the last quota check result.
 */
export function getLastQuotaCheckResult(): QuotaCheckResult | null {
  return lastResult;
}

/**
 * Reset quota monitor state (for testing).
 */
export function resetQuotaMonitorForTest(): void {
  stopQuotaMonitor();
  lastResult = null;
}

/**
 * Format quota alerts for display.
 */
export function formatQuotaAlerts(
  alerts: QuotaAlert[],
  opts?: { now?: number; includeReset?: boolean },
): string[] {
  if (alerts.length === 0) {
    return [];
  }

  const lines: string[] = [];
  for (const alert of alerts) {
    const remaining = (100 - alert.usedPercent).toFixed(0);
    const level = alert.level === "critical" ? "🔴" : "🟡";
    const reset = opts?.includeReset !== false ? formatResetTime(alert.resetAt, opts?.now) : null;
    const resetSuffix = reset ? ` (resets ${reset})` : "";
    lines.push(`${level} ${alert.displayName} ${alert.window}: ${remaining}% left${resetSuffix}`);
  }
  return lines;
}

/**
 * Get quota status summary for an individual provider.
 */
export function getProviderQuotaStatus(
  snapshot: ProviderUsageSnapshot,
  opts?: { warnThreshold?: number; criticalThreshold?: number },
): { level: QuotaLevel; highestUsage: number } {
  const warnThreshold = opts?.warnThreshold ?? DEFAULT_WARN_THRESHOLD;
  const criticalThreshold = opts?.criticalThreshold ?? DEFAULT_CRITICAL_THRESHOLD;

  let highestUsage = 0;
  let worstLevel: QuotaLevel = "ok";

  for (const window of snapshot.windows) {
    if (window.usedPercent > highestUsage) {
      highestUsage = window.usedPercent;
    }
    const level = resolveQuotaLevel(window.usedPercent, warnThreshold, criticalThreshold);
    if (level === "critical" || (level === "warn" && worstLevel === "ok")) {
      worstLevel = level;
    }
  }

  return { level: worstLevel, highestUsage };
}
