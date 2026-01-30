import { describe, it, expect, beforeEach } from "vitest";
import {
  MemorySearchTracker,
  getMemorySearchTracker,
  resetMemorySearchTracker,
} from "./memory-search-tracker.js";

describe("MemorySearchTracker", () => {
  let tracker: MemorySearchTracker;

  beforeEach(() => {
    tracker = new MemorySearchTracker();
  });

  describe("recordSearch", () => {
    it("should record a search event and return an id", () => {
      const id = tracker.recordSearch({
        sessionId: "session-1",
        query: "how to use the API",
        resultCount: 5,
        topScores: [0.95, 0.85, 0.75],
        durationMs: 150,
        memoryStore: "vector-db",
        searchType: "semantic",
      });

      expect(id).toHaveLength(16);
      const events = tracker.getRecentEvents(1);
      expect(events[0].id).toBe(id);
      expect(events[0].resultCount).toBe(5);
    });

    it("should limit events to maxEvents", () => {
      const trackerSmall = new MemorySearchTracker({ maxEvents: 3 });

      for (let i = 0; i < 5; i++) {
        trackerSmall.recordSearch({
          sessionId: `session-${i}`,
          query: `query ${i}`,
          resultCount: 5,
          durationMs: 100,
        });
      }

      expect(trackerSmall.getRecentEvents(10)).toHaveLength(3);
    });

    it("should compute query hash", () => {
      tracker.recordSearch({
        sessionId: "session-1",
        query: "test query",
        resultCount: 3,
        durationMs: 100,
      });

      const [event] = tracker.getRecentEvents(1);
      expect(event.queryHash).toHaveLength(16);
    });
  });

  describe("markResultsUsed", () => {
    it("should mark results as used", () => {
      const id = tracker.recordSearch({
        sessionId: "session-1",
        query: "test",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.markResultsUsed(id);

      const events = tracker.getRecentEvents(1);
      expect(events[0].resultsUsed).toBe(true);
      expect(events[0].feedback).toContain("used");
    });
  });

  describe("markResultsIgnored", () => {
    it("should mark results as ignored when not used", () => {
      const id = tracker.recordSearch({
        sessionId: "session-1",
        query: "test",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.markResultsIgnored(id);

      const events = tracker.getRecentEvents(1);
      expect(events[0].feedback).toContain("ignored");
    });

    it("should not mark as ignored if already used", () => {
      const id = tracker.recordSearch({
        sessionId: "session-1",
        query: "test",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.markResultsUsed(id);
      tracker.markResultsIgnored(id);

      const events = tracker.getRecentEvents(1);
      expect(events[0].feedback).not.toContain("ignored");
    });
  });

  describe("recordExplicitFeedback", () => {
    it("should record helpful feedback", () => {
      const id = tracker.recordSearch({
        sessionId: "session-1",
        query: "test",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.recordExplicitFeedback(id, true);

      const events = tracker.getRecentEvents(1);
      expect(events[0].feedback).toContain("explicit_helpful");
    });

    it("should record unhelpful feedback", () => {
      const id = tracker.recordSearch({
        sessionId: "session-1",
        query: "test",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.recordExplicitFeedback(id, false);

      const events = tracker.getRecentEvents(1);
      expect(events[0].feedback).toContain("explicit_unhelpful");
    });
  });

  describe("getStats", () => {
    it("should return default stats when empty", () => {
      const stats = tracker.getStats();
      expect(stats.totalSearches).toBe(0);
      expect(stats.usageRate).toBe(0);
      expect(stats.helpfulRate).toBe(1.0);
    });

    it("should calculate stats correctly", () => {
      const id1 = tracker.recordSearch({
        sessionId: "session-1",
        query: "query 1",
        resultCount: 5,
        topScores: [0.9],
        durationMs: 100,
      });
      tracker.markResultsUsed(id1);

      tracker.recordSearch({
        sessionId: "session-2",
        query: "query 2",
        resultCount: 3,
        topScores: [0.8],
        durationMs: 200,
      });

      const stats = tracker.getStats();
      expect(stats.totalSearches).toBe(2);
      expect(stats.searchesWithResults).toBe(2);
      expect(stats.searchesWithUsedResults).toBe(1);
      expect(stats.avgResultCount).toBe(4);
      expect(stats.avgTopScore).toBeCloseTo(0.85);
      expect(stats.avgDurationMs).toBe(150);
      expect(stats.usageRate).toBe(0.5);
    });

    it("should calculate zero result rate", () => {
      tracker.recordSearch({
        sessionId: "session-1",
        query: "good query",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.recordSearch({
        sessionId: "session-2",
        query: "bad query",
        resultCount: 0,
        durationMs: 50,
      });

      const stats = tracker.getStats();
      expect(stats.zeroResultRate).toBe(0.5);
    });

    it("should calculate helpful rate from explicit feedback", () => {
      const id1 = tracker.recordSearch({
        sessionId: "session-1",
        query: "query 1",
        resultCount: 5,
        durationMs: 100,
      });
      tracker.recordExplicitFeedback(id1, true);

      const id2 = tracker.recordSearch({
        sessionId: "session-2",
        query: "query 2",
        resultCount: 3,
        durationMs: 100,
      });
      tracker.recordExplicitFeedback(id2, false);

      const stats = tracker.getStats();
      expect(stats.helpfulRate).toBe(0.5);
    });

    it("should group by memory store", () => {
      tracker.recordSearch({
        sessionId: "session-1",
        query: "query 1",
        resultCount: 5,
        durationMs: 100,
        memoryStore: "vector-a",
      });

      tracker.recordSearch({
        sessionId: "session-2",
        query: "query 2",
        resultCount: 3,
        durationMs: 100,
        memoryStore: "vector-b",
      });

      const stats = tracker.getStats();
      expect(stats.byStore["vector-a"].searches).toBe(1);
      expect(stats.byStore["vector-b"].searches).toBe(1);
    });
  });

  describe("getQualityScore", () => {
    it("should return perfect score when empty", () => {
      const score = tracker.getQualityScore();
      expect(score.overall).toBe(100);
      expect(score.interpretation).toBe("excellent");
    });

    it("should calculate quality score based on usage and scores", () => {
      const id = tracker.recordSearch({
        sessionId: "session-1",
        query: "good query",
        resultCount: 5,
        topScores: [0.95],
        durationMs: 100,
      });
      tracker.markResultsUsed(id);

      const score = tracker.getQualityScore();
      expect(score.relevance).toBeGreaterThan(50);
      expect(score.coverage).toBe(100);
      expect(score.performance).toBe(100);
    });

    it("should penalize zero results", () => {
      tracker.recordSearch({
        sessionId: "session-1",
        query: "bad query",
        resultCount: 0,
        durationMs: 100,
      });

      const score = tracker.getQualityScore();
      expect(score.coverage).toBe(0);
    });

    it("should penalize slow searches", () => {
      tracker.recordSearch({
        sessionId: "session-1",
        query: "slow query",
        resultCount: 5,
        durationMs: 2000, // Well over 500ms target
      });

      const score = tracker.getQualityScore();
      expect(score.performance).toBeLessThan(100);
    });
  });

  describe("getSessionEvents", () => {
    it("should filter events by session", () => {
      tracker.recordSearch({
        sessionId: "session-a",
        query: "query 1",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.recordSearch({
        sessionId: "session-b",
        query: "query 2",
        resultCount: 3,
        durationMs: 100,
      });

      const sessionAEvents = tracker.getSessionEvents("session-a");
      expect(sessionAEvents).toHaveLength(1);
      expect(sessionAEvents[0].sessionId).toBe("session-a");
    });
  });

  describe("findSimilarQueries", () => {
    it("should find queries with the same hash", () => {
      const id1 = tracker.recordSearch({
        sessionId: "session-1",
        query: "test query",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.recordSearch({
        sessionId: "session-2",
        query: "TEST QUERY", // Same after normalization
        resultCount: 3,
        durationMs: 100,
      });

      tracker.recordSearch({
        sessionId: "session-3",
        query: "different query",
        resultCount: 2,
        durationMs: 100,
      });

      const queryHash = tracker.getRecentEvents(3).find((e) => e.id === id1)!.queryHash;
      const similar = tracker.findSimilarQueries(queryHash);

      expect(similar).toHaveLength(2);
    });
  });

  describe("getQueryPopularity", () => {
    it("should count query occurrences", () => {
      tracker.recordSearch({
        sessionId: "session-1",
        query: "popular query",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.recordSearch({
        sessionId: "session-2",
        query: "popular query",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.recordSearch({
        sessionId: "session-3",
        query: "unpopular query",
        resultCount: 5,
        durationMs: 100,
      });

      const popularity = tracker.getQueryPopularity();
      const popularHash = tracker.getRecentEvents(3)[0].queryHash;
      expect(popularity.get(popularHash)).toBe(2);
    });
  });

  describe("export/import", () => {
    it("should export and import events", () => {
      tracker.recordSearch({
        sessionId: "session-1",
        query: "test",
        resultCount: 5,
        durationMs: 100,
      });

      const exported = tracker.export();

      const newTracker = new MemorySearchTracker();
      newTracker.import(exported);

      expect(newTracker.getStats().totalSearches).toBe(1);
    });
  });

  describe("clear", () => {
    it("should clear all events", () => {
      tracker.recordSearch({
        sessionId: "session-1",
        query: "test",
        resultCount: 5,
        durationMs: 100,
      });

      tracker.clear();
      expect(tracker.getStats().totalSearches).toBe(0);
    });
  });

  describe("getSummary", () => {
    it("should return formatted summary", () => {
      const searchId = tracker.recordSearch({
        sessionId: "session-1",
        query: "test query",
        resultCount: 5,
        topScores: [0.9],
        durationMs: 150,
      });
      tracker.markResultsUsed(searchId);

      const summary = tracker.getSummary();
      expect(summary.some((line) => line.includes("Memory Search Quality"))).toBe(true);
      expect(summary.some((line) => line.includes("Total:"))).toBe(true);
    });
  });
});

describe("getMemorySearchTracker", () => {
  beforeEach(() => {
    resetMemorySearchTracker();
  });

  it("should return a singleton instance", () => {
    const tracker1 = getMemorySearchTracker();
    const tracker2 = getMemorySearchTracker();
    expect(tracker1).toBe(tracker2);
  });

  it("should reset properly", () => {
    const tracker1 = getMemorySearchTracker();
    tracker1.recordSearch({
      sessionId: "test",
      query: "test",
      resultCount: 5,
      durationMs: 100,
    });

    resetMemorySearchTracker();

    const tracker2 = getMemorySearchTracker();
    expect(tracker2.getStats().totalSearches).toBe(0);
  });
});
