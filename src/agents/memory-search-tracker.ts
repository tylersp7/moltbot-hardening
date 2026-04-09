/**
 * Memory search relevance tracker for ML feedback loops.
 * Tracks search quality metrics to enable feedback-driven improvements
 * in memory retrieval and semantic search.
 */

import crypto from "node:crypto";

/** Relevance feedback signal */
export type RelevanceFeedback = "used" | "ignored" | "explicit_helpful" | "explicit_unhelpful";

/** A single search event */
export type MemorySearchEvent = {
  /** Unique identifier */
  id: string;
  /** Timestamp of the search */
  timestamp: number;
  /** Session where search occurred */
  sessionId: string;
  /** The search query */
  query: string;
  /** Query hash for deduplication */
  queryHash: string;
  /** Number of results returned */
  resultCount: number;
  /** Top result scores (similarity/relevance) */
  topScores: number[];
  /** Search duration in ms */
  durationMs: number;
  /** Whether any results were used */
  resultsUsed: boolean;
  /** Feedback signals received */
  feedback: RelevanceFeedback[];
  /** Memory store/index used */
  memoryStore?: string;
  /** Search type (semantic, keyword, hybrid) */
  searchType?: "semantic" | "keyword" | "hybrid";
};

/** Aggregated search statistics */
export type MemorySearchStats = {
  /** Total number of searches */
  totalSearches: number;
  /** Searches that returned results */
  searchesWithResults: number;
  /** Searches where results were used */
  searchesWithUsedResults: number;
  /** Average result count */
  avgResultCount: number;
  /** Average top score */
  avgTopScore: number;
  /** Average search duration in ms */
  avgDurationMs: number;
  /** Usage rate (used/total) */
  usageRate: number;
  /** Helpful rate (explicit helpful / total feedback) */
  helpfulRate: number;
  /** Zero result rate */
  zeroResultRate: number;
  /** Stats by memory store */
  byStore: Record<
    string,
    {
      searches: number;
      usageRate: number;
      avgScore: number;
    }
  >;
};

/** Quality score for memory search */
export type MemorySearchQualityScore = {
  /** Overall quality (0-100) */
  overall: number;
  /** Relevance score (0-100) */
  relevance: number;
  /** Coverage score (0-100) */
  coverage: number;
  /** Performance score (0-100) */
  performance: number;
  /** Interpretation */
  interpretation: "excellent" | "good" | "moderate" | "poor";
};

/** Configuration for the tracker */
export type MemorySearchTrackerConfig = {
  /** Max events to keep (default: 200) */
  maxEvents?: number;
  /** Target usage rate (default: 0.5) */
  targetUsageRate?: number;
  /** Target search duration in ms (default: 500) */
  targetDurationMs?: number;
  /** Minimum score to consider relevant (default: 0.7) */
  minRelevanceScore?: number;
};

const DEFAULT_CONFIG: Required<MemorySearchTrackerConfig> = {
  maxEvents: 200,
  targetUsageRate: 0.5,
  targetDurationMs: 500,
  minRelevanceScore: 0.7,
};

/**
 * Memory search relevance tracker.
 */
export class MemorySearchTracker {
  private readonly events: MemorySearchEvent[] = [];
  private readonly config: Required<MemorySearchTrackerConfig>;
  private readonly feedbackBySearchId = new Map<string, RelevanceFeedback[]>();

