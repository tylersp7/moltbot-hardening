import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  closeTrackerDb,
  deleteTrackerDb,
  getTrackerStats,
  loadAllTrackers,
  saveAllTrackers,
} from "./tracker-persistence.js";
import {
  getCompactionQualityTracker,
  resetCompactionQualityTracker,
} from "./compaction-quality-tracker.js";
import { getMemorySearchTracker, resetMemorySearchTracker } from "./memory-search-tracker.js";
import {
  getModelPerformanceTracker,
  resetModelPerformanceTracker,
} from "./model-performance-tracker.js";
import { getToolExecutionTracker, resetToolExecutionTracker } from "./tool-execution-tracker.js";

describe("tracker-persistence", () => {
  let tempDir: string;
  let originalStateDir: string | undefined;

  beforeEach(async () => {
    // Create temp directory for state
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-tracker-persist-"));
    originalStateDir = process.env.CLAWDBOT_STATE_DIR;
    process.env.CLAWDBOT_STATE_DIR = tempDir;

    // Reset all trackers
    resetModelPerformanceTracker();
    resetToolExecutionTracker();
    resetCompactionQualityTracker();
    resetMemorySearchTracker();
  });

  afterEach(async () => {
    // Close DB and cleanup
    closeTrackerDb();
    if (originalStateDir !== undefined) {
      process.env.CLAWDBOT_STATE_DIR = originalStateDir;
    } else {
      delete process.env.CLAWDBOT_STATE_DIR;
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  describe("saveAllTrackers", () => {
    it("should save all tracker data to database", () => {
      // Add some data to each tracker
      const modelTracker = getModelPerformanceTracker();
      modelTracker.recordSuccess("test-model", "general", 100);

      const toolTracker = getToolExecutionTracker();
      toolTracker.startExecution("test-tool", "call-1");
      toolTracker.recordSuccess("test-tool", "call-1");

      const compactionTracker = getCompactionQualityTracker();
      compactionTracker.recordCompaction({
        sessionId: "session-1",
        provider: "test",
        model: "test-model",
        success: true,
        tokensBefore: 1000,
        tokensAfter: 500,
        durationMs: 100,
      });

      const memoryTracker = getMemorySearchTracker();
      memoryTracker.recordSearch({
        sessionId: "session-1",
        query: "test query",
        resultCount: 5,
        topScores: [0.9, 0.8, 0.7],
        durationMs: 50,
      });

      // Save all trackers
      expect(() => saveAllTrackers()).not.toThrow();

      // Verify DB file was created
      const dbPath = path.join(tempDir, "ml-trackers.db");
      void expect(fs.access(dbPath)).resolves.not.toThrow();
    });
  });

  describe("loadAllTrackers", () => {
    it("should load persisted tracker data", () => {
      // Add data and save
      const modelTracker = getModelPerformanceTracker();
      modelTracker.recordSuccess("test-model", "general", 100);
      modelTracker.recordFailure("test-model", "tool_use", "timeout");

      const toolTracker = getToolExecutionTracker();
      toolTracker.startExecution("read", "call-1");
      toolTracker.recordSuccess("read", "call-1");
      toolTracker.startExecution("write", "call-2");
      toolTracker.recordFailure("write", "permission", "call-2");

      saveAllTrackers();

      // Reset trackers
      resetModelPerformanceTracker();
      resetToolExecutionTracker();
      resetCompactionQualityTracker();
      resetMemorySearchTracker();
      closeTrackerDb();

      // Load from database
      loadAllTrackers();

      // Verify data was restored
      const restoredModel = getModelPerformanceTracker();
      const modelSummary = restoredModel.getModelSummary("test-model");
      expect(modelSummary.totalRequests).toBe(2);
      expect(modelSummary.overallSuccessRate).toBe(0.5);

      const restoredTool = getToolExecutionTracker();
      const toolStats = restoredTool.getStats();
      expect(toolStats.totalExecutions).toBe(2);
      expect(toolStats.overallSuccessRate).toBe(0.5);
    });

    it("should handle empty database gracefully", () => {
      // Load from empty database
      expect(() => loadAllTrackers()).not.toThrow();

      // Trackers should still work with no data
      const stats = getTrackerStats();
      expect(stats.modelPerformance.totalQueries).toBe(0);
      expect(stats.toolExecution.totalExecutions).toBe(0);
    });
  });

  describe("getTrackerStats", () => {
    it("should return stats from all trackers", () => {
      // Add data to trackers
      const modelTracker = getModelPerformanceTracker();
      modelTracker.recordSuccess("model-a", "general", 100);
      modelTracker.recordSuccess("model-b", "code", 200);

      const toolTracker = getToolExecutionTracker();
      toolTracker.startExecution("tool-a", "call-1");
      toolTracker.recordSuccess("tool-a", "call-1");
      toolTracker.startExecution("tool-b", "call-2");
      toolTracker.recordSuccess("tool-b", "call-2");
      toolTracker.startExecution("tool-c", "call-3");
      toolTracker.recordSuccess("tool-c", "call-3");

      const compactionTracker = getCompactionQualityTracker();
      compactionTracker.recordCompaction({
        sessionId: "s1",
        provider: "test",
        model: "m1",
        success: true,
        tokensBefore: 1000,
        tokensAfter: 500,
        durationMs: 100,
      });

      const memoryTracker = getMemorySearchTracker();
      memoryTracker.recordSearch({
        sessionId: "s1",
        query: "q1",
        resultCount: 5,
        durationMs: 50,
      });
      memoryTracker.recordSearch({
        sessionId: "s1",
        query: "q2",
        resultCount: 3,
        durationMs: 30,
      });

      const stats = getTrackerStats();

      expect(stats.modelPerformance.models).toBe(2);
      expect(stats.modelPerformance.totalQueries).toBe(2);
      expect(stats.toolExecution.tools).toBe(3);
      expect(stats.toolExecution.totalExecutions).toBe(3);
      expect(stats.compactionQuality.events).toBe(1);
      expect(stats.memorySearch.events).toBe(2);
    });
  });

  describe("deleteTrackerDb", () => {
    it("should delete the database file", async () => {
      // Create some data and save
      const tracker = getModelPerformanceTracker();
      tracker.recordSuccess("test", "general", 100);
      saveAllTrackers();

      const dbPath = path.join(tempDir, "ml-trackers.db");
      await expect(fs.access(dbPath)).resolves.not.toThrow();

      // Delete the database
      await deleteTrackerDb();

      // Verify it's gone
      await expect(fs.access(dbPath)).rejects.toThrow();
    });

    it("should handle non-existent database gracefully", async () => {
      await expect(deleteTrackerDb()).resolves.not.toThrow();
    });
  });

  describe("round-trip persistence", () => {
    it("should preserve compaction events across save/load", () => {
      const tracker = getCompactionQualityTracker();
      tracker.recordCompaction({
        sessionId: "session-abc",
        provider: "anthropic",
        model: "claude-3",
        success: true,
        tokensBefore: 5000,
        tokensAfter: 2000,
        messagesCompacted: 10,
        toolCallsCompacted: 3,
        durationMs: 250,
      });

      saveAllTrackers();
      resetCompactionQualityTracker();
      closeTrackerDb();
      loadAllTrackers();

      const restored = getCompactionQualityTracker();
      const events = restored.getRecentEvents(1);
      expect(events).toHaveLength(1);
      expect(events[0].sessionId).toBe("session-abc");
      expect(events[0].tokensBefore).toBe(5000);
      expect(events[0].tokensAfter).toBe(2000);
    });

    it("should preserve memory search events across save/load", () => {
      const tracker = getMemorySearchTracker();
      const searchId = tracker.recordSearch({
        sessionId: "session-xyz",
        query: "how to configure webhooks",
        resultCount: 3,
        topScores: [0.92, 0.85, 0.78],
        durationMs: 120,
        memoryStore: "text-embedding-3-small",
        searchType: "semantic",
      });
      tracker.markResultsUsed(searchId);

      saveAllTrackers();
      resetMemorySearchTracker();
      closeTrackerDb();
      loadAllTrackers();

      const restored = getMemorySearchTracker();
      const stats = restored.getStats();
      expect(stats.totalSearches).toBe(1);
      expect(stats.searchesWithUsedResults).toBe(1);

      const events = restored.getRecentEvents(1);
      expect(events[0].query).toBe("how to configure webhooks");
      expect(events[0].resultsUsed).toBe(true);
    });
  });
});
