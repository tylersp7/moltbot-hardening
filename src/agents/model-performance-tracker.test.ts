import { describe, it, expect, beforeEach } from "vitest";
import {
  ModelPerformanceTracker,
  getModelPerformanceTracker,
  resetModelPerformanceTracker,
  inferQueryType,
  hashContent,
} from "./model-performance-tracker.js";

describe("ModelPerformanceTracker", () => {
  let tracker: ModelPerformanceTracker;

  beforeEach(() => {
    tracker = new ModelPerformanceTracker();
  });

  describe("recordSuccess", () => {
    it("should record a successful request", () => {
      tracker.recordSuccess("claude-opus", "chat", 500);

      const summary = tracker.getModelSummary("claude-opus");
      expect(summary).not.toBeNull();
      expect(summary!.totalRequests).toBe(1);
      expect(summary!.overallSuccessRate).toBe(1.0);
    });

    it("should track latency samples", () => {
      tracker.recordSuccess("gpt-5", "code", 100);
      tracker.recordSuccess("gpt-5", "code", 200);
      tracker.recordSuccess("gpt-5", "code", 300);

      const summary = tracker.getModelSummary("gpt-5");
      expect(summary!.totalRequests).toBe(3);
    });

    it("should reset consecutive failures on success", () => {
      tracker.recordFailure("gemini", "chat", "timeout");
      tracker.recordFailure("gemini", "chat", "timeout");
      tracker.recordSuccess("gemini", "chat", 100);

      const summary = tracker.getModelSummary("gemini");
      expect(summary!.consecutiveFailures).toBe(0);
    });

    it("should track token usage when provided", () => {
      tracker.recordSuccess("claude-opus", "chat", 500, {
        input: 1000,
        output: 500,
        cacheRead: 200,
        cacheWrite: 100,
      });

      const summary = tracker.getModelSummary("claude-opus");
      expect(summary!.tokenUsage.totalInputTokens).toBe(1000);
      expect(summary!.tokenUsage.totalOutputTokens).toBe(500);
      expect(summary!.tokenUsage.totalCacheReadTokens).toBe(200);
      expect(summary!.tokenUsage.totalCacheWriteTokens).toBe(100);
    });

    it("should accumulate token usage across multiple requests", () => {
      tracker.recordSuccess("gpt-5", "chat", 100, { input: 500, output: 200 });
      tracker.recordSuccess("gpt-5", "chat", 100, { input: 600, output: 300 });
      tracker.recordSuccess("gpt-5", "chat", 100, { input: 400, output: 100 });

      const summary = tracker.getModelSummary("gpt-5");
      expect(summary!.tokenUsage.totalInputTokens).toBe(1500);
      expect(summary!.tokenUsage.totalOutputTokens).toBe(600);
    });

    it("should handle missing usage fields gracefully", () => {
      tracker.recordSuccess("gemini", "chat", 100, { input: 1000 });

      const summary = tracker.getModelSummary("gemini");
      expect(summary!.tokenUsage.totalInputTokens).toBe(1000);
      expect(summary!.tokenUsage.totalOutputTokens).toBe(0);
    });
  });

  describe("recordFailure", () => {
    it("should record a failed request", () => {
      tracker.recordFailure("claude-opus", "tool_use", "server_error");

      const summary = tracker.getModelSummary("claude-opus");
      expect(summary!.totalRequests).toBe(1);
      expect(summary!.overallSuccessRate).toBe(0);
      expect(summary!.consecutiveFailures).toBe(1);
    });

    it("should increment consecutive failures", () => {
      tracker.recordFailure("gpt-5", "vision", "rate_limit");
      tracker.recordFailure("gpt-5", "vision", "rate_limit");
      tracker.recordFailure("gpt-5", "vision", "timeout");

      const summary = tracker.getModelSummary("gpt-5");
      expect(summary!.consecutiveFailures).toBe(3);
    });
  });

  describe("getSuccessRate", () => {
    it("should return 1.0 for unknown models (optimistic)", () => {
      expect(tracker.getSuccessRate("unknown-model", "chat")).toBe(1.0);
    });

    it("should calculate success rate correctly", () => {
      tracker.recordSuccess("model-a", "chat", 100);
      tracker.recordSuccess("model-a", "chat", 100);
      tracker.recordFailure("model-a", "chat", "timeout");

      expect(tracker.getSuccessRate("model-a", "chat")).toBeCloseTo(2 / 3);
    });

    it("should fall back to overall rate for missing query type", () => {
      tracker.recordSuccess("model-b", "chat", 100);
      tracker.recordSuccess("model-b", "chat", 100);

      // No "vision" data, should use overall
      expect(tracker.getSuccessRate("model-b", "vision")).toBe(1.0);
    });
  });

  describe("isModelInFailureState", () => {
    it("should return false for healthy models", () => {
      tracker.recordSuccess("healthy-model", "chat", 100);
      expect(tracker.isModelInFailureState("healthy-model")).toBe(false);
    });

    it("should return true after max consecutive failures", () => {
      const trackerWithLowThreshold = new ModelPerformanceTracker({
        maxConsecutiveFailures: 2,
      });

      trackerWithLowThreshold.recordFailure("failing-model", "chat", "timeout");
      expect(trackerWithLowThreshold.isModelInFailureState("failing-model")).toBe(false);

      trackerWithLowThreshold.recordFailure("failing-model", "chat", "timeout");
      expect(trackerWithLowThreshold.isModelInFailureState("failing-model")).toBe(true);
    });

    it("should check query-type-specific failures", () => {
      const trackerLow = new ModelPerformanceTracker({ maxConsecutiveFailures: 3 });

      // Record 2 vision failures (below overall threshold of 3)
      trackerLow.recordFailure("model", "vision", "invalid_response");
      trackerLow.recordFailure("model", "vision", "invalid_response");
      trackerLow.recordFailure("model", "vision", "invalid_response");

      // Record 1 success in chat to keep overall healthy
      trackerLow.recordSuccess("model", "chat", 100);

      // Vision should be in failure state (3 consecutive for that query type)
      expect(trackerLow.isModelInFailureState("model", "vision")).toBe(true);
      // Chat should be healthy (1 success)
      expect(trackerLow.isModelInFailureState("model", "chat")).toBe(false);
    });
  });

  describe("getReliabilityScore", () => {
    it("should return 1.0 for unknown models", () => {
      expect(tracker.getReliabilityScore("new-model")).toBe(1.0);
    });

    it("should penalize consecutive failures", () => {
      tracker.recordSuccess("model-a", "chat", 100);
      const scoreAfterSuccess = tracker.getReliabilityScore("model-a");

      tracker.recordFailure("model-a", "chat", "timeout");
      const scoreAfterFailure = tracker.getReliabilityScore("model-a");

      expect(scoreAfterFailure).toBeLessThan(scoreAfterSuccess);
    });
  });

  describe("rankModelsByReliability", () => {
    it("should rank models by reliability score", () => {
      // Make model-b more reliable than model-a
      tracker.recordSuccess("model-b", "chat", 100);
      tracker.recordSuccess("model-b", "chat", 100);
      tracker.recordFailure("model-a", "chat", "timeout");
      tracker.recordFailure("model-a", "chat", "timeout");

      const ranked = tracker.rankModelsByReliability(["model-a", "model-b"], "chat");
      expect(ranked[0]).toBe("model-b");
      expect(ranked[1]).toBe("model-a");
    });

    it("should handle unknown models with optimistic defaults", () => {
      tracker.recordFailure("known-bad", "chat", "timeout");

      const ranked = tracker.rankModelsByReliability(["known-bad", "unknown-model"], "chat");
      expect(ranked[0]).toBe("unknown-model");
    });
  });

  describe("getFallbackOrder", () => {
    it("should put healthy models before failed ones", () => {
      const trackerLow = new ModelPerformanceTracker({ maxConsecutiveFailures: 2 });

      // Put model-a in failure state
      trackerLow.recordFailure("model-a", "chat", "timeout");
      trackerLow.recordFailure("model-a", "chat", "timeout");

      // model-b is healthy
      trackerLow.recordSuccess("model-b", "chat", 100);

      const order = trackerLow.getFallbackOrder(["model-a", "model-b", "model-c"], "chat");

      // model-b should come first (healthy + has data)
      // model-c should come second (healthy, no data = optimistic)
      // model-a should be last (in failure state)
      expect(order.indexOf("model-a")).toBeGreaterThan(order.indexOf("model-b"));
    });
  });

  describe("export/import", () => {
    it("should export and import performance data", () => {
      tracker.recordSuccess("model-x", "chat", 100);
      tracker.recordSuccess("model-x", "code", 200);
      tracker.recordFailure("model-y", "vision", "timeout");

      const exported = tracker.export();

      const newTracker = new ModelPerformanceTracker();
      // Convert Map to Record for import
      const importData: Record<string, any> = {};
      for (const [modelId, record] of Object.entries(exported)) {
        importData[modelId] = {
          ...record,
          byQueryType: Object.fromEntries(record.byQueryType),
        };
      }
      newTracker.import(importData);

      expect(newTracker.getSuccessRate("model-x", "chat")).toBe(1.0);
      expect(newTracker.getSuccessRate("model-y", "vision")).toBe(0);
    });
  });

  describe("getAggregatedTokenUsage", () => {
    it("should aggregate token usage across all models", () => {
      tracker.recordSuccess("model-a", "chat", 100, { input: 1000, output: 500 });
      tracker.recordSuccess("model-b", "chat", 100, { input: 2000, output: 1000 });
      tracker.recordSuccess("model-a", "chat", 100, { input: 500, output: 250 });

      const usage = tracker.getAggregatedTokenUsage();
      expect(usage.totalInputTokens).toBe(3500);
      expect(usage.totalOutputTokens).toBe(1750);
      expect(usage.byModel["model-a"].inputTokens).toBe(1500);
      expect(usage.byModel["model-b"].inputTokens).toBe(2000);
    });

    it("should return empty aggregates when no usage tracked", () => {
      tracker.recordSuccess("model-a", "chat", 100);

      const usage = tracker.getAggregatedTokenUsage();
      expect(usage.totalInputTokens).toBe(0);
      expect(usage.totalOutputTokens).toBe(0);
    });
  });

  describe("applyDecay", () => {
    it("should decay metrics over time", () => {
      // Record many requests
      for (let i = 0; i < 100; i++) {
        tracker.recordSuccess("model-d", "chat", 100);
      }

      const beforeDecay = tracker.getModelSummary("model-d")!.totalRequests;
      tracker.applyDecay();
      const afterDecay = tracker.getModelSummary("model-d")!.totalRequests;

      expect(afterDecay).toBeLessThan(beforeDecay);
    });
  });

  describe("clear", () => {
    it("should clear all performance data", () => {
      tracker.recordSuccess("model-e", "chat", 100);
      tracker.clear();

      expect(tracker.getModelSummary("model-e")).toBeNull();
    });
  });
});