  constructor(config?: MemorySearchTrackerConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Record a memory search event.
   */
  recordSearch(params: {
    sessionId: string;
    query: string;
    resultCount: number;
    topScores?: number[];
    durationMs: number;
    memoryStore?: string;
    searchType?: "semantic" | "keyword" | "hybrid";
  }): string {
    const id = this.generateId();
    const queryHash = this.hashQuery(params.query);

    const event: MemorySearchEvent = {
      id,
      timestamp: Date.now(),
      sessionId: params.sessionId,
      query: params.query,
      queryHash,
      resultCount: params.resultCount,
      topScores: params.topScores ?? [],
      durationMs: params.durationMs,
      resultsUsed: false,
      feedback: [],
      memoryStore: params.memoryStore,
      searchType: params.searchType,
    };

    this.events.push(event);

    // Trim old events
    while (this.events.length > this.config.maxEvents) {
      const removed = this.events.shift();
      if (removed) {
        this.feedbackBySearchId.delete(removed.id);
      }
    }

    return id;
  }

  /**
   * Mark search results as used.
   */
  markResultsUsed(searchId: string): void {
    const event = this.events.find((e) => e.id === searchId);
    if (event) {
      event.resultsUsed = true;
      this.addFeedback(searchId, "used");
    }
  }

  /**
   * Mark search results as ignored (not used despite being available).
   */
  markResultsIgnored(searchId: string): void {
    const event = this.events.find((e) => e.id === searchId);
    if (event && !event.resultsUsed) {
      this.addFeedback(searchId, "ignored");
    }
  }

  /**
   * Record explicit user feedback.
   */
  recordExplicitFeedback(searchId: string, helpful: boolean): void {
    this.addFeedback(searchId, helpful ? "explicit_helpful" : "explicit_unhelpful");
  }

  /**
   * Get aggregated statistics.
   */
  getStats(): MemorySearchStats {
    if (this.events.length === 0) {
      return {
        totalSearches: 0,
        searchesWithResults: 0,
        searchesWithUsedResults: 0,
        avgResultCount: 0,
        avgTopScore: 0,
        avgDurationMs: 0,
        usageRate: 0,
        helpfulRate: 1.0,
        zeroResultRate: 0,
        byStore: {},
      };
    }

    let totalResultCount = 0;
    let totalTopScore = 0;
    let topScoreCount = 0;
    let totalDuration = 0;
    let searchesWithResults = 0;
    let searchesWithUsedResults = 0;
    let helpfulCount = 0;
    let totalExplicitFeedback = 0;

    const storeStats = new Map<string, { searches: number; used: number; scores: number[] }>();

    for (const event of this.events) {
      totalResultCount += event.resultCount;
      totalDuration += event.durationMs;

      if (event.resultCount > 0) {
        searchesWithResults++;
      }

      if (event.resultsUsed) {
        searchesWithUsedResults++;
      }

      if (event.topScores.length > 0) {
        const topScore = event.topScores[0];
        totalTopScore += topScore;
        topScoreCount++;
      }

      // Count explicit feedback
      for (const fb of event.feedback) {
        if (fb === "explicit_helpful") {
          helpfulCount++;
          totalExplicitFeedback++;
        } else if (fb === "explicit_unhelpful") {
          totalExplicitFeedback++;
        }
      }

      // Group by store
      const store = event.memoryStore ?? "default";
      const existing = storeStats.get(store) ?? { searches: 0, used: 0, scores: [] };
      existing.searches++;
      if (event.resultsUsed) {
        existing.used++;
      }
      if (event.topScores.length > 0) {
        existing.scores.push(event.topScores[0]);
      }
      storeStats.set(store, existing);
    }

    const byStore: MemorySearchStats["byStore"] = {};
    for (const [store, stats] of storeStats) {
      byStore[store] = {
        searches: stats.searches,
        usageRate: stats.searches > 0 ? stats.used / stats.searches : 0,
        avgScore:
          stats.scores.length > 0
            ? stats.scores.reduce((a, b) => a + b, 0) / stats.scores.length
            : 0,
      };
    }

    return {
      totalSearches: this.events.length,
      searchesWithResults,
      searchesWithUsedResults,
      avgResultCount: this.events.length > 0 ? totalResultCount / this.events.length : 0,
      avgTopScore: topScoreCount > 0 ? totalTopScore / topScoreCount : 0,
      avgDurationMs: this.events.length > 0 ? totalDuration / this.events.length : 0,
      usageRate: searchesWithResults > 0 ? searchesWithUsedResults / searchesWithResults : 0,
      helpfulRate: totalExplicitFeedback > 0 ? helpfulCount / totalExplicitFeedback : 1.0,
      zeroResultRate:
        this.events.length > 0
          ? (this.events.length - searchesWithResults) / this.events.length
          : 0,
      byStore,
    };
  }

  /**
   * Get quality score for memory search.
   */
  getQualityScore(): MemorySearchQualityScore {
    const stats = this.getStats();

    if (stats.totalSearches === 0) {
      return {
        overall: 100,
        relevance: 100,
        coverage: 100,
        performance: 100,
        interpretation: "excellent",
      };
    }

    // Relevance score: based on usage rate and top scores
    const usageScore = Math.min(100, (stats.usageRate / this.config.targetUsageRate) * 100);
    const scoreQuality =
      stats.avgTopScore >= this.config.minRelevanceScore
        ? 100
        : (stats.avgTopScore / this.config.minRelevanceScore) * 100;
    const relevance = usageScore * 0.6 + scoreQuality * 0.4;

    // Coverage score: inverse of zero result rate
    const coverage = (1 - stats.zeroResultRate) * 100;

    // Performance score: based on duration
    let performance = 100;
    if (stats.avgDurationMs > this.config.targetDurationMs) {
      const overTime = stats.avgDurationMs / this.config.targetDurationMs;
      performance = Math.max(0, 100 - (overTime - 1) * 50);
    }

    // Overall: weighted average
    const overall = relevance * 0.5 + coverage * 0.3 + performance * 0.2;

    let interpretation: MemorySearchQualityScore["interpretation"];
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
      relevance: Math.round(relevance),
      coverage: Math.round(coverage),
      performance: Math.round(performance),
      interpretation,
    };
  }

