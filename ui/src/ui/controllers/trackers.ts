import type { GatewayBrowserClient } from "../gateway";

export type TrackerStats = {
  modelPerformance: { models: number; totalQueries: number };
  toolExecution: { tools: number; totalExecutions: number };
  compactionQuality: { events: number };
  memorySearch: { events: number };
};

export type ModelTrackerEntry = {
  modelId: string;
  overallSuccessRate: number;
  reliabilityScore: number;
  totalRequests: number;
  consecutiveFailures: number;
  lastRequestAt: number | null;
  avgLatencyMs: number;
  byQueryType: Record<string, { successRate: number; requests: number }>;
};

export type ToolTrackerEntry = {
  toolName: string;
  totalExecutions: number;
  successCount: number;
  failureCount: number;
  successRate: number;
  avgDurationMs: number;
  errorTypes: Record<string, number>;
};

export type CompactionEvent = {
  sessionId: string;
  originalTokens: number;
  compactedTokens: number;
  compressionRatio: number;
  timestamp: number;
};

export type MemorySearchEvent = {
  query: string;
  resultsCount: number;
  topScore: number;
  durationMs: number;
  timestamp: number;
};

export type TrackersState = {
  client: GatewayBrowserClient | null;
  connected: boolean;
  trackersLoading: boolean;
  trackersError: string | null;
  trackersStats: TrackerStats | null;
  trackersModels: Record<string, ModelTrackerEntry>;
  trackersTools: Record<string, ToolTrackerEntry>;
  trackersCompactionEvents: CompactionEvent[];
  trackersMemoryEvents: MemorySearchEvent[];
  trackersActiveSection: "overview" | "models" | "tools" | "compaction" | "memory";
};

export async function loadTrackers(state: TrackersState): Promise<void> {
  if (!state.client || !state.connected) return;
  if (state.trackersLoading) return;

  state.trackersLoading = true;
  state.trackersError = null;

  try {
    // Load summary stats
    const statsRes = (await state.client.request("trackers.stats", {})) as TrackerStats;
    state.trackersStats = statsRes;

    // Load detailed data based on active section
    await loadTrackerSection(state, state.trackersActiveSection);
  } catch (err) {
    state.trackersError = String(err);
  } finally {
    state.trackersLoading = false;
  }
}

export async function loadTrackerSection(
  state: TrackersState,
  section: TrackersState["trackersActiveSection"],
): Promise<void> {
  if (!state.client || !state.connected) return;

  try {
    switch (section) {
      case "models": {
        const res = (await state.client.request("trackers.models", {})) as {
          models: Record<string, ModelTrackerEntry>;
        };
        state.trackersModels = res.models;
        break;
      }
      case "tools": {
        const res = (await state.client.request("trackers.tools", {})) as {
          tools: Record<string, ToolTrackerEntry>;
        };
        state.trackersTools = res.tools;
        break;
      }
      case "compaction": {
        const res = (await state.client.request("trackers.compaction", {})) as {
          events: CompactionEvent[];
        };
        state.trackersCompactionEvents = res.events;
        break;
      }
      case "memory": {
        const res = (await state.client.request("trackers.memory", {})) as {
          events: MemorySearchEvent[];
        };
        state.trackersMemoryEvents = res.events;
        break;
      }
      default:
        break;
    }
  } catch (err) {
    state.trackersError = String(err);
  }
}
