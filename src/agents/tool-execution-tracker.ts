/**
 * Tool execution success tracker for ML feedback loops.
 * Tracks success/failure rates per tool to enable intelligent tool selection
 * and identify unreliable tools that may need attention.
 */

import crypto from "node:crypto";

/** Metrics for a single tool */
export type ToolExecutionMetrics = {
  /** Total number of executions */
  totalExecutions: number;
  /** Number of successful executions */
  successCount: number;
  /** Number of failed executions */
  failureCount: number;
  /** Running average execution time in ms */
  avgDurationMs: number;
  /** Duration samples for rolling average */
  durationSamples: number[];
  /** Timestamp of last execution */
  lastExecutionAt: number;
  /** Consecutive failure count (resets on success) */
  consecutiveFailures: number;
  /** Error type distribution */
  errorTypes: Map<string, number>;
};

/** Overall tracker stats */
export type ToolExecutionStats = {
  totalTools: number;
  totalExecutions: number;
  overallSuccessRate: number;
  toolsInFailureState: string[];
  topUnreliableTools: Array<{ tool: string; failureRate: number; executions: number }>;
};

/** Configuration for the tool tracker */
export type ToolTrackerConfig = {
  /** Max duration samples to keep per tool (default: 20) */
  maxDurationSamples?: number;
  /** Max consecutive failures before tool is flagged (default: 5) */
  maxConsecutiveFailures?: number;
  /** Time window for stale data in ms (default: 24 hours) */
  staleWindowMs?: number;
  /** Max number of unique tools to track (default: 200) */
  maxTools?: number;
};

const DEFAULT_CONFIG: Required<ToolTrackerConfig> = {
  maxDurationSamples: 20,
  maxConsecutiveFailures: 5,
  staleWindowMs: 24 * 60 * 60 * 1000, // 24 hours
  maxTools: 200,
};

/** Alert event types for threshold crossing */
export type ToolAlertEvent = {
  type: "failure_state_entered" | "failure_state_recovered";
  toolName: string;
  timestamp: number;
  consecutiveFailures: number;
  threshold: number;
  commonError?: string;
};

/** Callback for tool alert events */
export type ToolAlertCallback = (event: ToolAlertEvent) => void;

function createEmptyMetrics(): ToolExecutionMetrics {
  return {
    totalExecutions: 0,
    successCount: 0,
    failureCount: 0,
    avgDurationMs: 0,
    durationSamples: [],
    lastExecutionAt: 0,
    consecutiveFailures: 0,
    errorTypes: new Map(),
  };
}

/**
 * In-memory tool execution tracker.
 * Provides feedback for tool selection by tracking reliability metrics.
 */
export class ToolExecutionTracker {
  private readonly metrics = new Map<string, ToolExecutionMetrics>();
  private readonly config: Required<ToolTrackerConfig>;
  private readonly alertCallbacks = new Set<ToolAlertCallback>();
  private readonly pendingExecutions = new Map<string, { tool: string; startedAt: number }>();