  /**
   * Get recent search events.
   */
  getRecentEvents(count: number = 10): MemorySearchEvent[] {
    return this.events.slice(-count);
  }

  /**
   * Get events for a session.
   */
  getSessionEvents(sessionId: string): MemorySearchEvent[] {
    return this.events.filter((e) => e.sessionId === sessionId);
  }

  /**
   * Find similar past queries.
   */
  findSimilarQueries(queryHash: string): MemorySearchEvent[] {
    return this.events.filter((e) => e.queryHash === queryHash);
  }

  /**
   * Get query popularity (how often the same query is searched).
   */
  getQueryPopularity(): Map<string, number> {
    const popularity = new Map<string, number>();
    for (const event of this.events) {
      popularity.set(event.queryHash, (popularity.get(event.queryHash) ?? 0) + 1);
    }
    return popularity;
  }

  /**
   * Export events for persistence.
   */
  export(): MemorySearchEvent[] {
    return [...this.events];
  }

  /**
   * Import persisted events.
   */
  import(events: MemorySearchEvent[]): void {
    this.events.push(...events);
    while (this.events.length > this.config.maxEvents) {
      this.events.shift();
    }
  }

  /**
   * Clear all events.
   */
  clear(): void {
    this.events.length = 0;
    this.feedbackBySearchId.clear();
  }

  /**
   * Get summary for display.
   */
  getSummary(): string[] {
    const stats = this.getStats();
    const score = this.getQualityScore();
    const lines: string[] = [];

    lines.push("Memory Search Quality Summary:");
    lines.push(`  Total: ${stats.totalSearches} searches`);
    lines.push(
      `  Coverage: ${stats.searchesWithResults} with results (${((1 - stats.zeroResultRate) * 100).toFixed(0)}%)`,
    );
    lines.push(
      `  Usage: ${stats.searchesWithUsedResults} used (${(stats.usageRate * 100).toFixed(0)}% usage rate)`,
    );
    lines.push(`  Performance: ${stats.avgDurationMs.toFixed(0)}ms average`);
    lines.push(`  Avg Score: ${(stats.avgTopScore * 100).toFixed(0)}%`);
    lines.push("");
    lines.push(`  Quality Score: ${score.overall}/100 (${score.interpretation})`);
    lines.push(`    - Relevance: ${score.relevance}/100`);
    lines.push(`    - Coverage: ${score.coverage}/100`);
    lines.push(`    - Performance: ${score.performance}/100`);

    if (Object.keys(stats.byStore).length > 1) {
      lines.push("");
      lines.push("  By Memory Store:");
      for (const [store, storeStats] of Object.entries(stats.byStore)) {
        lines.push(
          `    ${store}: ${storeStats.searches} searches, ` +
            `${(storeStats.usageRate * 100).toFixed(0)}% used, ` +
            `${(storeStats.avgScore * 100).toFixed(0)}% avg score`,
        );
      }
    }

    return lines;
  }

  private addFeedback(searchId: string, feedback: RelevanceFeedback): void {
    const event = this.events.find((e) => e.id === searchId);
    if (event && !event.feedback.includes(feedback)) {
      event.feedback.push(feedback);
    }
  }

  private generateId(): string {
    return crypto.randomBytes(8).toString("hex");
  }

  private hashQuery(query: string): string {
    return crypto
      .createHash("sha256")
      .update(query.toLowerCase().trim())
      .digest("hex")
      .slice(0, 16);
  }
}

// Singleton instance
let globalTracker: MemorySearchTracker | null = null;

/**
 * Get the global memory search tracker.
 */
export function getMemorySearchTracker(): MemorySearchTracker {
  if (!globalTracker) {
    globalTracker = new MemorySearchTracker();
  }
  return globalTracker;
}

/**
 * Reset the global tracker (mainly for testing).
 */
export function resetMemorySearchTracker(): void {
  globalTracker = null;
}
