/**
 * Compaction quality tracker for measuring summarization effectiveness.
 * Tracks compression ratio, information preservation, and context quality
 * to enable feedback-driven compaction improvements.
 */

import crypto from "node:crypto";

/** Metrics for a single compaction event */
export type CompactionEvent = {
  /** Unique identifier for this compaction */
  id: string;
  /** Session ID where compaction occurred */
  sessionId: string;
  /** Timestamp of compaction */
  timestamp: number;
  /** Token count before compaction */
  tokensBefore: number;
  /** Token count after compaction */
  tokensAfter: number;
  /** Number of messages compacted */
  messagesCompacted: number;
  /** Number of tool calls in compacted range */
  toolCallsCompacted: number;
  /** Provider used for compaction */
  provider: string;
  /** Model used for compaction */
  model: string;
  /** Whether compaction was successful */
  success: boolean;
  /** Error message if compaction failed */
  errorMessage?: string;
  /** Duration of compaction in ms */
  durationMs?: number;
};

/** Aggregated compaction statistics */
export type CompactionStats = {
  /** Total number of compaction events */
  totalCompactions: number;
  /** Number of successful compactions */
  successfulCompactions: number;
  /** Average compression ratio (tokensAfter / tokensBefore) */
  avgCompressionRatio: number;
  /** Minimum compression ratio achieved */
  minCompressionRatio: number;
  /** Maximum compression ratio achieved */
  maxCompressionRatio: number;
  /** Average tokens saved per compaction */
  avgTokensSaved: number;
  /** Total tokens saved across all compactions */
  totalTokensSaved: number;
  /** Average messages compacted per event */
  avgMessagesCompacted: number;
  /** Average duration in ms */
  avgDurationMs: number;
  /** Success rate (0-1) */
  successRate: number;
  /** Stats by provider */
  byProvider: Record<
    string,
    {
      count: number;
      avgCompressionRatio: number;
      successRate: number;
    }
  >;
};

/** Quality score breakdown */
export type CompactionQualityScore = {
  /** Overall quality score (0-100) */
  overall: number;
  /** Compression efficiency score (0-100) */
  compression: number;
  /** Success reliability score (0-100) */
  reliability: number;
  /** Performance score based on duration (0-100) */
  performance: number;
  /** Interpretation of the score */
  interpretation: "excellent" | "good" | "moderate" | "poor";
};

/** Configuration for the compaction quality tracker */
export type CompactionTrackerConfig = {
  /** Max events to keep in memory (default: 100) */
  maxEvents?: number;
  /** Target compression ratio (default: 0.3 = 70% reduction) */
  targetCompressionRatio?: number;
  /** Target compaction duration in ms (default: 5000) */
  targetDurationMs?: number;
};

const DEFAULT_CONFIG: Required<CompactionTrackerConfig> = {
  maxEvents: 100,
  targetCompressionRatio: 0.3,
  targetDurationMs: 5000,
};

/**
 * Compaction quality tracker for ML feedback loops.
 */
export class CompactionQualityTracker {
  private readonly events: CompactionEvent[] = [];
  private readonly config: Required<CompactionTrackerConfig>;