describe("getModelPerformanceTracker", () => {
  beforeEach(() => {
    resetModelPerformanceTracker();
  });

  it("should return a singleton instance", () => {
    const tracker1 = getModelPerformanceTracker();
    const tracker2 = getModelPerformanceTracker();
    expect(tracker1).toBe(tracker2);
  });

  it("should reset properly", () => {
    const tracker1 = getModelPerformanceTracker();
    tracker1.recordSuccess("test-model", "chat", 100);

    resetModelPerformanceTracker();

    const tracker2 = getModelPerformanceTracker();
    expect(tracker2.getModelSummary("test-model")).toBeNull();
  });
});

describe("inferQueryType", () => {
  it("should infer tool_use for tool requests", () => {
    expect(inferQueryType({ hasTools: true })).toBe("tool_use");
  });

  it("should infer vision for image requests", () => {
    expect(inferQueryType({ hasImages: true })).toBe("vision");
  });

  it("should infer reasoning for thinking requests", () => {
    expect(inferQueryType({ hasThinking: true })).toBe("reasoning");
  });

  it("should infer code for code-related requests", () => {
    expect(inferQueryType({ isCodeRelated: true })).toBe("code");
  });

  it("should default to general", () => {
    expect(inferQueryType({})).toBe("general");
  });

  it("should prioritize in order: tools > images > thinking > code > general", () => {
    expect(inferQueryType({ hasTools: true, hasImages: true })).toBe("tool_use");
    expect(inferQueryType({ hasImages: true, hasThinking: true })).toBe("vision");
    expect(inferQueryType({ hasThinking: true, isCodeRelated: true })).toBe("reasoning");
  });
});

