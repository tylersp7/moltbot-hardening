import { describe, it, expect, beforeEach } from "vitest";
import {
  ToolExecutionTracker,
  getToolExecutionTracker,
  resetToolExecutionTracker,
  classifyToolError,
  hashToolCall,
} from "./tool-execution-tracker.js";

describe("ToolExecutionTracker", () => {
  let tracker: ToolExecutionTracker;

  beforeEach(() => {
    tracker = new ToolExecutionTracker();
  });

  describe("recordSuccess", () => {
    it("should record a successful execution", () => {
      tracker.recordSuccess("read", undefined, 100);

      const metrics = tracker.getToolMetrics("read");
      expect(metrics).not.toBeNull();
      expect(metrics!.totalExecutions).toBe(1);
      expect(metrics!.successCount).toBe(1);
      expect(metrics!.failureCount).toBe(0);
    });

    it("should track duration samples", () => {
      tracker.recordSuccess("exec", undefined, 100);
      tracker.recordSuccess("exec", undefined, 200);
      tracker.recordSuccess("exec", undefined, 300);

      const metrics = tracker.getToolMetrics("exec");
      expect(metrics!.avgDurationMs).toBe(200);
    });

    it("should reset consecutive failures on success", () => {
      tracker.recordFailure("write", "error");
      tracker.recordFailure("write", "error");
      tracker.recordSuccess("write", undefined, 100);

      const metrics = tracker.getToolMetrics("write");
      expect(metrics!.consecutiveFailures).toBe(0);
    });

    it("should track duration from startExecution", () => {
      tracker.startExecution("search", "call-123");
      // Simulate some time passing
      tracker.recordSuccess("search", "call-123");

      const metrics = tracker.getToolMetrics("search");
      expect(metrics!.durationSamples.length).toBe(1);
    });
  });

  describe("recordFailure", () => {
    it("should record a failed execution", () => {
      tracker.recordFailure("exec", "timeout");

      const metrics = tracker.getToolMetrics("exec");
      expect(metrics!.totalExecutions).toBe(1);
      expect(metrics!.successCount).toBe(0);
      expect(metrics!.failureCount).toBe(1);
    });

    it("should increment consecutive failures", () => {
      tracker.recordFailure("bash", "error");
      tracker.recordFailure("bash", "error");
      tracker.recordFailure("bash", "timeout");

      const metrics = tracker.getToolMetrics("bash");
      expect(metrics!.consecutiveFailures).toBe(3);
    });

    it("should track error type distribution", () => {
      tracker.recordFailure("cmd", "timeout");
      tracker.recordFailure("cmd", "timeout");
      tracker.recordFailure("cmd", "network error");

      const metrics = tracker.getToolMetrics("cmd");
      expect(metrics!.errorTypes.get("timeout")).toBe(2);
      expect(metrics!.errorTypes.get("network_error")).toBe(1);
    });
  });

  describe("getSuccessRate", () => {
    it("should return 1.0 for unknown tools (optimistic)", () => {
      expect(tracker.getSuccessRate("unknown_tool")).toBe(1.0);
    });

    it("should calculate success rate correctly", () => {
      tracker.recordSuccess("read", undefined, 100);
      tracker.recordSuccess("read", undefined, 100);
      tracker.recordFailure("read", "error");

      expect(tracker.getSuccessRate("read")).toBeCloseTo(2 / 3);
    });
  });

  describe("isToolInFailureState", () => {
    it("should return false for healthy tools", () => {
      tracker.recordSuccess("healthy_tool", undefined, 100);
      expect(tracker.isToolInFailureState("healthy_tool")).toBe(false);
    });

    it("should return true after max consecutive failures", () => {
      const trackerLow = new ToolExecutionTracker({ maxConsecutiveFailures: 3 });

      trackerLow.recordFailure("failing_tool", "error");
      trackerLow.recordFailure("failing_tool", "error");
      expect(trackerLow.isToolInFailureState("failing_tool")).toBe(false);

      trackerLow.recordFailure("failing_tool", "error");
      expect(trackerLow.isToolInFailureState("failing_tool")).toBe(true);
    });
  });

  describe("getMostCommonError", () => {
    it("should return null for tools with no errors", () => {
      tracker.recordSuccess("clean_tool", undefined, 100);
      expect(tracker.getMostCommonError("clean_tool")).toBeNull();
    });

    it("should return the most common error type", () => {
      tracker.recordFailure("problematic", "timeout");
      tracker.recordFailure("problematic", "timeout");
      tracker.recordFailure("problematic", "timeout");
      tracker.recordFailure("problematic", "network error");

      expect(tracker.getMostCommonError("problematic")).toBe("timeout");
    });
  });

  describe("getReliabilityScore", () => {
    it("should return 1.0 for unknown tools", () => {
      expect(tracker.getReliabilityScore("new_tool")).toBe(1.0);
    });

    it("should penalize consecutive failures", () => {
      tracker.recordSuccess("tool_a", undefined, 100);
      const scoreAfterSuccess = tracker.getReliabilityScore("tool_a");

      tracker.recordFailure("tool_a", "error");
      const scoreAfterFailure = tracker.getReliabilityScore("tool_a");

      expect(scoreAfterFailure).toBeLessThan(scoreAfterSuccess);
    });
  });

  describe("rankToolsByReliability", () => {
    it("should rank tools by reliability score", () => {
      // Make tool_b more reliable than tool_a
      tracker.recordSuccess("tool_b", undefined, 100);
      tracker.recordSuccess("tool_b", undefined, 100);
      tracker.recordFailure("tool_a", "error");
      tracker.recordFailure("tool_a", "error");

      const ranked = tracker.rankToolsByReliability(["tool_a", "tool_b"]);
      expect(ranked[0]).toBe("tool_b");
      expect(ranked[1]).toBe("tool_a");
    });
  });

  describe("getStats", () => {
    it("should return overall statistics", () => {
      tracker.recordSuccess("tool_1", undefined, 100);
      tracker.recordSuccess("tool_1", undefined, 100);
      tracker.recordSuccess("tool_2", undefined, 100);
      tracker.recordFailure("tool_2", "error");

      const stats = tracker.getStats();
      expect(stats.totalTools).toBe(2);
      expect(stats.totalExecutions).toBe(4);
      expect(stats.overallSuccessRate).toBe(0.75);
    });

    it("should identify tools in failure state", () => {
      const trackerLow = new ToolExecutionTracker({ maxConsecutiveFailures: 2 });

      trackerLow.recordFailure("bad_tool", "error");
      trackerLow.recordFailure("bad_tool", "error");
      trackerLow.recordSuccess("good_tool", undefined, 100);

      const stats = trackerLow.getStats();
      expect(stats.toolsInFailureState).toContain("bad_tool");
      expect(stats.toolsInFailureState).not.toContain("good_tool");
    });

    it("should identify top unreliable tools", () => {
      tracker.recordFailure("worst", "error");
      tracker.recordFailure("worst", "error");
      tracker.recordSuccess("better", undefined, 100);
      tracker.recordFailure("better", "error");
      tracker.recordSuccess("best", undefined, 100);

      const stats = tracker.getStats();
      expect(stats.topUnreliableTools[0].tool).toBe("worst");
      expect(stats.topUnreliableTools[0].failureRate).toBe(1.0);
    });
  });

  describe("export/import", () => {
    it("should export and import metrics", () => {
      tracker.recordSuccess("tool_x", undefined, 100);
      tracker.recordFailure("tool_y", "timeout");
      tracker.recordFailure("tool_y", "timeout");

      const exported = tracker.export();

      const newTracker = new ToolExecutionTracker();
      newTracker.import(exported);

      expect(newTracker.getSuccessRate("tool_x")).toBe(1.0);
      expect(newTracker.getSuccessRate("tool_y")).toBe(0);
      expect(newTracker.getMostCommonError("tool_y")).toBe("timeout");
    });
  });

  describe("applyDecay", () => {
    it("should decay metrics over time", () => {
      // Record many executions
      for (let i = 0; i < 100; i++) {
        tracker.recordSuccess("tool_d", undefined, 100);
      }

      const beforeDecay = tracker.getToolMetrics("tool_d")!.totalExecutions;
      tracker.applyDecay(0.9);
      const afterDecay = tracker.getToolMetrics("tool_d")!.totalExecutions;

      expect(afterDecay).toBeLessThan(beforeDecay);
    });
  });

  describe("clear", () => {
    it("should clear all metrics", () => {
      tracker.recordSuccess("tool_e", undefined, 100);
      tracker.clear();

      expect(tracker.getToolMetrics("tool_e")).toBeNull();
    });
  });

  describe("normalization", () => {
    it("should normalize tool names", () => {
      tracker.recordSuccess("READ", undefined, 100);
      tracker.recordSuccess("Read", undefined, 100);
      tracker.recordSuccess("read", undefined, 100);

      expect(tracker.getToolMetrics("read")!.totalExecutions).toBe(3);
    });
  });

  describe("shouldAvoidTool", () => {
    it("should not avoid tools with no metrics", () => {
      const result = tracker.shouldAvoidTool("unknown_tool");
      expect(result.avoid).toBe(false);
    });

    it("should not avoid tools with good success rate", () => {
      tracker.recordSuccess("good_tool", undefined, 100);
      tracker.recordSuccess("good_tool", undefined, 100);
      tracker.recordSuccess("good_tool", undefined, 100);

      const result = tracker.shouldAvoidTool("good_tool");
      expect(result.avoid).toBe(false);
    });

    it("should avoid tools in failure state", () => {
      // Trigger consecutive failures to reach failure state
      for (let i = 0; i < 5; i++) {
        tracker.recordFailure("failing_tool", "connection error");
      }

      const result = tracker.shouldAvoidTool("failing_tool");
      expect(result.avoid).toBe(true);
      expect(result.reason).toContain("consecutive failures");
    });

    it("should include common error in reason when avoiding", () => {
      for (let i = 0; i < 5; i++) {
        tracker.recordFailure("error_tool", "rate limit exceeded");
      }

      const result = tracker.shouldAvoidTool("error_tool");
      expect(result.avoid).toBe(true);
      // Error gets classified to "rate_limit" category
      expect(result.reason).toContain("rate_limit");
    });
  });
});

