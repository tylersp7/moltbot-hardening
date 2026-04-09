/**
 * Model performance tracker for error-driven model selection.
 * Tracks success/failure rates per model per query type to enable
 * intelligent fallback ordering based on observed reliability.
 */

import crypto from "node:crypto";

/** Query type categories for performance tracking */
export type QueryType = "chat" | "tool_use" | "vision" | "reasoning" | "code" | "general";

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
  };
}

/**
 * In-memory model performance tracker.
 * Provides error-driven model selection by tracking success/failure rates.
 */
export class ModelPerformanceTracker {
  private readonly records = new Map<string, ModelPerformanceRecord>();
  private readonly config: Required<PerformanceTrackerConfig>;

  constructor(config?: PerformanceTrackerConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Record a successful model request.
   */
  recordSuccess(modelId: string, queryType: QueryType, latencyMs: number): void {
    const record = this.getOrCreateRecord(modelId);
    const metrics = this.getOrCreateMetrics(record, queryType);
    const now = Date.now();

    metrics.totalRequests++;
    metrics.successCount++;
    metrics.lastRequestAt = now;
    metrics.consecutiveFailures = 0;

    // Update latency with rolling average
    this.updateLatency(metrics, latencyMs);

    // Update overall metrics
    record.overall.totalRequests++;
    record.overall.successCount++;
    record.overall.lastRequestAt = now;
    record.overall.consecutiveFailures = 0;
    this.updateLatency(record.overall, latencyMs);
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

    // Note: errorType can be used for more granular tracking in the future
    void errorType;
  }

  /**
   * Get the success rate for a model+queryType combination.
   * Returns 1.0 if no data available (optimistic default).
   */
  getSuccessRate(modelId: string, queryType: QueryType): number {
    const record = this.records.get(modelId);
    if (!record) {
      return 1.0;
    }

    const metrics = record.byQueryType.get(queryType);
    if (!metrics || metrics.totalRequests === 0) {
      // Fall back to overall rate
      if (record.overall.totalRequests === 0) {
        return 1.0;
      }
      return record.overall.successCount / record.overall.totalRequests;
    }

    return metrics.successCount / metrics.totalRequests;
  }

  /**
   * Get the overall success rate for a model across all query types.
   */
  getOverallSuccessRate(modelId: string): number {
    const record = this.records.get(modelId);
    if (!record || record.overall.totalRequests === 0) {
      return 1.0;
    }
    return record.overall.successCount / record.overall.totalRequests;
  }

  /**
   * Check if a model is currently in a failure state (consecutive failures).
   */
  isModelInFailureState(modelId: string, queryType?: QueryType): boolean {
    const record = this.records.get(modelId);
    if (!record) {
      return false;
    }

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
    if (!record) {
      return 1.0;
    } // Optimistic default for unknown models

    const metrics = queryType ? record.byQueryType.get(queryType) : undefined;
    const targetMetrics = metrics ?? record.overall;

    if (targetMetrics.totalRequests === 0) {
      return 1.0;
    }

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
    return [...modelIds].toSorted((a, b) => {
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
    totalRequests: number;
    consecutiveFailures: number;
    lastRequestAt: number | null;
    byQueryType: Record<QueryType, { successRate: number; requests: number }>;
  } | null {
    const record = this.records.get(modelId);
    if (!record) {
      return null;
    }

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
      totalRequests: record.overall.totalRequests,
      consecutiveFailures: record.overall.consecutiveFailures,
      lastRequestAt: record.overall.lastRequestAt || null,
      byQueryType,
    };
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
  if (opts.hasTools) {
    return "tool_use";
  }
  if (opts.hasImages) {
    return "vision";
  }
  if (opts.hasThinking) {
    return "reasoning";
  }
  if (opts.isCodeRelated) {
    return "code";
  }
  return "general";
}

/**
 * Generate a content hash for deduplication/fingerprinting.
 */
export function hashContent(content: string): string {
  return crypto.createHash("sha256").update(content).digest("hex").slice(0, 16);
}
