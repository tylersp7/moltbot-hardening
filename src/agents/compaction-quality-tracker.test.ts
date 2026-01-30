import { describe, it, expect, beforeEach } from "vitest";
import {
  CompactionQualityTracker,
  getCompactionQualityTracker,
  resetCompactionQualityTracker,
  createCompactionEventFromResult,
} from "./compaction-quality-tracker.js";

describe("CompactionQualityTracker", () => {
  let tracker: CompactionQualityTracker;

  beforeEach(() => {
    tracker = new CompactionQualityTracker();
  });

  describe("recordCompaction", () => {
    it("should record a compaction event and return an id", () => {
      const id = tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude-3-opus",
        success: true,
        durationMs: 2500,
      });

      expect(id).toHaveLength(16);
      expect(tracker.getRecentEvents(1)[0].id).toBe(id);
    });

    it("should limit events to maxEvents", () => {
      const trackerSmall = new CompactionQualityTracker({ maxEvents: 3 });

      for (let i = 0; i < 5; i++) {
        trackerSmall.recordCompaction({
          sessionId: `session-${i}`,
          tokensBefore: 1000,
          tokensAfter: 300,
          messagesCompacted: 10,
          toolCallsCompacted: 2,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }

      expect(trackerSmall.getRecentEvents(10)).toHaveLength(3);
    });
  });

  describe("getCompressionRatio", () => {
    it("should calculate compression ratio correctly", () => {
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      const event = tracker.getRecentEvents(1)[0];
      expect(tracker.getCompressionRatio(event)).toBe(0.3);
    });

    it("should return 1.0 for zero tokensBefore", () => {
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 0,
        tokensAfter: 0,
        messagesCompacted: 0,
        toolCallsCompacted: 0,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      const event = tracker.getRecentEvents(1)[0];
      expect(tracker.getCompressionRatio(event)).toBe(1.0);
    });
  });

  describe("getTokensSaved", () => {
    it("should calculate tokens saved correctly", () => {
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      const event = tracker.getRecentEvents(1)[0];
      expect(tracker.getTokensSaved(event)).toBe(7000);
    });
  });

  describe("getStats", () => {
    it("should return default stats when empty", () => {
      const stats = tracker.getStats();
      expect(stats.totalCompactions).toBe(0);
      expect(stats.successRate).toBe(1.0);
      expect(stats.avgCompressionRatio).toBe(1.0);
    });

    it("should calculate stats correctly", () => {
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
        durationMs: 2000,
      });

      tracker.recordCompaction({
        sessionId: "session-2",
        tokensBefore: 8000,
        tokensAfter: 4000,
        messagesCompacted: 30,
        toolCallsCompacted: 5,
        provider: "anthropic",
        model: "claude",
        success: true,
        durationMs: 3000,
      });

      const stats = tracker.getStats();
      expect(stats.totalCompactions).toBe(2);
      expect(stats.successfulCompactions).toBe(2);
      expect(stats.avgCompressionRatio).toBe(0.4); // (0.3 + 0.5) / 2
      expect(stats.totalTokensSaved).toBe(11000); // 7000 + 4000
      expect(stats.avgDurationMs).toBe(2500);
      expect(stats.successRate).toBe(1.0);
    });

    it("should calculate success rate correctly", () => {
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      tracker.recordCompaction({
        sessionId: "session-2",
        tokensBefore: 8000,
        tokensAfter: 8000,
        messagesCompacted: 0,
        toolCallsCompacted: 0,
        provider: "anthropic",
        model: "claude",
        success: false,
        errorMessage: "Compaction failed",
      });

      const stats = tracker.getStats();
      expect(stats.successRate).toBe(0.5);
    });

    it("should group stats by provider", () => {
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      tracker.recordCompaction({
        sessionId: "session-2",
        tokensBefore: 8000,
        tokensAfter: 4000,
        messagesCompacted: 30,
        toolCallsCompacted: 5,
        provider: "openai",
        model: "gpt-4",
        success: true,
      });

      const stats = tracker.getStats();
      expect(stats.byProvider.anthropic.count).toBe(1);
      expect(stats.byProvider.openai.count).toBe(1);
      expect(stats.byProvider.anthropic.avgCompressionRatio).toBe(0.3);
      expect(stats.byProvider.openai.avgCompressionRatio).toBe(0.5);
    });
  });

  describe("getQualityScore", () => {
    it("should return perfect score when empty", () => {
      const score = tracker.getQualityScore();
      expect(score.overall).toBe(100);
      expect(score.interpretation).toBe("excellent");
    });

    it("should calculate quality score based on compression", () => {
      // Excellent compression (70% reduction = 0.3 ratio, matches target)
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
        durationMs: 1000,
      });

      const score = tracker.getQualityScore();
      expect(score.compression).toBeGreaterThanOrEqual(50);
      expect(score.reliability).toBe(100);
      expect(score.performance).toBe(100);
    });

    it("should penalize poor compression", () => {
      // Poor compression (only 10% reduction = 0.9 ratio)
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 9000,
        messagesCompacted: 5,
        toolCallsCompacted: 1,
        provider: "anthropic",
        model: "claude",
        success: true,
        durationMs: 1000,
      });

      const score = tracker.getQualityScore();
      expect(score.compression).toBeLessThan(50);
    });

    it("should penalize slow compaction", () => {
      // Slow compaction (10 seconds, target is 5)
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
        durationMs: 10000,
      });

      const score = tracker.getQualityScore();
      expect(score.performance).toBeLessThan(100);
    });

    it("should penalize failures", () => {
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 10000,
        messagesCompacted: 0,
        toolCallsCompacted: 0,
        provider: "anthropic",
        model: "claude",
        success: false,
        errorMessage: "Failed",
      });

      const score = tracker.getQualityScore();
      expect(score.reliability).toBe(0);
    });
  });

  describe("getSessionEvents", () => {
    it("should filter events by session", () => {
      tracker.recordCompaction({
        sessionId: "session-a",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      tracker.recordCompaction({
        sessionId: "session-b",
        tokensBefore: 8000,
        tokensAfter: 4000,
        messagesCompacted: 30,
        toolCallsCompacted: 5,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      const sessionAEvents = tracker.getSessionEvents("session-a");
      expect(sessionAEvents).toHaveLength(1);
      expect(sessionAEvents[0].sessionId).toBe("session-a");
    });
  });

  describe("export/import", () => {
    it("should export and import events", () => {
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      const exported = tracker.export();

      const newTracker = new CompactionQualityTracker();
      newTracker.import(exported);

      expect(newTracker.getStats().totalCompactions).toBe(1);
    });
  });

  describe("clear", () => {
    it("should clear all events", () => {
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      tracker.clear();
      expect(tracker.getStats().totalCompactions).toBe(0);
    });
  });

  describe("getSummary", () => {
    it("should return formatted summary lines", () => {
      tracker.recordCompaction({
        sessionId: "session-1",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
        durationMs: 2000,
      });

      const summary = tracker.getSummary();
      expect(summary.some((line) => line.includes("Compaction Quality Summary"))).toBe(true);
      expect(summary.some((line) => line.includes("70.0% average reduction"))).toBe(true);
      expect(summary.some((line) => line.includes("Quality Score"))).toBe(true);
    });
  });
});

describe("getCompactionQualityTracker", () => {
  beforeEach(() => {
    resetCompactionQualityTracker();
  });

  it("should return a singleton instance", () => {
    const tracker1 = getCompactionQualityTracker();
    const tracker2 = getCompactionQualityTracker();
    expect(tracker1).toBe(tracker2);
  });

  it("should reset properly", () => {
    const tracker1 = getCompactionQualityTracker();
    tracker1.recordCompaction({
      sessionId: "test",
      tokensBefore: 10000,
      tokensAfter: 3000,
      messagesCompacted: 50,
      toolCallsCompacted: 10,
      provider: "anthropic",
      model: "claude",
      success: true,
    });

    resetCompactionQualityTracker();

    const tracker2 = getCompactionQualityTracker();
    expect(tracker2.getStats().totalCompactions).toBe(0);
  });
});

describe("createCompactionEventFromResult", () => {
  it("should create event from result params", () => {
    const event = createCompactionEventFromResult({
      sessionId: "session-1",
      provider: "anthropic",
      model: "claude",
      success: true,
      tokensBefore: 10000,
      tokensAfter: 3000,
      messagesCompacted: 50,
      toolCallsCompacted: 10,
      durationMs: 2000,
    });

    expect(event.sessionId).toBe("session-1");
    expect(event.tokensBefore).toBe(10000);
    expect(event.tokensAfter).toBe(3000);
    expect(event.success).toBe(true);
  });

  it("should use tokensBefore as tokensAfter when not provided", () => {
    const event = createCompactionEventFromResult({
      sessionId: "session-1",
      provider: "anthropic",
      model: "claude",
      success: false,
      tokensBefore: 10000,
      errorMessage: "Failed",
    });

    expect(event.tokensAfter).toBe(10000);
  });

  it("should default optional fields", () => {
    const event = createCompactionEventFromResult({
      sessionId: "session-1",
      provider: "anthropic",
      model: "claude",
      success: true,
      tokensBefore: 10000,
    });

    expect(event.messagesCompacted).toBe(0);
    expect(event.toolCallsCompacted).toBe(0);
  });
});

describe("Session Pattern Learning", () => {
  let tracker: CompactionQualityTracker;

  beforeEach(() => {
    tracker = new CompactionQualityTracker();
  });

  describe("getSessionStats", () => {
    it("should return null for unknown session", () => {
      expect(tracker.getSessionStats("unknown")).toBeNull();
    });

    it("should return stats for a session with successful compactions", () => {
      tracker.recordCompaction({
        sessionId: "session-a",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      tracker.recordCompaction({
        sessionId: "session-a",
        tokensBefore: 8000,
        tokensAfter: 2000,
        messagesCompacted: 40,
        toolCallsCompacted: 8,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      const stats = tracker.getSessionStats("session-a");
      expect(stats).not.toBeNull();
      expect(stats!.count).toBe(2);
      expect(stats!.avgCompressionRatio).toBe(0.275); // (0.3 + 0.25) / 2
      expect(stats!.bestCompressionRatio).toBe(0.25);
      expect(stats!.totalTokensSaved).toBe(13000); // 7000 + 6000
      expect(stats!.successRate).toBe(1.0);
      expect(stats!.avgMessagesPerCompaction).toBe(45);
    });

    it("should handle session with only failures", () => {
      tracker.recordCompaction({
        sessionId: "session-fail",
        tokensBefore: 10000,
        tokensAfter: 10000,
        messagesCompacted: 0,
        toolCallsCompacted: 0,
        provider: "anthropic",
        model: "claude",
        success: false,
        errorMessage: "Failed",
      });

      const stats = tracker.getSessionStats("session-fail");
      expect(stats).not.toBeNull();
      expect(stats!.count).toBe(1);
      expect(stats!.successRate).toBe(0);
      expect(stats!.avgCompressionRatio).toBe(1.0);
    });

    it("should calculate improving trend", () => {
      // First half: poor compression (0.6 ratio)
      for (let i = 0; i < 3; i++) {
        tracker.recordCompaction({
          sessionId: "trend-session",
          tokensBefore: 10000,
          tokensAfter: 6000,
          messagesCompacted: 20,
          toolCallsCompacted: 5,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }
      // Second half: good compression (0.3 ratio)
      for (let i = 0; i < 3; i++) {
        tracker.recordCompaction({
          sessionId: "trend-session",
          tokensBefore: 10000,
          tokensAfter: 3000,
          messagesCompacted: 20,
          toolCallsCompacted: 5,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }

      const stats = tracker.getSessionStats("trend-session");
      expect(stats!.trend).toBe("improving");
    });

    it("should calculate degrading trend", () => {
      // First half: good compression (0.3 ratio)
      for (let i = 0; i < 3; i++) {
        tracker.recordCompaction({
          sessionId: "degrading-session",
          tokensBefore: 10000,
          tokensAfter: 3000,
          messagesCompacted: 20,
          toolCallsCompacted: 5,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }
      // Second half: poor compression (0.6 ratio)
      for (let i = 0; i < 3; i++) {
        tracker.recordCompaction({
          sessionId: "degrading-session",
          tokensBefore: 10000,
          tokensAfter: 6000,
          messagesCompacted: 20,
          toolCallsCompacted: 5,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }

      const stats = tracker.getSessionStats("degrading-session");
      expect(stats!.trend).toBe("degrading");
    });
  });

  describe("getAllSessionPatterns", () => {
    it("should return empty array when no sessions", () => {
      expect(tracker.getAllSessionPatterns()).toEqual([]);
    });

    it("should filter by minimum events", () => {
      tracker.recordCompaction({
        sessionId: "single-event",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      tracker.recordCompaction({
        sessionId: "multi-event",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });
      tracker.recordCompaction({
        sessionId: "multi-event",
        tokensBefore: 8000,
        tokensAfter: 2000,
        messagesCompacted: 40,
        toolCallsCompacted: 8,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      const patterns = tracker.getAllSessionPatterns(2);
      expect(patterns).toHaveLength(1);
      expect(patterns[0].sessionId).toBe("multi-event");
    });

    it("should sort by compression efficiency", () => {
      // Session with good compression
      for (let i = 0; i < 2; i++) {
        tracker.recordCompaction({
          sessionId: "good-session",
          tokensBefore: 10000,
          tokensAfter: 2000,
          messagesCompacted: 50,
          toolCallsCompacted: 10,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }

      // Session with mediocre compression
      for (let i = 0; i < 2; i++) {
        tracker.recordCompaction({
          sessionId: "mediocre-session",
          tokensBefore: 10000,
          tokensAfter: 5000,
          messagesCompacted: 30,
          toolCallsCompacted: 5,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }

      const patterns = tracker.getAllSessionPatterns(2);
      expect(patterns[0].sessionId).toBe("good-session"); // Lower ratio = better
      expect(patterns[1].sessionId).toBe("mediocre-session");
    });
  });

  describe("predictSessionCompression", () => {
    it("should return default prediction with low confidence for new session", () => {
      const prediction = tracker.predictSessionCompression("new-session");
      expect(prediction.predictedRatio).toBe(0.3); // Default target
      expect(prediction.confidence).toBe("low");
      expect(prediction.basis).toBe("default");
    });

    it("should use global stats when session has insufficient data", () => {
      // Add global compaction data
      for (let i = 0; i < 5; i++) {
        tracker.recordCompaction({
          sessionId: `other-${i}`,
          tokensBefore: 10000,
          tokensAfter: 4000,
          messagesCompacted: 50,
          toolCallsCompacted: 10,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }

      // New session with 1 event
      tracker.recordCompaction({
        sessionId: "new-session",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      const prediction = tracker.predictSessionCompression("new-session");
      expect(prediction.basis).toBe("global");
    });

    it("should use session history when available", () => {
      // Add 5 successful compactions for this session
      for (let i = 0; i < 5; i++) {
        tracker.recordCompaction({
          sessionId: "established-session",
          tokensBefore: 10000,
          tokensAfter: 2500,
          messagesCompacted: 50,
          toolCallsCompacted: 10,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }

      const prediction = tracker.predictSessionCompression("established-session");
      expect(prediction.basis).toBe("session");
      expect(prediction.confidence).toBe("high");
      expect(prediction.predictedRatio).toBeCloseTo(0.25, 1);
    });

    it("should adjust prediction for improving trend", () => {
      // First half: mediocre compression
      for (let i = 0; i < 3; i++) {
        tracker.recordCompaction({
          sessionId: "improving-session",
          tokensBefore: 10000,
          tokensAfter: 5000,
          messagesCompacted: 20,
          toolCallsCompacted: 5,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }
      // Second half: better compression
      for (let i = 0; i < 3; i++) {
        tracker.recordCompaction({
          sessionId: "improving-session",
          tokensBefore: 10000,
          tokensAfter: 3000,
          messagesCompacted: 20,
          toolCallsCompacted: 5,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }

      const prediction = tracker.predictSessionCompression("improving-session");
      // Avg is 0.4, improving trend should predict slightly better
      expect(prediction.predictedRatio).toBeLessThan(0.4);
    });
  });

  describe("getSessionRecommendations", () => {
    it("should return default recommendation for new session", () => {
      const rec = tracker.getSessionRecommendations("new-session");
      expect(rec.shouldCompact).toBe(true);
      expect(rec.reason).toContain("insufficient history");
    });

    it("should recommend against compaction for low success rate", () => {
      // Add mostly failed compactions
      for (let i = 0; i < 3; i++) {
        tracker.recordCompaction({
          sessionId: "failing-session",
          tokensBefore: 10000,
          tokensAfter: 10000,
          messagesCompacted: 0,
          toolCallsCompacted: 0,
          provider: "anthropic",
          model: "claude",
          success: false,
          errorMessage: "Failed",
        });
      }
      tracker.recordCompaction({
        sessionId: "failing-session",
        tokensBefore: 10000,
        tokensAfter: 3000,
        messagesCompacted: 50,
        toolCallsCompacted: 10,
        provider: "anthropic",
        model: "claude",
        success: true,
      });

      const rec = tracker.getSessionRecommendations("failing-session");
      expect(rec.shouldCompact).toBe(false);
      expect(rec.reason).toContain("low success rate");
    });

    it("should suggest larger batches for small message counts", () => {
      for (let i = 0; i < 3; i++) {
        tracker.recordCompaction({
          sessionId: "small-batches",
          tokensBefore: 500,
          tokensAfter: 200,
          messagesCompacted: 2,
          toolCallsCompacted: 1,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }

      const rec = tracker.getSessionRecommendations("small-batches");
      expect(rec.shouldCompact).toBe(true);
      expect(rec.reason).toContain("larger batches");
      expect(rec.suggestedMessageThreshold).toBeGreaterThanOrEqual(4);
    });

    it("should confirm good compression history", () => {
      for (let i = 0; i < 3; i++) {
        tracker.recordCompaction({
          sessionId: "good-session",
          tokensBefore: 10000,
          tokensAfter: 2000,
          messagesCompacted: 50,
          toolCallsCompacted: 10,
          provider: "anthropic",
          model: "claude",
          success: true,
        });
      }

      const rec = tracker.getSessionRecommendations("good-session");
      expect(rec.shouldCompact).toBe(true);
      expect(rec.reason).toContain("good compression");
      expect(rec.reason).toContain("80%"); // 80% reduction
    });
  });
});
