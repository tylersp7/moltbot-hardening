/**
 * Model performance tracker for error-driven model selection.
 * Tracks success/failure rates per model per query type to enable
 * intelligent fallback ordering based on observed reliability.
 */

import crypto from "node:crypto";

/** Query type categories for performance tracking */
export type QueryType = "chat" | "tool_use" | "vision" | "reasoning" | "code" | "general";

/** Token usage data for a single request */
export type TokenUsage = {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
};

/** Quality signals beyond pass/fail for response assessment */
export type ResponseQualitySignals = {
  /** Was the response truncated (stop_reason=length)? */
  truncated?: boolean;
  /** Number of tool calls in response */
  toolCallCount?: number;
  /** Number of tool calls that failed execution */
  failedToolCalls?: number;
  /** Number of retries before this successful response */
  retryCount?: number;
  /** Stop reason from API (end_turn, max_tokens, tool_use, etc.) */
  stopReason?: string;
  /** Whether response contained parsing/validation errors */
  hadParseErrors?: boolean;
};

/** Performance metrics for a single model+queryType combination */
export type ModelPerformanceMetrics = {
  /** Total number of requests */
  totalRequests: number;
  /** Number of successful completions */
  successCount: number;
  /** Number of failures (errors, timeouts, etc.) */
  failureCount: number;
  /** Running average latency in ms */
  avgLatencyMs: number;
  /** Last N latency samples for rolling average */
  latencySamples: number[];
  /** Timestamp of last request */
  lastRequestAt: number;
  /** Timestamp of last failure */
  lastFailureAt: number | null;
  /** Consecutive failure count (resets on success) */
  consecutiveFailures: number;
  /** Total input tokens across all requests */
  totalInputTokens: number;
  /** Total output tokens across all requests */
  totalOutputTokens: number;
  /** Total cache read tokens (Anthropic-style caching) */
  totalCacheReadTokens: number;
  /** Total cache write tokens (Anthropic-style caching) */
  totalCacheWriteTokens: number;
  // Quality signals (beyond pass/fail)
  /** Number of responses that were truncated */
  truncatedResponses: number;
  /** Total tool calls across all responses */
  totalToolCalls: number;
  /** Number of failed tool call executions */
  failedToolCalls: number;
  /** Total retries across all responses */
  totalRetries: number;
  /** Number of responses with parse/validation errors */
  parseErrorResponses: number;
};

/** Performance record for a model across all query types */
export type ModelPerformanceRecord = {
  modelId: string;
  byQueryType: Map<QueryType, ModelPerformanceMetrics>;
  /** Overall metrics across all query types */
  overall: ModelPerformanceMetrics;
};

/** Configuration for the performance tracker */
export type PerformanceTrackerConfig = {
  /** Max latency samples to keep per model+queryType (default: 20) */
  maxLatencySamples?: number;
  /** Decay factor for old metrics (0-1, default: 0.95) */
  decayFactor?: number;
  /** Time window for considering metrics "stale" (default: 1 hour) */
  staleWindowMs?: number;
  /** Max consecutive failures before model is deprioritized (default: 3) */
  maxConsecutiveFailures?: number;
};

const DEFAULT_CONFIG: Required<PerformanceTrackerConfig> = {
  maxLatencySamples: 20,
  decayFactor: 0.95,
  staleWindowMs: 60 * 60 * 1000, // 1 hour
  maxConsecutiveFailures: 3,
};

/** Alert event types for threshold crossing */
export type ModelAlertEvent = {
  type: "failure_state_entered" | "failure_state_recovered";
  modelId: string;
  queryType?: QueryType;
  timestamp: number;
  consecutiveFailures: number;
  threshold: number;
};

/** Callback for model alert events */
export type ModelAlertCallback = (event: ModelAlertEvent) => void;

function createEmptyMetrics(): ModelPerformanceMetrics {
  return {
    totalRequests: 0,
    successCount: 0,
    failureCount: 0,
    avgLatencyMs: 0,
    latencySamples: [],
    lastRequestAt: 0,
    lastFailureAt: null,
    consecutiveFailures: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    // Quality signals
    truncatedResponses: 0,
    totalToolCalls: 0,
    failedToolCalls: 0,
    totalRetries: 0,
    parseErrorResponses: 0,
  };
}

