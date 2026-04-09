/**
 * Cache trace analyzer for prompt caching effectiveness.
 * Reads cache-trace.jsonl files and calculates hit/miss statistics.
 */

import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { createReadStream } from "node:fs";

import { resolveStateDir } from "../config/paths.js";
import type { CacheTraceEvent, CacheTraceStage } from "./cache-trace.js";

export type CacheAnalysisSummary = {
  /** Total events analyzed */
  totalEvents: number;
  /** Number of unique runs */
  uniqueRuns: number;
  /** Number of unique sessions */
  uniqueSessions: number;
  /** Time range of analyzed events */
  timeRange: {
    earliest: string | null;
    latest: string | null;
  };
  /** Message cache statistics */
  messageCache: {
    /** Total messages seen */
    totalMessages: number;
    /** Unique message fingerprints */
    uniqueFingerprints: number;
    /** Messages that were repeated (potential cache hits) */
    repeatedMessages: number;
    /** Effective cache hit rate (0-1) */
    hitRate: number;
  };
  /** System prompt cache statistics */
  systemCache: {
    /** Total system prompts seen */
    totalPrompts: number;
    /** Unique system digests */
    uniqueDigests: number;
    /** System prompts that were repeated (potential cache hits) */
    repeatedPrompts: number;
    /** Effective cache hit rate (0-1) */
    hitRate: number;
  };
  /** Provider breakdown */
  byProvider: Record<
    string,
    {
      runs: number;
      messageCount: number;
      uniqueFingerprints: number;
      hitRate: number;
    }
  >;
  /** Stage breakdown */
  byStage: Record<CacheTraceStage, number>;
};

type ParsedEvent = CacheTraceEvent & { _parsed: true };

/**
 * Parse a single cache trace line.
 */
function parseTraceLine(line: string): ParsedEvent | null {
  const trimmed = line.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const event = JSON.parse(trimmed) as CacheTraceEvent;
    if (!event.stage || !event.ts) {
      return null;
    }
    return { ...event, _parsed: true };
  } catch {
    return null;
  }
}

/**
 * Read and parse a cache trace file.
 */
export async function readCacheTraceFile(filePath: string): Promise<ParsedEvent[]> {
  const events: ParsedEvent[] = [];

  try {
    await fs.access(filePath);
  } catch {
    return events;
  }

  const fileStream = createReadStream(filePath, { encoding: "utf8" });
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const event = parseTraceLine(line);
    if (event) {
      events.push(event);
    }
  }

  return events;
}

/**
 * Analyze cache trace events and calculate statistics.
 */
export function analyzeCacheTraceEvents(events: ParsedEvent[]): CacheAnalysisSummary {
  const runs = new Set<string>();
  const sessions = new Set<string>();
  const timestamps: string[] = [];
  const stageCount: Record<string, number> = {};
  const providerStats: Record<
    string,
    {
      runs: Set<string>;
      fingerprints: Map<string, number>;
      messageCount: number;
    }
  > = {};

  // Global fingerprint tracking
  const allFingerprints = new Map<string, number>();
  const systemDigests = new Map<string, number>();

  let totalMessages = 0;
  let totalSystemPrompts = 0;

  for (const event of events) {
    // Track runs and sessions
    if (event.runId) {
      runs.add(event.runId);
    }
    if (event.sessionId) {
      sessions.add(event.sessionId);
    }
    if (event.ts) {
      timestamps.push(event.ts);
    }

    // Track stages
    const stage = event.stage as string;
    stageCount[stage] = (stageCount[stage] ?? 0) + 1;

    // Track provider stats
    const provider = event.provider ?? "unknown";
    if (!providerStats[provider]) {
      providerStats[provider] = {
        runs: new Set(),
        fingerprints: new Map(),
        messageCount: 0,
      };
    }
    const ps = providerStats[provider];
    if (event.runId) {
      ps.runs.add(event.runId);
    }

    // Track message fingerprints
    if (event.messageFingerprints) {
      for (const fp of event.messageFingerprints) {
        allFingerprints.set(fp, (allFingerprints.get(fp) ?? 0) + 1);
        ps.fingerprints.set(fp, (ps.fingerprints.get(fp) ?? 0) + 1);
        totalMessages += 1;
        ps.messageCount += 1;
      }
    }

    // Track system prompt digests
    if (event.systemDigest) {
      systemDigests.set(event.systemDigest, (systemDigests.get(event.systemDigest) ?? 0) + 1);
      totalSystemPrompts += 1;
    }
  }

  // Calculate message cache statistics
  let repeatedMessages = 0;
  for (const count of allFingerprints.values()) {
    if (count > 1) {
      // All occurrences after the first are potential cache hits
      repeatedMessages += count - 1;
    }
  }
  const messageHitRate = totalMessages > 0 ? repeatedMessages / totalMessages : 0;

  // Calculate system cache statistics
  let repeatedPrompts = 0;
  for (const count of systemDigests.values()) {
    if (count > 1) {
      repeatedPrompts += count - 1;
    }
  }
  const systemHitRate = totalSystemPrompts > 0 ? repeatedPrompts / totalSystemPrompts : 0;

  // Build provider breakdown
  const byProvider: CacheAnalysisSummary["byProvider"] = {};
  for (const [provider, stats] of Object.entries(providerStats)) {
    let providerRepeated = 0;
    for (const count of stats.fingerprints.values()) {
      if (count > 1) {
        providerRepeated += count - 1;
      }
    }
    byProvider[provider] = {
      runs: stats.runs.size,
      messageCount: stats.messageCount,
      uniqueFingerprints: stats.fingerprints.size,
      hitRate: stats.messageCount > 0 ? providerRepeated / stats.messageCount : 0,
    };
  }

  // Sort timestamps to find range
  timestamps.sort();

  return {
    totalEvents: events.length,
    uniqueRuns: runs.size,
    uniqueSessions: sessions.size,
    timeRange: {
      earliest: timestamps[0] ?? null,
      latest: timestamps[timestamps.length - 1] ?? null,
    },
    messageCache: {
      totalMessages,
      uniqueFingerprints: allFingerprints.size,
      repeatedMessages,
      hitRate: messageHitRate,
    },
    systemCache: {
      totalPrompts: totalSystemPrompts,
      uniqueDigests: systemDigests.size,
      repeatedPrompts,
      hitRate: systemHitRate,
    },
    byProvider,
    byStage: stageCount as Record<CacheTraceStage, number>,
  };
}

