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
