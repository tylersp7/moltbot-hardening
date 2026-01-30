import { describe, it, expect } from "vitest";
import {
  analyzeCacheTraceEvents,
  formatCacheAnalysisSummary,
  getCacheEffectivenessIndicator,
} from "./cache-trace-analyzer.js";
import type { CacheTraceEvent } from "./cache-trace.js";

type ParsedEvent = CacheTraceEvent & { _parsed: true };

function createEvent(overrides: Partial<CacheTraceEvent> = {}): ParsedEvent {
  return {
    ts: new Date().toISOString(),
    seq: 1,
    stage: "stream:context",
    _parsed: true,
    ...overrides,
  } as ParsedEvent;
}

describe("cache-trace-analyzer", () => {
  describe("analyzeCacheTraceEvents", () => {
    it("returns empty summary for no events", () => {
      const summary = analyzeCacheTraceEvents([]);
      expect(summary.totalEvents).toBe(0);
      expect(summary.uniqueRuns).toBe(0);
      expect(summary.messageCache.totalMessages).toBe(0);
    });

    it("tracks unique runs and sessions", () => {
      const events: ParsedEvent[] = [
        createEvent({ runId: "run1", sessionId: "session1" }),
        createEvent({ runId: "run1", sessionId: "session1" }),
        createEvent({ runId: "run2", sessionId: "session2" }),
      ];

      const summary = analyzeCacheTraceEvents(events);
      expect(summary.uniqueRuns).toBe(2);
      expect(summary.uniqueSessions).toBe(2);
    });

    it("calculates message cache hit rate from fingerprints", () => {
      const events: ParsedEvent[] = [
        createEvent({
          messageFingerprints: ["fp1", "fp2", "fp3"],
        }),
        createEvent({
          messageFingerprints: ["fp1", "fp2", "fp4"], // fp1 and fp2 are repeated
        }),
      ];

      const summary = analyzeCacheTraceEvents(events);
      expect(summary.messageCache.totalMessages).toBe(6);
      expect(summary.messageCache.uniqueFingerprints).toBe(4);
      expect(summary.messageCache.repeatedMessages).toBe(2);
      // 2 out of 6 are repeated = 33.3% hit rate
      expect(summary.messageCache.hitRate).toBeCloseTo(0.333, 2);
    });

    it("calculates system cache hit rate from digests", () => {
      const events: ParsedEvent[] = [
        createEvent({ systemDigest: "sys1" }),
        createEvent({ systemDigest: "sys1" }), // repeated
        createEvent({ systemDigest: "sys2" }),
        createEvent({ systemDigest: "sys1" }), // repeated
      ];

      const summary = analyzeCacheTraceEvents(events);
      expect(summary.systemCache.totalPrompts).toBe(4);
      expect(summary.systemCache.uniqueDigests).toBe(2);
      expect(summary.systemCache.repeatedPrompts).toBe(2);
      expect(summary.systemCache.hitRate).toBe(0.5);
    });

    it("tracks stats by provider", () => {
      const events: ParsedEvent[] = [
        createEvent({
          provider: "anthropic",
          runId: "run1",
          messageFingerprints: ["fp1", "fp2"],
        }),
        createEvent({
          provider: "anthropic",
          runId: "run2",
          messageFingerprints: ["fp1", "fp3"], // fp1 repeated
        }),
        createEvent({
          provider: "openai",
          runId: "run3",
          messageFingerprints: ["fp4"],
        }),
      ];

      const summary = analyzeCacheTraceEvents(events);
      expect(summary.byProvider.anthropic).toMatchObject({
        runs: 2,
        messageCount: 4,
        uniqueFingerprints: 3,
      });
      expect(summary.byProvider.anthropic.hitRate).toBeCloseTo(0.25, 2);
      expect(summary.byProvider.openai).toMatchObject({
        runs: 1,
        messageCount: 1,
        uniqueFingerprints: 1,
        hitRate: 0,
      });
    });

    it("tracks stage counts", () => {
      const events: ParsedEvent[] = [
        createEvent({ stage: "session:loaded" }),
        createEvent({ stage: "stream:context" }),
        createEvent({ stage: "stream:context" }),
      ];

      const summary = analyzeCacheTraceEvents(events);
      expect(summary.byStage["session:loaded"]).toBe(1);
      expect(summary.byStage["stream:context"]).toBe(2);
    });

    it("handles time range calculation", () => {
      const events: ParsedEvent[] = [
        createEvent({ ts: "2026-01-30T10:00:00Z" }),
        createEvent({ ts: "2026-01-30T12:00:00Z" }),
        createEvent({ ts: "2026-01-30T11:00:00Z" }),
      ];

      const summary = analyzeCacheTraceEvents(events);
      expect(summary.timeRange.earliest).toBe("2026-01-30T10:00:00Z");
      expect(summary.timeRange.latest).toBe("2026-01-30T12:00:00Z");
    });
  });

  describe("formatCacheAnalysisSummary", () => {
    it("formats summary into human-readable lines", () => {
      const summary = analyzeCacheTraceEvents([
        createEvent({
          runId: "run1",
          sessionId: "sess1",
          provider: "anthropic",
          messageFingerprints: ["fp1", "fp2"],
          systemDigest: "sys1",
        }),
        createEvent({
          runId: "run2",
          sessionId: "sess2",
          provider: "anthropic",
          messageFingerprints: ["fp1", "fp3"],
          systemDigest: "sys1",
        }),
      ]);

      const lines = formatCacheAnalysisSummary(summary);
      expect(lines.join("\n")).toContain("Cache Trace Analysis");
      expect(lines.join("\n")).toContain("Events: 2");
      expect(lines.join("\n")).toContain("Message Cache");
      expect(lines.join("\n")).toContain("System Prompt Cache");
      expect(lines.join("\n")).toContain("By Provider");
      expect(lines.join("\n")).toContain("anthropic");
    });
  });

  describe("getCacheEffectivenessIndicator", () => {
    it('returns "good" for high hit rates', () => {
      const summary = analyzeCacheTraceEvents([
        createEvent({ messageFingerprints: ["fp1"], systemDigest: "sys1" }),
        createEvent({ messageFingerprints: ["fp1"], systemDigest: "sys1" }),
        createEvent({ messageFingerprints: ["fp1"], systemDigest: "sys1" }),
        createEvent({ messageFingerprints: ["fp1"], systemDigest: "sys1" }),
      ]);

      const indicator = getCacheEffectivenessIndicator(summary);
      expect(indicator.level).toBe("good");
    });

    it('returns "none" for no repeated content', () => {
      const summary = analyzeCacheTraceEvents([
        createEvent({ messageFingerprints: ["fp1"], systemDigest: "sys1" }),
        createEvent({ messageFingerprints: ["fp2"], systemDigest: "sys2" }),
      ]);

      const indicator = getCacheEffectivenessIndicator(summary);
      expect(indicator.level).toBe("none");
    });

    it('returns "moderate" for medium hit rates', () => {
      const summary = analyzeCacheTraceEvents([
        createEvent({ messageFingerprints: ["fp1", "fp2"], systemDigest: "sys1" }),
        createEvent({ messageFingerprints: ["fp1", "fp3"], systemDigest: "sys1" }),
        createEvent({ messageFingerprints: ["fp4", "fp5"], systemDigest: "sys2" }),
      ]);

      const indicator = getCacheEffectivenessIndicator(summary);
      expect(["moderate", "low"]).toContain(indicator.level);
    });
  });
});
