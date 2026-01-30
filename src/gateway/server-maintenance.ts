import type { HealthSummary } from "../commands/health.js";
import { cleanImageCache } from "../media/image-ops.js";
import { cleanOldMedia } from "../media/store.js";
import { cleanExpiredStickers } from "../telegram/sticker-cache.js";
import { abortChatRunById, type ChatAbortControllerEntry } from "./chat-abort.js";
import { setBroadcastHealthUpdate } from "./server/health-state.js";
import type { GatewayWsClient } from "./server/ws-types.js";
import type { ChatRunEntry } from "./server-chat.js";
import {
  DEDUPE_MAX,
  DEDUPE_TTL_MS,
  HEALTH_REFRESH_INTERVAL_MS,
  TICK_INTERVAL_MS,
  WS_IDLE_TIMEOUT_MS,
  WS_PING_INTERVAL_MS,
} from "./server-constants.js";
import type { DedupeEntry } from "./server-shared.js";
import { formatError } from "./server-utils.js";

// Media cleanup interval: run every 5 minutes
const MEDIA_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
// Default media TTL: 10 minutes (more generous than the 2-minute reactive cleanup)
const MEDIA_CLEANUP_TTL_MS = 10 * 60 * 1000;

export function startGatewayMaintenanceTimers(params: {
  broadcast: (
    event: string,
    payload: unknown,
    opts?: {
      dropIfSlow?: boolean;
      stateVersion?: { presence?: number; health?: number };
    },
  ) => void;
  nodeSendToAllSubscribed: (event: string, payload: unknown) => void;
  getPresenceVersion: () => number;
  getHealthVersion: () => number;
  refreshGatewayHealthSnapshot: (opts?: { probe?: boolean }) => Promise<HealthSummary>;
  logHealth: { error: (msg: string) => void };
  dedupe: Map<string, DedupeEntry>;
  chatAbortControllers: Map<string, ChatAbortControllerEntry>;
  chatRunState: { abortedRuns: Map<string, number> };
  chatRunBuffers: Map<string, string>;
  chatDeltaSentAt: Map<string, number>;
  removeChatRun: (
    sessionId: string,
    clientRunId: string,
    sessionKey?: string,
  ) => ChatRunEntry | undefined;
  agentRunSeq: Map<string, number>;
  nodeSendToSession: (sessionKey: string, event: string, payload: unknown) => void;
  logMedia?: { debug: (msg: string) => void; warn: (msg: string) => void };
  logWs?: { debug: (msg: string) => void; warn: (msg: string) => void };
  mediaCleanupTtlMs?: number;
  /** WebSocket clients for ping/pong idle timeout */
  wsClients?: Set<GatewayWsClient>;
}): {
  tickInterval: ReturnType<typeof setInterval>;
  healthInterval: ReturnType<typeof setInterval>;
  dedupeCleanup: ReturnType<typeof setInterval>;
  mediaCleanup: ReturnType<typeof setInterval>;
  wsPingInterval?: ReturnType<typeof setInterval>;
  stickerCleanupInterval: ReturnType<typeof setInterval>;
} {
  setBroadcastHealthUpdate((snap: HealthSummary) => {
    params.broadcast("health", snap, {
      stateVersion: {
        presence: params.getPresenceVersion(),
        health: params.getHealthVersion(),
      },
    });
    params.nodeSendToAllSubscribed("health", snap);
  });

  // periodic keepalive
  const tickInterval = setInterval(() => {
    const payload = { ts: Date.now() };
    params.broadcast("tick", payload, { dropIfSlow: true });
    params.nodeSendToAllSubscribed("tick", payload);
  }, TICK_INTERVAL_MS);

  // periodic health refresh to keep cached snapshot warm
  const healthInterval = setInterval(() => {
    void params
      .refreshGatewayHealthSnapshot({ probe: true })
      .catch((err) => params.logHealth.error(`refresh failed: ${formatError(err)}`));
  }, HEALTH_REFRESH_INTERVAL_MS);

  // Prime cache so first client gets a snapshot without waiting.
  void params
    .refreshGatewayHealthSnapshot({ probe: true })
    .catch((err) => params.logHealth.error(`initial refresh failed: ${formatError(err)}`));

  // dedupe cache cleanup
  const dedupeCleanup = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of params.dedupe) {
      if (now - v.ts > DEDUPE_TTL_MS) params.dedupe.delete(k);
    }
    if (params.dedupe.size > DEDUPE_MAX) {
      const entries = [...params.dedupe.entries()].sort((a, b) => a[1].ts - b[1].ts);
      for (let i = 0; i < params.dedupe.size - DEDUPE_MAX; i++) {
        params.dedupe.delete(entries[i][0]);
      }
    }

    for (const [runId, entry] of params.chatAbortControllers) {
      if (now <= entry.expiresAtMs) continue;
      abortChatRunById(
        {
          chatAbortControllers: params.chatAbortControllers,
          chatRunBuffers: params.chatRunBuffers,
          chatDeltaSentAt: params.chatDeltaSentAt,
          chatAbortedRuns: params.chatRunState.abortedRuns,
          removeChatRun: params.removeChatRun,
          agentRunSeq: params.agentRunSeq,
          broadcast: params.broadcast,
          nodeSendToSession: params.nodeSendToSession,
        },
        { runId, sessionKey: entry.sessionKey, stopReason: "timeout" },
      );
    }

    const ABORTED_RUN_TTL_MS = 60 * 60_000;
    for (const [runId, abortedAt] of params.chatRunState.abortedRuns) {
      if (now - abortedAt <= ABORTED_RUN_TTL_MS) continue;
      params.chatRunState.abortedRuns.delete(runId);
      params.chatRunBuffers.delete(runId);
      params.chatDeltaSentAt.delete(runId);
    }
  }, 60_000);

  // Media file cleanup (includes image optimization cache)
  const mediaTtl = params.mediaCleanupTtlMs ?? MEDIA_CLEANUP_TTL_MS;
  const logCleanupStats = (label: string, stats: { filesDeleted: number; bytesFreed: number }) => {
    if (stats.filesDeleted > 0) {
      const kb = Math.round(stats.bytesFreed / 1024);
      params.logMedia?.debug(`${label}: removed ${stats.filesDeleted} files (${kb} KB freed)`);
    }
  };
  const mediaCleanup = setInterval(() => {
    void cleanOldMedia(mediaTtl)
      .then((s) => logCleanupStats("media cleanup", s))
      .catch((err) => {
        params.logMedia?.warn(`media cleanup failed: ${formatError(err)}`);
      });
    void cleanImageCache()
      .then((s) => logCleanupStats("image cache cleanup", s))
      .catch((err) => {
        params.logMedia?.warn(`image cache cleanup failed: ${formatError(err)}`);
      });
  }, MEDIA_CLEANUP_INTERVAL_MS);

  // Run initial media cleanup
  void cleanOldMedia(mediaTtl)
    .then((s) => logCleanupStats("initial media cleanup", s))
    .catch((err) => {
      params.logMedia?.warn(`initial media cleanup failed: ${formatError(err)}`);
    });
  void cleanImageCache()
    .then((s) => logCleanupStats("initial image cache cleanup", s))
    .catch((err) => {
      params.logMedia?.warn(`initial image cache cleanup failed: ${formatError(err)}`);
    });

  // Sticker cache cleanup (30-day TTL)
  const stickerCleanupInterval = setInterval(
    () => {
      try {
        const removed = cleanExpiredStickers();
        if (removed > 0) {
          params.logMedia?.debug(`sticker cache cleanup: removed ${removed} expired entries`);
        }
      } catch (err) {
        params.logMedia?.warn(`sticker cache cleanup failed: ${formatError(err)}`);
      }
    },
    60 * 60 * 1000,
  ); // Run hourly

  // WebSocket ping/pong for idle timeout detection
  let wsPingInterval: ReturnType<typeof setInterval> | undefined;
  if (params.wsClients) {
    const clients = params.wsClients;
    wsPingInterval = setInterval(() => {
      const now = Date.now();
      for (const client of clients) {
        // Initialize lastPongAt on first ping if not set
        if (client.lastPongAt === undefined) {
          client.lastPongAt = now;
        }
        // Check for idle timeout
        const idleMs = now - client.lastPongAt;
        if (idleMs > WS_IDLE_TIMEOUT_MS) {
          params.logWs?.warn(
            `closing idle WebSocket: conn=${client.connId} idle=${Math.round(idleMs / 1000)}s`,
          );
          try {
            client.socket.close(1000, "idle timeout");
          } catch {
            // Ignore close errors
          }
          continue;
        }
        // Send ping
        try {
          client.socket.ping();
        } catch {
          // Ignore ping errors - socket will close naturally
        }
      }
    }, WS_PING_INTERVAL_MS);
  }

  // Run initial sticker cleanup
  try {
    cleanExpiredStickers();
  } catch {
    // Ignore initial cleanup errors
  }

  return {
    tickInterval,
    healthInterval,
    dedupeCleanup,
    mediaCleanup,
    wsPingInterval,
    stickerCleanupInterval,
  };
}