describe("getToolExecutionTracker", () => {
  beforeEach(() => {
    resetToolExecutionTracker();
  });

  it("should return a singleton instance", () => {
    const tracker1 = getToolExecutionTracker();
    const tracker2 = getToolExecutionTracker();
    expect(tracker1).toBe(tracker2);
  });

  it("should reset properly", () => {
    const tracker1 = getToolExecutionTracker();
    tracker1.recordSuccess("test_tool", undefined, 100);

    resetToolExecutionTracker();

    const tracker2 = getToolExecutionTracker();
    expect(tracker2.getToolMetrics("test_tool")).toBeNull();
  });
});

describe("classifyToolError", () => {
  it("should classify timeout errors", () => {
    expect(classifyToolError("Request timed out")).toBe("timeout");
    expect(classifyToolError("Operation timeout exceeded")).toBe("timeout");
  });

  it("should classify not found errors", () => {
    expect(classifyToolError("File not found")).toBe("not_found");
    expect(classifyToolError("No such file or directory")).toBe("not_found");
  });

  it("should classify permission errors", () => {
    expect(classifyToolError("Permission denied")).toBe("permission_denied");
    expect(classifyToolError("Access denied to resource")).toBe("permission_denied");
  });

  it("should classify validation errors", () => {
    expect(classifyToolError("Invalid argument")).toBe("validation_error");
    expect(classifyToolError("Validation failed")).toBe("validation_error");
  });

  it("should classify network errors", () => {
    expect(classifyToolError("Network unreachable")).toBe("network_error");
    expect(classifyToolError("ECONNREFUSED")).toBe("network_error");
  });

  it("should classify rate limit errors", () => {
    expect(classifyToolError("Rate limit exceeded")).toBe("rate_limit");
    expect(classifyToolError("Too many requests")).toBe("rate_limit");
  });

  it("should return unknown for unrecognized errors", () => {
    expect(classifyToolError("Some random error")).toBe("unknown");
  });
});

describe("hashToolCall", () => {
  it("should produce consistent hashes", () => {
    const hash1 = hashToolCall("read", { path: "/test.txt" });
    const hash2 = hashToolCall("read", { path: "/test.txt" });
    expect(hash1).toBe(hash2);
  });

  it("should produce different hashes for different calls", () => {
    const hash1 = hashToolCall("read", { path: "/test.txt" });
    const hash2 = hashToolCall("read", { path: "/other.txt" });
    expect(hash1).not.toBe(hash2);
  });

  it("should produce different hashes for different tools", () => {
    const hash1 = hashToolCall("read", { path: "/test.txt" });
    const hash2 = hashToolCall("write", { path: "/test.txt" });
    expect(hash1).not.toBe(hash2);
  });

  it("should produce 16-character hashes", () => {
    const hash = hashToolCall("exec", { command: "ls -la" });
    expect(hash.length).toBe(16);
  });
});
