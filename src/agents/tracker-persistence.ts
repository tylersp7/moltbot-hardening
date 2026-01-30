/**
 * Tracker persistence layer for ML feedback loops.
 * Persists tracker data to SQLite for survival across restarts.
 */

import fs from "node:fs/promises";
import path from "node:path";

import type { DatabaseSync } from "node:sqlite";

import { resolveStateDir } from "../config/paths.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { requireNodeSqlite } from "../memory/sqlite.js";

import { getCompactionQualityTracker, type CompactionEvent } from "./compaction-quality-tracker.js";
import { getMemorySearchTracker, type MemorySearchEvent } from "./memory-search-tracker.js";
import {
  getModelPerformanceTracker,
  type ModelPerformanceMetrics,
  type ModelPerformanceRecord,
  type QueryType,
} from "./model-performance-tracker.js";
import { getToolExecutionTracker, type ToolExecutionMetrics } from "./tool-execution-tracker.js";

const log = createSubsystemLogger("tracker-persistence");

const TRACKER_DB_FILENAME = "ml-trackers.db";
const TRACKER_TABLE = "tracker_data";

type TrackerName = "model-performance" | "tool-execution" | "compaction-quality" | "memory-search";

let db: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (db) return db;

  const stateDir = resolveStateDir();
  const dbPath = path.join(stateDir, TRACKER_DB_FILENAME);

  const sqlite = requireNodeSqlite();
  db = new sqlite.DatabaseSync(dbPath);

  // Ensure table exists
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TRACKER_TABLE} (
      name TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);

  return db;
}

/**
 * Save a single tracker's data to the database.
 */
function saveTracker(name: TrackerName, data: unknown): void {
  const start = Date.now();
  try {
    const database = getDb();
    const json = JSON.stringify(data);
    const now = Date.now();

    database
      .prepare(
        `INSERT OR REPLACE INTO ${TRACKER_TABLE} (name, data, updated_at)
         VALUES (?, ?, ?)`,
      )
      .run(name, json, now);

    const elapsed = Date.now() - start;
    log.debug(`saved tracker: ${name} (${json.length} bytes, ${elapsed}ms)`);
  } catch (err) {
    log.warn(`failed to save tracker ${name}: ${String(err)}`);
  }
}

/**
 * Load a single tracker's data from the database.
 */
function loadTracker<T>(name: TrackerName): T | null {
  const start = Date.now();
  try {
    const database = getDb();
    const row = database.prepare(`SELECT data FROM ${TRACKER_TABLE} WHERE name = ?`).get(name) as
      | { data: string }
      | undefined;

    if (!row) {
      log.debug(`loaded tracker: ${name} (not found, ${Date.now() - start}ms)`);
      return null;
    }

    const result = JSON.parse(row.data) as T;
    const elapsed = Date.now() - start;
    log.debug(`loaded tracker: ${name} (${row.data.length} bytes, ${elapsed}ms)`);
    return result;
  } catch (err) {
    log.warn(`failed to load tracker ${name}: ${String(err)}`);
    return null;
  }
}

/**
 * Save all tracker data to the database.
 * Call this periodically or on shutdown.
 */
export function saveAllTrackers(): void {
  const startTime = Date.now();
  log.debug("saving all trackers");

  // Model Performance Tracker
  const modelTracker = getModelPerformanceTracker();
  const modelData = modelTracker.export();
  // Convert Maps to plain objects for JSON serialization
  const modelDataSerialized: Record<
    string,
    Omit<ModelPerformanceRecord, "byQueryType"> & {
      byQueryType: Record<string, unknown>;
    }
  > = {};
  for (const [modelId, record] of Object.entries(modelData)) {
    modelDataSerialized[modelId] = {
      ...record,
      byQueryType: Object.fromEntries(record.byQueryType),
    };
  }
  saveTracker("model-performance", modelDataSerialized);

  // Tool Execution Tracker
  const toolTracker = getToolExecutionTracker();
  saveTracker("tool-execution", toolTracker.export());

  // Compaction Quality Tracker
  const compactionTracker = getCompactionQualityTracker();
  saveTracker("compaction-quality", compactionTracker.export());

  // Memory Search Tracker
  const memoryTracker = getMemorySearchTracker();
  saveTracker("memory-search", memoryTracker.export());

  const elapsedMs = Date.now() - startTime;
  log.info(`saved all trackers in ${elapsedMs}ms`);
}