  constructor(config?: ToolTrackerConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Register a callback for tool alert events.
   * Returns a function to unregister the callback.
   */
  onAlert(callback: ToolAlertCallback): () => void {
    this.alertCallbacks.add(callback);
    return () => this.alertCallbacks.delete(callback);
  }

  /**
   * Emit an alert event to all registered callbacks.
   */
  private emitAlert(event: ToolAlertEvent): void {
    for (const callback of this.alertCallbacks) {
      try {
        callback(event);
      } catch {
        // Ignore callback errors
      }
    }
  }

  /**
   * Mark the start of a tool execution.
   * Returns a tracking ID for later completion.
   */
  startExecution(toolName: string, toolCallId: string): void {
    const normalizedTool = this.normalizeName(toolName);
    this.pendingExecutions.set(toolCallId, {
      tool: normalizedTool,
      startedAt: Date.now(),
    });
  }

  /**
   * Record a successful tool execution.
   */
  recordSuccess(toolName: string, toolCallId?: string, durationMs?: number): void {
    const normalizedTool = this.normalizeName(toolName);
    const metrics = this.getOrCreateMetrics(normalizedTool);
    const now = Date.now();

    // Check if we're recovering from failure state
    const wasInFailureState = metrics.consecutiveFailures >= this.config.maxConsecutiveFailures;
    const prevConsecutiveFailures = metrics.consecutiveFailures;

    // Try to get duration from pending execution
    let duration = durationMs;
    if (toolCallId && !duration) {
      const pending = this.pendingExecutions.get(toolCallId);
      if (pending && pending.tool === normalizedTool) {
        duration = now - pending.startedAt;
        this.pendingExecutions.delete(toolCallId);
      }
    }

    metrics.totalExecutions++;
    metrics.successCount++;
    metrics.lastExecutionAt = now;
    metrics.consecutiveFailures = 0;

    if (duration !== undefined) {
      this.updateDuration(metrics, duration);
    }

    // Emit recovery alert if we were in failure state
    if (wasInFailureState) {
      this.emitAlert({
        type: "failure_state_recovered",
        toolName: normalizedTool,
        timestamp: now,
        consecutiveFailures: prevConsecutiveFailures,
        threshold: this.config.maxConsecutiveFailures,
      });
    }
  }

  /**
   * Record a failed tool execution.
   */
  recordFailure(toolName: string, errorType: string = "unknown", toolCallId?: string): void {
    const normalizedTool = this.normalizeName(toolName);
    const metrics = this.getOrCreateMetrics(normalizedTool);
    const now = Date.now();

    // Check if we're about to enter failure state
    const wasInFailureState = metrics.consecutiveFailures >= this.config.maxConsecutiveFailures;

    // Clean up pending execution if present
    if (toolCallId) {
      this.pendingExecutions.delete(toolCallId);
    }

    metrics.totalExecutions++;
    metrics.failureCount++;
    metrics.lastExecutionAt = now;
    metrics.consecutiveFailures++;

    // Track error type distribution
    const normalizedErrorType = this.normalizeErrorType(errorType);
    metrics.errorTypes.set(
      normalizedErrorType,
      (metrics.errorTypes.get(normalizedErrorType) ?? 0) + 1,
    );

    // Emit failure state alert if we just crossed the threshold
    const isNowInFailureState = metrics.consecutiveFailures >= this.config.maxConsecutiveFailures;
    if (!wasInFailureState && isNowInFailureState) {
      this.emitAlert({
        type: "failure_state_entered",
        toolName: normalizedTool,
        timestamp: now,
        consecutiveFailures: metrics.consecutiveFailures,
        threshold: this.config.maxConsecutiveFailures,
        commonError: this.getMostCommonError(normalizedTool) ?? undefined,
      });
    }
  }

  /**
   * Get success rate for a specific tool.
   * Returns 1.0 if no data available (optimistic default).
   */
  getSuccessRate(toolName: string): number {
    const normalizedTool = this.normalizeName(toolName);
    const metrics = this.metrics.get(normalizedTool);
    if (!metrics || metrics.totalExecutions === 0) return 1.0;
    return metrics.successCount / metrics.totalExecutions;
  }

  /**
   * Check if a tool is in a failure state (consecutive failures).
   */
  isToolInFailureState(toolName: string): boolean {
    const normalizedTool = this.normalizeName(toolName);
    const metrics = this.metrics.get(normalizedTool);
    if (!metrics) return false;
    return metrics.consecutiveFailures >= this.config.maxConsecutiveFailures;
  }

  /**
   * Get the most common error type for a tool.
   */
  getMostCommonError(toolName: string): string | null {
    const normalizedTool = this.normalizeName(toolName);
    const metrics = this.metrics.get(normalizedTool);
    if (!metrics || metrics.errorTypes.size === 0) return null;

    let maxCount = 0;
    let mostCommon: string | null = null;
    for (const [errorType, count] of metrics.errorTypes) {
      if (count > maxCount) {
        maxCount = count;
        mostCommon = errorType;
      }
    }
    return mostCommon;
  }

  /**
   * Check if a tool should be avoided based on its error patterns.
   * Returns null if OK to use, or a reason string if should avoid.
   */
  shouldAvoidTool(toolName: string): { avoid: boolean; reason?: string } {
    const normalizedTool = this.normalizeName(toolName);
    const metrics = this.metrics.get(normalizedTool);
    if (!metrics) return { avoid: false };

    // Check consecutive failures first
    if (metrics.consecutiveFailures >= this.config.maxConsecutiveFailures) {
      const commonError = this.getMostCommonError(normalizedTool);
      return {
        avoid: true,
        reason: `consecutive failures (${metrics.consecutiveFailures}x)${commonError ? `: ${commonError}` : ""}`,
      };
    }

    // Check for high-rate specific error types that indicate persistent issues
    const totalErrors = metrics.failureCount;
    if (totalErrors < 3) return { avoid: false }; // Need enough data

    const errorThresholds: Record<string, { minRate: number; minCount: number }> = {
      permission_denied: { minRate: 0.8, minCount: 2 },
      not_found: { minRate: 0.9, minCount: 3 },
      validation_error: { minRate: 0.7, minCount: 3 },
    };

    for (const [errorType, threshold] of Object.entries(errorThresholds)) {
      const count = metrics.errorTypes.get(errorType) ?? 0;
      if (count < threshold.minCount) continue;
      const errorRate = count / metrics.totalExecutions;
      if (errorRate >= threshold.minRate) {
        return {
          avoid: true,
          reason: `${errorType} (${Math.round(errorRate * 100)}% of ${metrics.totalExecutions} calls)`,
        };
      }
    }

    return { avoid: false };
  }

  /**
   * Get error pattern summary for a tool.
   * Useful for diagnostics and logging.
   */
  getErrorPatternSummary(toolName: string): {
    dominant?: string;
    patterns: Array<{ type: string; count: number; rate: number }>;
  } | null {
    const normalizedTool = this.normalizeName(toolName);
    const metrics = this.metrics.get(normalizedTool);
    if (!metrics || metrics.errorTypes.size === 0) return null;

    const patterns: Array<{ type: string; count: number; rate: number }> = [];
    const total = metrics.totalExecutions || 1;

    for (const [type, count] of metrics.errorTypes) {
      patterns.push({
        type,
        count,
        rate: count / total,
      });
    }

    patterns.sort((a, b) => b.count - a.count);

    return {
      dominant: patterns[0]?.type,
      patterns,
    };
  }

  /**
   * Get detailed metrics for a specific tool.
   */
  getToolMetrics(toolName: string): ToolExecutionMetrics | null {
    const normalizedTool = this.normalizeName(toolName);
    const metrics = this.metrics.get(normalizedTool);
    if (!metrics) return null;
    // Return a copy to prevent external mutation
    return {
      ...metrics,
      durationSamples: [...metrics.durationSamples],
      errorTypes: new Map(metrics.errorTypes),
    };
  }

  /**
   * Get a reliability score for a tool (0-1, higher is better).
   */
  getReliabilityScore(toolName: string): number {
    const normalizedTool = this.normalizeName(toolName);
    const metrics = this.metrics.get(normalizedTool);
    if (!metrics || metrics.totalExecutions === 0) return 1.0;

    const successRate = metrics.successCount / metrics.totalExecutions;

    // Penalize consecutive failures
    const failurePenalty = Math.max(
      0,
      1 - metrics.consecutiveFailures / (this.config.maxConsecutiveFailures + 1),
    );

    // Apply recency factor
    const now = Date.now();
    const age = now - metrics.lastExecutionAt;
    const recencyFactor = age > this.config.staleWindowMs ? 0.9 : 1.0;

    return successRate * failurePenalty * recencyFactor;
  }

  /**
   * Rank tools by reliability.
   */
  rankToolsByReliability(toolNames: string[]): string[] {
    return [...toolNames].sort((a, b) => {
      return this.getReliabilityScore(b) - this.getReliabilityScore(a);
    });
  }

  /**
   * Get overall tracker statistics.
   */
  getStats(): ToolExecutionStats {
    let totalExecutions = 0;
    let totalSuccesses = 0;
    const toolsInFailureState: string[] = [];
    const toolReliability: Array<{ tool: string; failureRate: number; executions: number }> = [];

    for (const [tool, metrics] of this.metrics) {
      totalExecutions += metrics.totalExecutions;
      totalSuccesses += metrics.successCount;

      if (metrics.consecutiveFailures >= this.config.maxConsecutiveFailures) {
        toolsInFailureState.push(tool);
      }

      if (metrics.totalExecutions > 0) {
        toolReliability.push({
          tool,
          failureRate: metrics.failureCount / metrics.totalExecutions,
          executions: metrics.totalExecutions,
        });
      }
    }

    // Sort by failure rate descending, then by executions descending
    toolReliability.sort((a, b) => {
      if (b.failureRate !== a.failureRate) {
        return b.failureRate - a.failureRate;
      }
      return b.executions - a.executions;
    });

    return {
      totalTools: this.metrics.size,
      totalExecutions,
      overallSuccessRate: totalExecutions > 0 ? totalSuccesses / totalExecutions : 1.0,
      toolsInFailureState,
      topUnreliableTools: toolReliability.slice(0, 5),
    };
  }

  /**
   * Export all metrics for persistence.
   */
  export(): Record<
    string,
    Omit<ToolExecutionMetrics, "errorTypes"> & { errorTypes: Record<string, number> }
  > {
    const result: Record<
      string,
      Omit<ToolExecutionMetrics, "errorTypes"> & { errorTypes: Record<string, number> }
    > = {};
    for (const [tool, metrics] of this.metrics) {
      result[tool] = {
        ...metrics,
        errorTypes: Object.fromEntries(metrics.errorTypes),
      };
    }
    return result;
  }

  /**
   * Import persisted metrics.
   */
  import(
    data: Record<
      string,
      Omit<ToolExecutionMetrics, "errorTypes"> & { errorTypes: Record<string, number> }
    >,
  ): void {
    for (const [tool, metrics] of Object.entries(data)) {
      this.metrics.set(tool, {
        ...metrics,
        errorTypes: new Map(Object.entries(metrics.errorTypes)),
      });
    }
  }

  /**
   * Clear all metrics.
   */
  clear(): void {
    this.metrics.clear();
    this.pendingExecutions.clear();
  }

  /**
   * Apply decay to reduce influence of old data.
   */
  applyDecay(factor: number = 0.9): void {
    for (const metrics of this.metrics.values()) {
      metrics.totalExecutions = Math.floor(metrics.totalExecutions * factor);
      metrics.successCount = Math.floor(metrics.successCount * factor);
      metrics.failureCount = Math.floor(metrics.failureCount * factor);

      // Decay error type counts
      for (const [errorType, count] of metrics.errorTypes) {
        const newCount = Math.floor(count * factor);
        if (newCount > 0) {
          metrics.errorTypes.set(errorType, newCount);
        } else {
          metrics.errorTypes.delete(errorType);
        }
      }

      // Remove stale duration samples
      const now = Date.now();
      if (now - metrics.lastExecutionAt > this.config.staleWindowMs) {
        metrics.durationSamples = [];
        metrics.avgDurationMs = 0;
      }
    }
  }

  private normalizeName(toolName: string): string {
    return toolName.trim().toLowerCase();
  }

  private normalizeErrorType(errorType: string): string {
    // Normalize common error patterns
    const lower = errorType.toLowerCase().trim();
    if (lower.includes("timeout")) return "timeout";
    if (lower.includes("not found") || lower.includes("notfound")) return "not_found";
    if (lower.includes("permission") || lower.includes("denied")) return "permission_denied";
    if (lower.includes("validation") || lower.includes("invalid")) return "validation_error";
    if (lower.includes("network") || lower.includes("connection")) return "network_error";
    if (lower.includes("rate limit") || lower.includes("rate_limit")) return "rate_limit";
    return lower.slice(0, 50) || "unknown"; // Truncate long error types
  }

  private getOrCreateMetrics(toolName: string): ToolExecutionMetrics {
    let metrics = this.metrics.get(toolName);
    if (!metrics) {
      // Enforce max tools limit by evicting least recently used entries
      if (this.metrics.size >= this.config.maxTools) {
        this.evictOldestTools(Math.max(1, Math.floor(this.config.maxTools * 0.1)));
      }
      metrics = createEmptyMetrics();
      this.metrics.set(toolName, metrics);
    }
    return metrics;
  }

  /** Evict the N tools with the oldest lastExecutionAt timestamps */
  private evictOldestTools(count: number): void {
    const entries = [...this.metrics.entries()].sort(
      (a, b) => a[1].lastExecutionAt - b[1].lastExecutionAt,
    );
    for (let i = 0; i < count && i < entries.length; i++) {
      this.metrics.delete(entries[i][0]);
    }
  }

  private updateDuration(metrics: ToolExecutionMetrics, durationMs: number): void {
    metrics.durationSamples.push(durationMs);
    if (metrics.durationSamples.length > this.config.maxDurationSamples) {
      metrics.durationSamples.shift();
    }
    metrics.avgDurationMs =
      metrics.durationSamples.reduce((a, b) => a + b, 0) / metrics.durationSamples.length;
  }
}

// Singleton instance for global tracking
let globalTracker: ToolExecutionTracker | null = null;

/**
 * Get the global tool execution tracker instance.
 */
export function getToolExecutionTracker(): ToolExecutionTracker {
  if (!globalTracker) {
    globalTracker = new ToolExecutionTracker();
  }
  return globalTracker;
}

/**
 * Reset the global tracker (mainly for testing).
 */
export function resetToolExecutionTracker(): void {
  globalTracker = null;
}

/**
 * Classify tool error from error message.
 */
export function classifyToolError(errorMessage: string): string {
  const lower = errorMessage.toLowerCase();
  if (lower.includes("timeout") || lower.includes("timed out")) return "timeout";
  if (lower.includes("not found") || lower.includes("no such file")) return "not_found";
  if (lower.includes("permission denied") || lower.includes("access denied"))
    return "permission_denied";
  if (lower.includes("invalid") || lower.includes("validation")) return "validation_error";
  if (lower.includes("network") || lower.includes("econnrefused")) return "network_error";
  if (lower.includes("rate limit") || lower.includes("too many requests")) return "rate_limit";
  return "unknown";
}

/**
 * Generate a unique hash for tool call deduplication.
 */
export function hashToolCall(toolName: string, args: unknown): string {
  const content = JSON.stringify({ tool: toolName, args });
  return crypto.createHash("sha256").update(content).digest("hex").slice(0, 16);
}