describe("hashContent", () => {
  it("should produce consistent hashes", () => {
    const hash1 = hashContent("hello world");
    const hash2 = hashContent("hello world");
    expect(hash1).toBe(hash2);
  });

  it("should produce different hashes for different content", () => {
    const hash1 = hashContent("hello world");
    const hash2 = hashContent("hello world!");
    expect(hash1).not.toBe(hash2);
  });

  it("should produce 16-character hashes", () => {
    const hash = hashContent("test content");
    expect(hash.length).toBe(16);
  });
});

describe("Quality Signals", () => {
  let tracker: ModelPerformanceTracker;

  beforeEach(() => {
    tracker = new ModelPerformanceTracker();
  });

  describe("recordSuccess with quality signals", () => {
    it("should track truncated responses", () => {
      tracker.recordSuccess("model-a", "chat", 100, undefined, { truncated: true });
      tracker.recordSuccess("model-a", "chat", 100, undefined, { truncated: false });

      const summary = tracker.getModelSummary("model-a");
      expect(summary!.qualitySignals.truncatedResponses).toBe(1);
    });

    it("should track tool call counts", () => {
      tracker.recordSuccess("model-a", "tool_use", 100, undefined, {
        toolCallCount: 3,
        failedToolCalls: 1,
      });
      tracker.recordSuccess("model-a", "tool_use", 100, undefined, {
        toolCallCount: 2,
        failedToolCalls: 0,
      });

      const summary = tracker.getModelSummary("model-a");
      expect(summary!.qualitySignals.totalToolCalls).toBe(5);
      expect(summary!.qualitySignals.failedToolCalls).toBe(1);
    });

    it("should track retry counts", () => {
      tracker.recordSuccess("model-a", "chat", 100, undefined, { retryCount: 2 });
      tracker.recordSuccess("model-a", "chat", 100, undefined, { retryCount: 1 });

      const summary = tracker.getModelSummary("model-a");
      expect(summary!.qualitySignals.totalRetries).toBe(3);
    });

    it("should track parse errors", () => {
      tracker.recordSuccess("model-a", "chat", 100, undefined, { hadParseErrors: true });
      tracker.recordSuccess("model-a", "chat", 100, undefined, { hadParseErrors: false });

      const summary = tracker.getModelSummary("model-a");
      expect(summary!.qualitySignals.parseErrorResponses).toBe(1);
    });
  });

  describe("getQualitySignals", () => {
    it("should return null for unknown models", () => {
      expect(tracker.getQualitySignals("unknown")).toBeNull();
    });

    it("should return null for models with no successes", () => {
      tracker.recordFailure("failing-model", "chat", "timeout");
      expect(tracker.getQualitySignals("failing-model")).toBeNull();
    });

    it("should calculate truncation rate", () => {
      tracker.recordSuccess("model-a", "chat", 100, undefined, { truncated: true });
      tracker.recordSuccess("model-a", "chat", 100, undefined, { truncated: true });
      tracker.recordSuccess("model-a", "chat", 100, undefined, { truncated: false });
      tracker.recordSuccess("model-a", "chat", 100, undefined, { truncated: false });

      const signals = tracker.getQualitySignals("model-a");
      expect(signals!.truncationRate).toBe(0.5);
    });

    it("should calculate tool call success rate", () => {
      tracker.recordSuccess("model-a", "tool_use", 100, undefined, {
        toolCallCount: 10,
        failedToolCalls: 2,
      });

      const signals = tracker.getQualitySignals("model-a");
      expect(signals!.toolCallSuccessRate).toBe(0.8);
    });

    it("should calculate average retries per success", () => {
      tracker.recordSuccess("model-a", "chat", 100, undefined, { retryCount: 3 });
      tracker.recordSuccess("model-a", "chat", 100, undefined, { retryCount: 1 });

      const signals = tracker.getQualitySignals("model-a");
      expect(signals!.avgRetriesPerSuccess).toBe(2);
    });

    it("should calculate output efficiency", () => {
      tracker.recordSuccess("model-a", "chat", 100, { input: 1000, output: 500 });

      const signals = tracker.getQualitySignals("model-a");
      expect(signals!.outputEfficiency).toBe(0.5);
    });
  });

  describe("getQualityAdjustedScore", () => {
    it("should return base reliability for models without quality data", () => {
      tracker.recordSuccess("model-a", "chat", 100);

      const base = tracker.getReliabilityScore("model-a");
      const adjusted = tracker.getQualityAdjustedScore("model-a");

      // No quality signals = no penalty
      expect(adjusted).toBe(base);
    });

    it("should penalize high truncation rate", () => {
      tracker.recordSuccess("model-a", "chat", 100, undefined, { truncated: true });
      tracker.recordSuccess("model-a", "chat", 100, undefined, { truncated: true });

      const base = tracker.getReliabilityScore("model-a");
      const adjusted = tracker.getQualityAdjustedScore("model-a");

      expect(adjusted).toBeLessThan(base);
    });

    it("should penalize failed tool calls", () => {
      tracker.recordSuccess("model-a", "tool_use", 100, undefined, {
        toolCallCount: 10,
        failedToolCalls: 5,
      });

      const base = tracker.getReliabilityScore("model-a");
      const adjusted = tracker.getQualityAdjustedScore("model-a");

      expect(adjusted).toBeLessThan(base);
    });

    it("should penalize parse errors", () => {
      tracker.recordSuccess("model-a", "chat", 100, undefined, { hadParseErrors: true });

      const base = tracker.getReliabilityScore("model-a");
      const adjusted = tracker.getQualityAdjustedScore("model-a");

      expect(adjusted).toBeLessThan(base);
    });

    it("should have minimum score floor", () => {
      // Record many quality issues
      for (let i = 0; i < 10; i++) {
        tracker.recordSuccess("model-a", "chat", 100, undefined, {
          truncated: true,
          hadParseErrors: true,
          toolCallCount: 5,
          failedToolCalls: 5,
          retryCount: 5,
        });
      }

      const adjusted = tracker.getQualityAdjustedScore("model-a");
      // Should not go below 50% of base (the 0.5 floor)
      expect(adjusted).toBeGreaterThanOrEqual(0.5 * tracker.getReliabilityScore("model-a"));
    });
  });

  describe("model summary includes quality signals", () => {
    it("should include qualityAdjustedScore in summary", () => {
      tracker.recordSuccess("model-a", "chat", 100, undefined, { truncated: true });

      const summary = tracker.getModelSummary("model-a");
      expect(summary!.qualityAdjustedScore).toBeDefined();
      expect(summary!.qualityAdjustedScore).toBeLessThanOrEqual(summary!.reliabilityScore);
    });
  });

  describe("decay applies to quality signals", () => {
    it("should decay quality signal counts", () => {
      for (let i = 0; i < 100; i++) {
        tracker.recordSuccess("model-a", "chat", 100, undefined, {
          truncated: true,
          toolCallCount: 1,
          failedToolCalls: 1,
          retryCount: 1,
          hadParseErrors: true,
        });
      }

      const before = tracker.getModelSummary("model-a")!.qualitySignals;
      tracker.applyDecay();
      const after = tracker.getModelSummary("model-a")!.qualitySignals;

      expect(after.truncatedResponses).toBeLessThan(before.truncatedResponses);
      expect(after.totalToolCalls).toBeLessThan(before.totalToolCalls);
      expect(after.failedToolCalls).toBeLessThan(before.failedToolCalls);
      expect(after.totalRetries).toBeLessThan(before.totalRetries);
      expect(after.parseErrorResponses).toBeLessThan(before.parseErrorResponses);
    });
  });
});