/**
 * Load all tracker data from the database.
 * Call this on startup.
 */
export function loadAllTrackers(): void {
  const startTime = Date.now();
  log.debug("loading all trackers");

  // Model Performance Tracker
  const modelData = loadTracker<
    Record<
      string,
      Omit<ModelPerformanceRecord, "byQueryType"> & {
        byQueryType: Record<QueryType, ModelPerformanceMetrics>;
      }
    >
  >("model-performance");
  if (modelData) {
    const modelTracker = getModelPerformanceTracker();
    modelTracker.import(modelData);
    log.debug(`loaded model-performance: ${Object.keys(modelData).length} models`);
  }

  // Tool Execution Tracker
  const toolData = loadTracker<
    Record<
      string,
      Omit<ToolExecutionMetrics, "errorTypes"> & { errorTypes: Record<string, number> }
    >
  >("tool-execution");
  if (toolData) {
    const toolTracker = getToolExecutionTracker();
    toolTracker.import(toolData);
    log.debug(`loaded tool-execution: ${Object.keys(toolData).length} tools`);
  }

  // Compaction Quality Tracker
  const compactionData = loadTracker<CompactionEvent[]>("compaction-quality");
  if (compactionData) {
    const compactionTracker = getCompactionQualityTracker();
    compactionTracker.import(compactionData);
    log.debug(`loaded compaction-quality: ${compactionData.length} events`);
  }

  // Memory Search Tracker
  const memoryData = loadTracker<MemorySearchEvent[]>("memory-search");
  if (memoryData) {
    const memoryTracker = getMemorySearchTracker();
    memoryTracker.import(memoryData);
    log.debug(`loaded memory-search: ${memoryData.length} events`);
  }

  const elapsedMs = Date.now() - startTime;
  log.info(`loaded all trackers in ${elapsedMs}ms`);
}

/**
 * Close the database connection.
 * Call this on shutdown after saving.
 */
export function closeTrackerDb(): void {
  if (db) {
    try {
      db.close();
      db = null;
      log.debug("closed tracker database");
    } catch (err) {
      log.warn(`failed to close tracker database: ${String(err)}`);
    }
  }
}

/**
 * Delete the tracker database file.
 * Useful for testing or resetting tracker history.
 */
export async function deleteTrackerDb(): Promise<void> {
  closeTrackerDb();
  const stateDir = resolveStateDir();
  const dbPath = path.join(stateDir, TRACKER_DB_FILENAME);
  try {
    await fs.unlink(dbPath);
    log.info("deleted tracker database");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      log.warn(`failed to delete tracker database: ${String(err)}`);
    }
  }
}

/**
 * Get tracker statistics for display.
 */
export function getTrackerStats(): {
  modelPerformance: { models: number; totalQueries: number };
  toolExecution: { tools: number; totalExecutions: number };
  compactionQuality: { events: number };
  memorySearch: { events: number };
} {
  const modelTracker = getModelPerformanceTracker();
  const toolTracker = getToolExecutionTracker();
  const compactionTracker = getCompactionQualityTracker();
  const memoryTracker = getMemorySearchTracker();

  const modelExport = modelTracker.export();
  const toolStats = toolTracker.getStats();
  const compactionStats = compactionTracker.getStats();
  const memoryStats = memoryTracker.getStats();

  // Sum total queries across all models
  let totalQueries = 0;
  for (const record of Object.values(modelExport)) {
    totalQueries += record.overall.totalRequests;
  }

  return {
    modelPerformance: {
      models: Object.keys(modelExport).length,
      totalQueries,
    },
    toolExecution: {
      tools: Object.keys(toolTracker.export()).length,
      totalExecutions: toolStats.totalExecutions,
    },
    compactionQuality: {
      events: compactionStats.totalCompactions,
    },
    memorySearch: {
      events: memoryStats.totalSearches,
    },
  };
}