/**
 * Load and analyze the default cache trace file.
 */
export async function analyzeCacheTrace(opts?: {
  filePath?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<CacheAnalysisSummary | null> {
  const env = opts?.env ?? process.env;
  const filePath = opts?.filePath ?? path.join(resolveStateDir(env), "logs", "cache-trace.jsonl");

  try {
    await fs.access(filePath);
  } catch {
    return null;
  }

  const events = await readCacheTraceFile(filePath);
  if (events.length === 0) {
    return null;
  }

  return analyzeCacheTraceEvents(events);
}

/**
 * Format cache analysis summary for display.
 */
export function formatCacheAnalysisSummary(summary: CacheAnalysisSummary): string[] {
  const lines: string[] = [];

  lines.push("Cache Trace Analysis:");
  lines.push(
    `  Events: ${summary.totalEvents} (${summary.uniqueRuns} runs, ${summary.uniqueSessions} sessions)`,
  );

  if (summary.timeRange.earliest && summary.timeRange.latest) {
    const start = new Date(summary.timeRange.earliest).toLocaleDateString();
    const end = new Date(summary.timeRange.latest).toLocaleDateString();
    lines.push(`  Time range: ${start} - ${end}`);
  }

  lines.push("");
  lines.push("  Message Cache:");
  lines.push(
    `    Total: ${summary.messageCache.totalMessages} messages, ${summary.messageCache.uniqueFingerprints} unique`,
  );
  lines.push(
    `    Hit rate: ${(summary.messageCache.hitRate * 100).toFixed(1)}% (${summary.messageCache.repeatedMessages} repeated)`,
  );

  lines.push("");
  lines.push("  System Prompt Cache:");
  lines.push(
    `    Total: ${summary.systemCache.totalPrompts} prompts, ${summary.systemCache.uniqueDigests} unique`,
  );
  lines.push(
    `    Hit rate: ${(summary.systemCache.hitRate * 100).toFixed(1)}% (${summary.systemCache.repeatedPrompts} repeated)`,
  );

  if (Object.keys(summary.byProvider).length > 0) {
    lines.push("");
    lines.push("  By Provider:");
    for (const [provider, stats] of Object.entries(summary.byProvider)) {
      lines.push(
        `    ${provider}: ${stats.runs} runs, ${(stats.hitRate * 100).toFixed(1)}% hit rate`,
      );
    }
  }

  return lines;
}

/**
 * Get a compact cache effectiveness indicator.
 */
export function getCacheEffectivenessIndicator(summary: CacheAnalysisSummary): {
  level: "good" | "moderate" | "low" | "none";
  messageHitRate: number;
  systemHitRate: number;
  description: string;
} {
  const msgRate = summary.messageCache.hitRate;
  const sysRate = summary.systemCache.hitRate;
  const avgRate = (msgRate + sysRate) / 2;

  let level: "good" | "moderate" | "low" | "none";
  let description: string;

  if (avgRate >= 0.5) {
    level = "good";
    description = "Prompt caching is working well";
  } else if (avgRate >= 0.25) {
    level = "moderate";
    description = "Some cache reuse detected";
  } else if (avgRate > 0) {
    level = "low";
    description = "Limited cache reuse";
  } else {
    level = "none";
    description = "No cache reuse detected";
  }

  return {
    level,
    messageHitRate: msgRate,
    systemHitRate: sysRate,
    description,
  };
}
