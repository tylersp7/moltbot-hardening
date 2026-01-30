/**
 * Gateway RPC handlers for ML feedback tracker stats.
 */

import { getTrackerStats } from "../../agents/tracker-persistence.js";
import { getCompactionQualityTracker } from "../../agents/compaction-quality-tracker.js";
import { getMemorySearchTracker } from "../../agents/memory-search-tracker.js";
import { getModelPerformanceTracker } from "../../agents/model-performance-tracker.js";
import { getToolExecutionTracker } from "../../agents/tool-execution-tracker.js";
import type { GatewayRequestHandlers } from "./types.js";

export const trackersHandlers: GatewayRequestHandlers = {
  /**
   * Get summary stats for all ML trackers.
   */
  "trackers.stats": async ({ respond }) => {
    const stats = getTrackerStats();
    respond(true, stats, undefined);
  },

  /**
   * Get detailed model performance data.
   */
  "trackers.models": async ({ respond }) => {
    const tracker = getModelPerformanceTracker();
    const exported = tracker.export();

    // Convert to serializable format with summaries
    const models: Record<
      string,
      {
        modelId: string;
        overallSuccessRate: number;
        reliabilityScore: number;
        totalRequests: number;
        consecutiveFailures: number;
        lastRequestAt: number | null;
        avgLatencyMs: number;
        byQueryType: Record<string, { successRate: number; requests: number }>;
      }
    > = {};

    for (const [modelId, record] of Object.entries(exported)) {
      const byQueryType: Record<string, { successRate: number; requests: number }> = {};
      for (const [qt, metrics] of record.byQueryType) {
        byQueryType[qt] = {
          successRate: metrics.totalRequests > 0 ? metrics.successCount / metrics.totalRequests : 1,
          requests: metrics.totalRequests,
        };
      }

      models[modelId] = {
        modelId,
        overallSuccessRate: tracker.getOverallSuccessRate(modelId),
        reliabilityScore: tracker.getReliabilityScore(modelId),
        totalRequests: record.overall.totalRequests,
        consecutiveFailures: record.overall.consecutiveFailures,
        lastRequestAt: record.overall.lastRequestAt || null,
        avgLatencyMs: record.overall.avgLatencyMs,
        byQueryType,
      };
    }

    respond(true, { models }, undefined);
  },

  /**
   * Get detailed tool execution data.
   */
  "trackers.tools": async ({ respond }) => {
    const tracker = getToolExecutionTracker();
    const stats = tracker.getStats();
    const exported = tracker.export();

    // Convert to serializable format
    const tools: Record<
      string,
      {
        toolName: string;
        totalExecutions: number;
        successCount: number;
        failureCount: number;
        successRate: number;
        avgDurationMs: number;
        errorTypes: Record<string, number>;
      }
    > = {};

    for (const [toolName, metrics] of Object.entries(exported)) {
      tools[toolName] = {
        toolName,
        totalExecutions: metrics.totalExecutions,
        successCount: metrics.successCount,
        failureCount: metrics.failureCount,
        successRate:
          metrics.totalExecutions > 0 ? metrics.successCount / metrics.totalExecutions : 1,
        avgDurationMs: metrics.avgDurationMs,
        errorTypes: metrics.errorTypes,
      };
    }

    respond(true, { tools, summary: stats }, undefined);
  },

  /**
   * Get compaction quality events.
   */
  "trackers.compaction": async ({ respond }) => {
    const tracker = getCompactionQualityTracker();
    const stats = tracker.getStats();
    const events = tracker.export();

    // Return last 50 events for display
    const recentEvents = events.slice(-50).reverse();

    respond(true, { events: recentEvents, summary: stats }, undefined);
  },

  /**
   * Get memory search events.
   */
  "trackers.memory": async ({ respond }) => {
    const tracker = getMemorySearchTracker();
    const stats = tracker.getStats();
    const events = tracker.export();

    // Return last 50 events for display
    const recentEvents = events.slice(-50).reverse();

    respond(true, { events: recentEvents, summary: stats }, undefined);
  },
};