  constructor(config?: CompactionTrackerConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Record a compaction event.
   */
  recordCompaction(event: Omit<CompactionEvent, "id" | "timestamp">): string {
    const id = this.generateId();
    const fullEvent: CompactionEvent = {
      ...event,
      id,
      timestamp: Date.now(),
    };

    this.events.push(fullEvent);

    // Trim old events if we exceed max
    while (this.events.length > this.config.maxEvents) {
      this.events.shift();
    }

    return id;
  }

  /**
   * Get compression ratio for an event.
   * Returns the ratio of tokens after to tokens before (lower is better compression).
  */
  getCompressionRatio(event: CompactionEvent): number {
    if (event.tokensBefore === 0) {
      return 1.0;
    }
    return event.tokensAfter / event.tokensBefore;
  }

  /**
   * Get tokens saved for an event.
   */
  getTokensSaved(event: CompactionEvent): number {
    return event.tokensBefore - event.tokensAfter;
  }

  /**
   * Get aggregated statistics.
   */
  getStats(): CompactionStats {
    if (this.events.length === 0) {
      return {
        totalCompactions: 0,
        successfulCompactions: 0,
        avgCompressionRatio: 1.0,
        minCompressionRatio: 1.0,
        maxCompressionRatio: 1.0,
        avgTokensSaved: 0,
        totalTokensSaved: 0,
        avgMessagesCompacted: 0,
        avgDurationMs: 0,
        successRate: 1.0,
        byProvider: {},
      };
    }

    const successfulEvents = this.events.filter((e) => e.success);
    const compressionRatios = successfulEvents.map((e) => this.getCompressionRatio(e));

    let totalTokensSaved = 0;
    let totalMessagesCompacted = 0;
    let totalDuration = 0;
    let durationCount = 0;

    for (const event of successfulEvents) {
      totalTokensSaved += this.getTokensSaved(event);
      totalMessagesCompacted += event.messagesCompacted;
      if (event.durationMs !== undefined) {
        totalDuration += event.durationMs;
        durationCount++;
      }
    }

    // Calculate per-provider stats
    const byProvider: CompactionStats["byProvider"] = {};
    const providerEvents = new Map<string, CompactionEvent[]>();

    for (const event of this.events) {
      const list = providerEvents.get(event.provider) ?? [];
      list.push(event);
      providerEvents.set(event.provider, list);
    }

    for (const [provider, events] of providerEvents) {
      const providerSuccessful = events.filter((e) => e.success);
      const providerRatios = providerSuccessful.map((e) => this.getCompressionRatio(e));

      byProvider[provider] = {
        count: events.length,
        avgCompressionRatio:
          providerRatios.length > 0
            ? providerRatios.reduce((a, b) => a + b, 0) / providerRatios.length
            : 1.0,
        successRate: events.length > 0 ? providerSuccessful.length / events.length : 1.0,
      };
    }

    return {
      totalCompactions: this.events.length,
      successfulCompactions: successfulEvents.length,
      avgCompressionRatio:
        compressionRatios.length > 0
          ? compressionRatios.reduce((a, b) => a + b, 0) / compressionRatios.length
          : 1.0,
      minCompressionRatio: compressionRatios.length > 0 ? Math.min(...compressionRatios) : 1.0,
      maxCompressionRatio: compressionRatios.length > 0 ? Math.max(...compressionRatios) : 1.0,
      avgTokensSaved: successfulEvents.length > 0 ? totalTokensSaved / successfulEvents.length : 0,
      totalTokensSaved,
      avgMessagesCompacted:
        successfulEvents.length > 0 ? totalMessagesCompacted / successfulEvents.length : 0,
      avgDurationMs: durationCount > 0 ? totalDuration / durationCount : 0,
      successRate: this.events.length > 0 ? successfulEvents.length / this.events.length : 1.0,
      byProvider,
    };
  }

  /**
   * Get a quality score for compaction performance.
   */
  getQualityScore(): CompactionQualityScore {
    const stats = this.getStats();

    if (stats.totalCompactions === 0) {
      return {
        overall: 100,
        compression: 100,
        reliability: 100,
        performance: 100,
        interpretation: "excellent",
      };
    }

    // Compression score: how well we achieve target compression
    // Target is 0.3 (70% reduction). Perfect = 100, worse ratio = lower score
    const compressionScore = Math.max(
      0,
      Math.min(
        100,
        (1 - stats.avgCompressionRatio / this.config.targetCompressionRatio) * 100 + 50,
      ),
    );

    // Reliability score: based on success rate
    const reliabilityScore = stats.successRate * 100;

    // Performance score: based on duration vs target
    let performanceScore = 100;
    if (stats.avgDurationMs > 0) {
      if (stats.avgDurationMs <= this.config.targetDurationMs) {
        performanceScore = 100;
      } else {
        // Degrade score as duration increases beyond target
        const overTime = stats.avgDurationMs / this.config.targetDurationMs;
        performanceScore = Math.max(0, 100 - (overTime - 1) * 50);
      }
    }

    // Overall score: weighted average
    const overall = compressionScore * 0.4 + reliabilityScore * 0.4 + performanceScore * 0.2;

    let interpretation: CompactionQualityScore["interpretation"];
    if (overall >= 85) {
      interpretation = "excellent";
    } else if (overall >= 70) {
      interpretation = "good";
    } else if (overall >= 50) {
      interpretation = "moderate";
    } else {
      interpretation = "poor";
    }

    return {
      overall: Math.round(overall),
      compression: Math.round(compressionScore),
      reliability: Math.round(reliabilityScore),
      performance: Math.round(performanceScore),
      interpretation,
    };
  }

  /**
   * Get recent compaction events.
   */
  getRecentEvents(count: number = 10): CompactionEvent[] {
    return this.events.slice(-count);
  }

  /**
   * Get events for a specific session.
   */
  getSessionEvents(sessionId: string): CompactionEvent[] {
    return this.events.filter((e) => e.sessionId === sessionId);
  }

  /**
   * Export all events for persistence.
   */
  export(): CompactionEvent[] {
    return [...this.events];
  }

  /**
   * Import persisted events.
   */
  import(events: CompactionEvent[]): void {
    this.events.push(...events);
    // Trim to max
    while (this.events.length > this.config.maxEvents) {
      this.events.shift();
    }
  }

  /**
   * Clear all events.
   */
  clear(): void {
    this.events.length = 0;
  }

  /**
   * Get summary for display.
   */
  getSummary(): string[] {
    const stats = this.getStats();
    const score = this.getQualityScore();
    const lines: string[] = [];

    lines.push("Compaction Quality Summary:");
    lines.push(
      `  Total: ${stats.totalCompactions} compactions (${stats.successfulCompactions} successful)`,
    );
    lines.push(
      `  Compression: ${((1 - stats.avgCompressionRatio) * 100).toFixed(1)}% average reduction`,
    );
    lines.push(
      `  Tokens saved: ${stats.totalTokensSaved} total, ${stats.avgTokensSaved.toFixed(0)} avg`,
    );
    lines.push(`  Duration: ${stats.avgDurationMs.toFixed(0)}ms average`);
    lines.push("");
    lines.push(`  Quality Score: ${score.overall}/100 (${score.interpretation})`);
    lines.push(`    - Compression: ${score.compression}/100`);
    lines.push(`    - Reliability: ${score.reliability}/100`);
    lines.push(`    - Performance: ${score.performance}/100`);

    if (Object.keys(stats.byProvider).length > 1) {
      lines.push("");
      lines.push("  By Provider:");
      for (const [provider, providerStats] of Object.entries(stats.byProvider)) {
        lines.push(
          `    ${provider}: ${providerStats.count} compactions, ` +
            `${((1 - providerStats.avgCompressionRatio) * 100).toFixed(1)}% reduction, ` +
            `${(providerStats.successRate * 100).toFixed(0)}% success`,
        );
      }
    }

    return lines;
  }

  private generateId(): string {
    return crypto.randomBytes(8).toString("hex");
  }
}

// Singleton instance for global tracking
let globalTracker: CompactionQualityTracker | null = null;

/**
 * Get the global compaction quality tracker instance.
 */
export function getCompactionQualityTracker(): CompactionQualityTracker {
  if (!globalTracker) {
    globalTracker = new CompactionQualityTracker();
  }
  return globalTracker;
}

/**
 * Reset the global tracker (mainly for testing).
 */
export function resetCompactionQualityTracker(): void {
  globalTracker = null;
}

/**
 * Helper to create a compaction event from compact result.
 */
export function createCompactionEventFromResult(params: {
  sessionId: string;
  provider: string;
  model: string;
  success: boolean;
  tokensBefore: number;
  tokensAfter?: number;
  messagesCompacted?: number;
  toolCallsCompacted?: number;
  durationMs?: number;
  errorMessage?: string;
}): Omit<CompactionEvent, "id" | "timestamp"> {
  return {
    sessionId: params.sessionId,
    tokensBefore: params.tokensBefore,
    tokensAfter: params.tokensAfter ?? params.tokensBefore,
    messagesCompacted: params.messagesCompacted ?? 0,
    toolCallsCompacted: params.toolCallsCompacted ?? 0,
    provider: params.provider,
    model: params.model,
    success: params.success,
    durationMs: params.durationMs,
    errorMessage: params.errorMessage,
  };
}