/**
 * In-memory model performance tracker.
 * Provides error-driven model selection by tracking success/failure rates.
 */
export class ModelPerformanceTracker {
  private readonly records = new Map<string, ModelPerformanceRecord>();
  private readonly config: Required<PerformanceTrackerConfig>;
  private readonly alertCallbacks = new Set<ModelAlertCallback>();

  constructor(config?: PerformanceTrackerConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Register a callback for model alert events.
   * Returns a function to unregister the callback.
   */
  onAlert(callback: ModelAlertCallback): () => void {
    this.alertCallbacks.add(callback);
    return () => this.alertCallbacks.delete(callback);
  }

  /**
   * Emit an alert event to all registered callbacks.
   */
  private emitAlert(event: ModelAlertEvent): void {
    for (const callback of this.alertCallbacks) {
      try {
        callback(event);
      } catch {
        // Ignore callback errors
      }
    }
  }

  /**
   * Record a successful model request.
   */
  recordSuccess(
    modelId: string,
    queryType: QueryType,
    latencyMs: number,
    usage?: TokenUsage,
    quality?: ResponseQualitySignals,
  ): void {
    const record = this.getOrCreateRecord(modelId);
    const metrics = this.getOrCreateMetrics(record, queryType);
    const now = Date.now();

    // Check if we're recovering from failure state
    const wasInFailureState =
      record.overall.consecutiveFailures >= this.config.maxConsecutiveFailures;
    const prevConsecutiveFailures = record.overall.consecutiveFailures;

    metrics.totalRequests++;
    metrics.successCount++;
    metrics.lastRequestAt = now;
    metrics.consecutiveFailures = 0;

    // Update latency with rolling average
    this.updateLatency(metrics, latencyMs);

    // Update token usage
    if (usage) {
      this.updateTokenUsage(metrics, usage);
      this.updateTokenUsage(record.overall, usage);
    }

    // Update quality signals
    if (quality) {
      this.updateQualitySignals(metrics, quality);
      this.updateQualitySignals(record.overall, quality);
    }

    // Update overall metrics
    record.overall.totalRequests++;
    record.overall.successCount++;
    record.overall.lastRequestAt = now;
    record.overall.consecutiveFailures = 0;
    this.updateLatency(record.overall, latencyMs);

    // Emit recovery alert if we were in failure state
    if (wasInFailureState) {
      this.emitAlert({
        type: "failure_state_recovered",
        modelId,
        queryType,
        timestamp: now,
        consecutiveFailures: prevConsecutiveFailures,
        threshold: this.config.maxConsecutiveFailures,
      });
    }
  }

  private updateQualitySignals(
    metrics: ModelPerformanceMetrics,
    quality: ResponseQualitySignals,
  ): void {
    if (quality.truncated) metrics.truncatedResponses++;
    if (quality.toolCallCount !== undefined) metrics.totalToolCalls += quality.toolCallCount;
    if (quality.failedToolCalls !== undefined) metrics.failedToolCalls += quality.failedToolCalls;
    if (quality.retryCount !== undefined) metrics.totalRetries += quality.retryCount;
    if (quality.hadParseErrors) metrics.parseErrorResponses++;
  }

  private updateTokenUsage(metrics: ModelPerformanceMetrics, usage: TokenUsage): void {
    if (usage.input !== undefined) metrics.totalInputTokens += usage.input;
    if (usage.output !== undefined) metrics.totalOutputTokens += usage.output;
    if (usage.cacheRead !== undefined) metrics.totalCacheReadTokens += usage.cacheRead;
    if (usage.cacheWrite !== undefined) metrics.totalCacheWriteTokens += usage.cacheWrite;
  }

  /**
   * Record a failed model request.
   */
  recordFailure(
    modelId: string,
    queryType: QueryType,
    errorType: "timeout" | "rate_limit" | "invalid_response" | "server_error" | "unknown",
  ): void {
    const record = this.getOrCreateRecord(modelId);
    const metrics = this.getOrCreateMetrics(record, queryType);
    const now = Date.now();

    // Check if we're about to enter failure state
    const wasInFailureState =
      record.overall.consecutiveFailures >= this.config.maxConsecutiveFailures;

    metrics.totalRequests++;
    metrics.failureCount++;
    metrics.lastRequestAt = now;
    metrics.lastFailureAt = now;
    metrics.consecutiveFailures++;

    // Update overall metrics
    record.overall.totalRequests++;
    record.overall.failureCount++;
    record.overall.lastRequestAt = now;
    record.overall.lastFailureAt = now;
    record.overall.consecutiveFailures++;

    // Emit failure state alert if we just crossed the threshold
    const isNowInFailureState =
      record.overall.consecutiveFailures >= this.config.maxConsecutiveFailures;
    if (!wasInFailureState && isNowInFailureState) {
      this.emitAlert({
        type: "failure_state_entered",
        modelId,
        queryType,
        timestamp: now,
        consecutiveFailures: record.overall.consecutiveFailures,
        threshold: this.config.maxConsecutiveFailures,
      });
    }

    // Note: errorType can be used for more granular tracking in the future
    void errorType;
  }

  /**
   * Get the success rate for a model+queryType combination.
   * Returns 1.0 if no data available (optimistic default).
   */
  getSuccessRate(modelId: string, queryType: QueryType): number {
    const record = this.records.get(modelId);
    if (!record) return 1.0;

    const metrics = record.byQueryType.get(queryType);
    if (!metrics || metrics.totalRequests === 0) {
      // Fall back to overall rate
      if (record.overall.totalRequests === 0) return 1.0;
      return record.overall.successCount / record.overall.totalRequests;
    }

    return metrics.successCount / metrics.totalRequests;
  }

  /**
   * Get the overall success rate for a model across all query types.
   */
  getOverallSuccessRate(modelId: string): number {
    const record = this.records.get(modelId);
    if (!record || record.overall.totalRequests === 0) return 1.0;
    return record.overall.successCount / record.overall.totalRequests;
  }

  /**
   * Check if a model is currently in a failure state (consecutive failures).
   */
  isModelInFailureState(modelId: string, queryType?: QueryType): boolean {
    const record = this.records.get(modelId);
    if (!record) return false;

    if (queryType) {
      const metrics = record.byQueryType.get(queryType);
      if (metrics && metrics.consecutiveFailures >= this.config.maxConsecutiveFailures) {
        return true;
      }
    }

    return record.overall.consecutiveFailures >= this.config.maxConsecutiveFailures;
  }

  /**
   * Get a reliability score for a model (0-1, higher is better).
   * Combines success rate, recency, and consecutive failures.
   */
  getReliabilityScore(modelId: string, queryType?: QueryType): number {
    const record = this.records.get(modelId);
    if (!record) return 1.0; // Optimistic default for unknown models

    const metrics = queryType ? record.byQueryType.get(queryType) : undefined;
    const targetMetrics = metrics ?? record.overall;

    if (targetMetrics.totalRequests === 0) return 1.0;

    const now = Date.now();
    const successRate = targetMetrics.successCount / targetMetrics.totalRequests;

    // Apply recency weighting (stale data matters less)
    const age = now - targetMetrics.lastRequestAt;
    const recencyFactor = age > this.config.staleWindowMs ? this.config.decayFactor : 1.0;

    // Penalize consecutive failures
    const failurePenalty = Math.max(
      0,
      1 - targetMetrics.consecutiveFailures / (this.config.maxConsecutiveFailures + 1),
    );

    return successRate * recencyFactor * failurePenalty;
  }

  /**
   * Rank models by reliability for a given query type.
   * Returns model IDs sorted by reliability score (highest first).
   */
  rankModelsByReliability(modelIds: string[], queryType?: QueryType): string[] {
    return [...modelIds].sort((a, b) => {
      const scoreA = this.getReliabilityScore(a, queryType);
      const scoreB = this.getReliabilityScore(b, queryType);
      return scoreB - scoreA; // Higher score first
    });
  }

  /**
   * Get the best fallback order for a list of models.
   * Deprioritizes models in failure state, ranks by reliability.
   */
  getFallbackOrder(modelIds: string[], queryType?: QueryType): string[] {
    const inFailure: string[] = [];
    const healthy: string[] = [];

    for (const modelId of modelIds) {
      if (this.isModelInFailureState(modelId, queryType)) {
        inFailure.push(modelId);
      } else {
        healthy.push(modelId);
      }
    }

    // Rank healthy models by reliability, append failed models at the end
    const rankedHealthy = this.rankModelsByReliability(healthy, queryType);
    const rankedFailed = this.rankModelsByReliability(inFailure, queryType);

    return [...rankedHealthy, ...rankedFailed];
  }

  /**
   * Get performance summary for a model.
   */
  getModelSummary(modelId: string): {
    modelId: string;
    overallSuccessRate: number;
    reliabilityScore: number;
    qualityAdjustedScore: number;
    totalRequests: number;
    consecutiveFailures: number;
    lastRequestAt: number | null;
    byQueryType: Record<QueryType, { successRate: number; requests: number }>;
    tokenUsage: {
      totalInputTokens: number;
      totalOutputTokens: number;
      totalCacheReadTokens: number;
      totalCacheWriteTokens: number;
    };
    qualitySignals: {
      truncatedResponses: number;
      totalToolCalls: number;
      failedToolCalls: number;
      totalRetries: number;
      parseErrorResponses: number;
    };
  } | null {
    const record = this.records.get(modelId);
    if (!record) return null;

    const byQueryType: Record<QueryType, { successRate: number; requests: number }> = {} as Record<
      QueryType,
      { successRate: number; requests: number }
    >;
    for (const [qt, metrics] of record.byQueryType) {
      byQueryType[qt] = {
        successRate: metrics.totalRequests > 0 ? metrics.successCount / metrics.totalRequests : 1.0,
        requests: metrics.totalRequests,
      };
    }

    return {
      modelId,
      overallSuccessRate: this.getOverallSuccessRate(modelId),
      reliabilityScore: this.getReliabilityScore(modelId),
      qualityAdjustedScore: this.getQualityAdjustedScore(modelId),
      totalRequests: record.overall.totalRequests,
      consecutiveFailures: record.overall.consecutiveFailures,
      lastRequestAt: record.overall.lastRequestAt || null,
      byQueryType,
      tokenUsage: {
        totalInputTokens: record.overall.totalInputTokens,
        totalOutputTokens: record.overall.totalOutputTokens,
        totalCacheReadTokens: record.overall.totalCacheReadTokens,
        totalCacheWriteTokens: record.overall.totalCacheWriteTokens,
      },
      qualitySignals: {
        truncatedResponses: record.overall.truncatedResponses,
        totalToolCalls: record.overall.totalToolCalls,
        failedToolCalls: record.overall.failedToolCalls,
        totalRetries: record.overall.totalRetries,
        parseErrorResponses: record.overall.parseErrorResponses,
      },
    };
  }

  /**
   * Get overall tracker statistics for health checks.
   */
  getStats(): {
    totalModels: number;
    totalRequests: number;
    overallSuccessRate: number;
    modelsInFailureState: string[];
  } {
    let totalRequests = 0;
    let totalSuccesses = 0;
    const modelsInFailureState: string[] = [];

    for (const [modelId, record] of this.records) {
      totalRequests += record.overall.totalRequests;
      totalSuccesses += record.overall.successCount;

      if (record.overall.consecutiveFailures >= this.config.maxConsecutiveFailures) {
        modelsInFailureState.push(modelId);
      }
    }

    return {
      totalModels: this.records.size,
      totalRequests,
      overallSuccessRate: totalRequests > 0 ? totalSuccesses / totalRequests : 1.0,
      modelsInFailureState,
    };
  }

  /**
   * Get aggregated token usage across all tracked models.
   */
  getAggregatedTokenUsage(): {
    totalInputTokens: number;
    totalOutputTokens: number;
    totalCacheReadTokens: number;
    totalCacheWriteTokens: number;
    byModel: Record<
      string,
      {
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens: number;
        cacheWriteTokens: number;
      }
    >;
  } {
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCacheReadTokens = 0;
    let totalCacheWriteTokens = 0;
    const byModel: Record<
      string,
      {
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens: number;
        cacheWriteTokens: number;
      }
    > = {};

    for (const [modelId, record] of this.records) {
      totalInputTokens += record.overall.totalInputTokens;
      totalOutputTokens += record.overall.totalOutputTokens;
      totalCacheReadTokens += record.overall.totalCacheReadTokens;
      totalCacheWriteTokens += record.overall.totalCacheWriteTokens;

      byModel[modelId] = {
        inputTokens: record.overall.totalInputTokens,
        outputTokens: record.overall.totalOutputTokens,
        cacheReadTokens: record.overall.totalCacheReadTokens,
        cacheWriteTokens: record.overall.totalCacheWriteTokens,
      };
    }

    return {
      totalInputTokens,
      totalOutputTokens,
      totalCacheReadTokens,
      totalCacheWriteTokens,
      byModel,
    };
  }

  /**
   * Get latency percentiles for a model.
   * Returns P50, P95, P99 latencies in ms, or null if no samples.
   */
  getLatencyPercentiles(
    modelId: string,
    queryType?: QueryType,
  ): { p50: number; p95: number; p99: number } | null {
    const record = this.records.get(modelId);
    if (!record) return null;

    const metrics = queryType ? record.byQueryType.get(queryType) : undefined;
    const samples = (metrics ?? record.overall).latencySamples;
    if (samples.length === 0) return null;

    const sorted = [...samples].sort((a, b) => a - b);
    const percentile = (p: number) => {
      const idx = Math.ceil((p / 100) * sorted.length) - 1;
      return sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
    };

    return {
      p50: percentile(50),
      p95: percentile(95),
      p99: percentile(99),
    };
  }

  /**
   * Get quality signals summary for a model.
   * Returns metrics beyond pass/fail to assess response quality.
   */
  getQualitySignals(
    modelId: string,
    queryType?: QueryType,
  ): {
    truncationRate: number;
    toolCallSuccessRate: number;
    avgRetriesPerSuccess: number;
    parseErrorRate: number;
    outputEfficiency: number;
  } | null {
    const record = this.records.get(modelId);
    if (!record) return null;

    const metrics = queryType ? record.byQueryType.get(queryType) : undefined;
    const target = metrics ?? record.overall;

    if (target.successCount === 0) return null;

    const truncationRate = target.truncatedResponses / target.successCount;
    const toolCallSuccessRate =
      target.totalToolCalls > 0
        ? (target.totalToolCalls - target.failedToolCalls) / target.totalToolCalls
        : 1.0;
    const avgRetriesPerSuccess = target.totalRetries / target.successCount;
    const parseErrorRate = target.parseErrorResponses / target.successCount;
    // Output efficiency: ratio of output tokens to input tokens (higher = more efficient)
    const outputEfficiency =
      target.totalInputTokens > 0 ? target.totalOutputTokens / target.totalInputTokens : 0;

    return {
      truncationRate,
      toolCallSuccessRate,
      avgRetriesPerSuccess,
      parseErrorRate,
      outputEfficiency,
    };
  }

  /**
   * Get a quality-adjusted reliability score.
   * Penalizes models with high truncation, failed tools, or parse errors.
   */
  getQualityAdjustedScore(modelId: string, queryType?: QueryType): number {
    const baseScore = this.getReliabilityScore(modelId, queryType);
    const quality = this.getQualitySignals(modelId, queryType);

    if (!quality) return baseScore;

    // Apply quality penalties
    let qualityMultiplier = 1.0;

    // Truncation penalty (up to 10%)
    qualityMultiplier -= quality.truncationRate * 0.1;

    // Tool failure penalty (up to 15%)
    qualityMultiplier -= (1 - quality.toolCallSuccessRate) * 0.15;

    // Parse error penalty (up to 20%)
    qualityMultiplier -= quality.parseErrorRate * 0.2;

    // Retry penalty (small, up to 5% for avg 2+ retries)
    qualityMultiplier -= Math.min(quality.avgRetriesPerSuccess / 2, 1) * 0.05;

    return baseScore * Math.max(0.5, qualityMultiplier);
  }

  /**
   * Export all performance data for persistence.
   */
  export(): Record<string, ModelPerformanceRecord> {
    const result: Record<string, ModelPerformanceRecord> = {};
    for (const [modelId, record] of this.records) {
      result[modelId] = {
        ...record,
        byQueryType: new Map(record.byQueryType),
      };
    }
    return result;
  }

  /**
   * Import persisted performance data.
   */
  import(
    data: Record<
      string,
      Omit<ModelPerformanceRecord, "byQueryType"> & {
        byQueryType: Record<QueryType, ModelPerformanceMetrics>;
      }
    >,
  ): void {
    for (const [modelId, record] of Object.entries(data)) {
      this.records.set(modelId, {
        modelId: record.modelId,
        overall: record.overall,
        byQueryType: new Map(
          Object.entries(record.byQueryType) as [QueryType, ModelPerformanceMetrics][],
        ),
      });
    }
  }

  /**
   * Clear all performance data.
   */
  clear(): void {
    this.records.clear();
  }

  /**
   * Decay old metrics to reduce their influence over time.
   * Call periodically (e.g., hourly) to let models recover from past failures.
   */
  applyDecay(): void {
    const decayFactor = this.config.decayFactor;

    for (const record of this.records.values()) {
      // Decay overall metrics
      this.decayMetrics(record.overall, decayFactor);

      // Decay per-query-type metrics
      for (const metrics of record.byQueryType.values()) {
        this.decayMetrics(metrics, decayFactor);
      }
    }
  }

  private decayMetrics(metrics: ModelPerformanceMetrics, factor: number): void {
    // Scale down counts (allows recovery from bad periods)
    metrics.totalRequests = Math.floor(metrics.totalRequests * factor);
    metrics.successCount = Math.floor(metrics.successCount * factor);
    metrics.failureCount = Math.floor(metrics.failureCount * factor);

    // Decay quality signal counts
    metrics.truncatedResponses = Math.floor(metrics.truncatedResponses * factor);
    metrics.totalToolCalls = Math.floor(metrics.totalToolCalls * factor);
    metrics.failedToolCalls = Math.floor(metrics.failedToolCalls * factor);
    metrics.totalRetries = Math.floor(metrics.totalRetries * factor);
    metrics.parseErrorResponses = Math.floor(metrics.parseErrorResponses * factor);

    // Remove stale latency samples
    const cutoff = Date.now() - this.config.staleWindowMs;
    if (metrics.lastRequestAt < cutoff) {
      metrics.latencySamples = [];
      metrics.avgLatencyMs = 0;
    }
  }

  private getOrCreateRecord(modelId: string): ModelPerformanceRecord {
    let record = this.records.get(modelId);
    if (!record) {
      record = {
        modelId,
        byQueryType: new Map(),
        overall: createEmptyMetrics(),
      };
      this.records.set(modelId, record);
    }
    return record;
  }

  private getOrCreateMetrics(
    record: ModelPerformanceRecord,
    queryType: QueryType,
  ): ModelPerformanceMetrics {
    let metrics = record.byQueryType.get(queryType);
    if (!metrics) {
      metrics = createEmptyMetrics();
      record.byQueryType.set(queryType, metrics);
    }
    return metrics;
  }

  private updateLatency(metrics: ModelPerformanceMetrics, latencyMs: number): void {
    metrics.latencySamples.push(latencyMs);
    if (metrics.latencySamples.length > this.config.maxLatencySamples) {
      metrics.latencySamples.shift();
    }
    metrics.avgLatencyMs =
      metrics.latencySamples.reduce((a, b) => a + b, 0) / metrics.latencySamples.length;
  }
}

// Singleton instance for global tracking
let globalTracker: ModelPerformanceTracker | null = null;

/**
 * Get the global model performance tracker instance.
 */
export function getModelPerformanceTracker(): ModelPerformanceTracker {
  if (!globalTracker) {
    globalTracker = new ModelPerformanceTracker();
  }
  return globalTracker;
}

/**
 * Reset the global tracker (mainly for testing).
 */
export function resetModelPerformanceTracker(): void {
  globalTracker = null;
}

/**
 * Infer query type from request characteristics.
 */
export function inferQueryType(opts: {
  hasTools?: boolean;
  hasImages?: boolean;
  hasThinking?: boolean;
  isCodeRelated?: boolean;
}): QueryType {
  if (opts.hasTools) return "tool_use";
  if (opts.hasImages) return "vision";
  if (opts.hasThinking) return "reasoning";
  if (opts.isCodeRelated) return "code";
  return "general";
}

/**
 * Generate a content hash for deduplication/fingerprinting.
 */
export function hashContent(content: string): string {
  return crypto.createHash("sha256").update(content).digest("hex").slice(0, 16);
}
