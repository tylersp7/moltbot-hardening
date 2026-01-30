# Moltbot Codebase Health Review

> Generated: 2026-01-30
> Status: All Complete (25 implemented, 2 deferred)
> Last Updated: 2026-01-30

This document tracks findings from a comprehensive codebase health review covering dead code, testing optimization, cache management, ML feedback loops, and monitoring gaps.

---

## Executive Summary

| Category | Critical | High | Medium | Low |
|----------|----------|------|--------|-----|
| Dead code/unwired features | 1 | - | - | - |
| Cache/service gaps | - | 3 | 1 | - |
| ML feedback opportunities | - | 2 | 6 | 2 |
| Silent error handling | 1 | - | - | - |
| Test optimization | - | 3 | 2 | 3 |
| Monitoring gaps | - | 3 | 4 | - |

---

## Priority Tasks

### Task 1: Wire Tracker Persistence into Gateway Lifecycle
**Status**: ✅ Complete
**Priority**: 🔴 CRITICAL
**Impact**: ML feedback loops survive restarts

**Problem**: The ML feedback trackers (model-performance, tool-execution, memory-search, compaction-quality) are recording data but never persisted across restarts.

**Files**:
- `src/agents/tracker-persistence.ts` - Has `saveAllTrackers()`, `loadAllTrackers()`
- `src/gateway/server-startup.ts:43-47` - Now calls `loadAllTrackers()` on startup
- `src/gateway/server-close.ts:44-50` - Now calls `saveAllTrackers()` and `closeTrackerDb()` on shutdown

**Notes**: Commit `eeb967ceb` added ML feedback loop trackers. Persistence now wired into gateway lifecycle.

---

### Task 2: Fix Sticker Cleanup Timer Leak
**Status**: ✅ Complete
**Priority**: 🟠 HIGH
**Impact**: Clean shutdown, no orphaned timers

**Problem**: `server-maintenance.ts:151` creates a sticker cleanup interval that's assigned to `_stickerCleanupInterval` but never returned from the function, so it cannot be cleared on shutdown.

**Files**:
- `src/gateway/server-maintenance.ts:151` - Renamed to `stickerCleanupInterval`, added to return type and return statement
- `src/gateway/server.impl.ts:450` - Added to destructuring pattern
- `src/gateway/server.impl.ts:642` - Added to close handler params
- `src/gateway/server-close.ts:99` - Added `clearInterval(params.stickerCleanupInterval)`

---

### Task 3: Add Bounds to Unbounded Caches
**Status**: ✅ Complete
**Priority**: 🟠 HIGH
**Impact**: Prevent memory growth over time

**Problem**: Three caches lack size limits:

| Cache | Location | Current | Fix |
|-------|----------|---------|-----|
| Session manager | `pi-embedded-runner/session-manager-cache.ts:12-13` | ✅ `LruMap(500)` | Done |
| Presence accounts | `discord/monitor/presence-cache.ts:16` | ✅ `LruMap(100)` | Done |
| Prometheus metrics | `metrics-prometheus.ts:38` | ✅ `MAX_CARDINALITY_PER_METRIC=1000` | Done |

---

### Task 4: Apply ML Tracker to Image Model Fallback
**Status**: ✅ Complete
**Priority**: 🟠 HIGH
**Impact**: Better image inference reliability

**Problem**: `runWithImageModelFallback()` at `model-fallback.ts:320-389` doesn't use tracker data to reorder candidates, unlike `runWithModelFallback()`.

**Files**:
- `src/agents/model-fallback.ts:348-361` - Added tracker-based candidate reordering (same pattern as text models)

---

### Task 5: Add Logging to Critical Silent Catch Blocks
**Status**: ⏭️ Deferred (Needs Analysis)
**Priority**: 🟡 MEDIUM (downgraded)
**Impact**: Visibility into silent failures

**Problem**: 40+ catch blocks swallow errors silently.

**Analysis**: Upon review, most silent catches are appropriately silent:
- Cleanup/delete operations (orphaned data is acceptable)
- Best-effort shutdown cleanups (should not block other cleanups)
- Expected failure cases (file not found, JSON parse errors, etc.)
- ROLLBACK after exception (can fail if transaction already aborted)

**Recommendation**: Rather than blanket logging, audit each catch individually:
1. Identify catches where failures indicate real problems (not expected error paths)
2. Add debug-level logging only to those
3. Consider metrics instead of logs for high-frequency silent catches

**Priority Files** (for future audit):
| File | Silent Catches | Risk | Notes |
|------|----------------|------|-------|
| `src/memory/manager.ts` | 11 | Data loss | Most are cleanup - likely appropriate |
| `src/media/image-ops.ts` | 5 | File corruption | Review needed |
| `src/media/fetch.ts` | 2 | Network failures | Review needed |
| `src/gateway/server-close.ts` | 3 | Shutdown | Best-effort cleanup - appropriate |
| `src/browser/pw-session.ts` | 3 | Session failures | Review needed |

---

### Task 6: Optimize Memory Test Setup with Shared Fixtures
**Status**: ⏭️ Deferred (Low Impact)
**Priority**: 🟢 LOW (downgraded)
**Impact**: ~100-200ms faster test runs (revised estimate)

**Problem**: Memory tests do fs operations in `beforeEach` that could theoretically be shared.

**Analysis**: Upon review, actual test counts are lower than initially documented:
- `manager.batch.test.ts`: 4 tests (not 12)
- `manager.embedding-batches.test.ts`: 6 tests
- Each mkdtemp + mkdir + cleanup = ~10-20ms

Total potential savings: ~100-200ms (not 4-6 seconds). Tests require isolation since each writes unique content. The complexity of shared fixtures would outweigh the minimal savings.

**Recommendation**: No action needed. Current test setup is appropriate for the isolation requirements.

---

## Additional Findings (Future Work)

### ML Feedback Loop Enhancements

| Opportunity | Location | Description |
|-------------|----------|-------------|
| ~~Auth profile success tracking~~ | ~~`auth-profiles/order.ts`~~ | ✅ Added successCount + rate-based ordering |
| ~~Cache hit/miss tracking~~ | ~~`cache-trace.ts`~~ | ✅ Added getCacheTraceStats() for cache hit rate |
| ~~Tool error pattern learning~~ | ~~`tool-execution-tracker.ts`~~ | ✅ Added shouldAvoidTool() + getErrorPatternSummary() |
| ~~Memory search feedback~~ | ~~`memory/manager.ts`~~ | ✅ Added markMemoryResultsUsed/Ignored + recordMemorySearchFeedback |
| ~~Compaction optimization~~ | ~~`compaction-quality-tracker.ts`~~ | ✅ Added getSessionStats/predictSessionCompression/getSessionRecommendations |
| ~~Response quality signals~~ | ~~`model-performance-tracker.ts`~~ | ✅ Added ResponseQualitySignals + getQualitySignals/getQualityAdjustedScore |

### Monitoring Gaps

| Gap | Location | Description |
|-----|----------|-------------|
| ~~Tracker persistence metrics~~ | ~~`tracker-persistence.ts`~~ | ✅ Added timing metrics to save/load operations |
| ~~Health check blindspots~~ | ~~`commands/health.ts`~~ | ✅ Added subsystemIssues array to surface model/tool/channel failures |
| ~~Failure state alerts~~ | ~~`model-performance-tracker.ts`~~ | ✅ Added onAlert() + alert events for threshold crossing |
| ~~Media cleanup visibility~~ | ~~`server-maintenance.ts`~~ | ✅ Added cleanup stats return + logging |

### Test Infrastructure

| Issue | Location | Description |
|-------|----------|-------------|
| ~~Missing e2e timeout config~~ | ~~`vitest.e2e.config.ts`~~ | ✅ Added testTimeout/hookTimeout settings |
| ~~Temp session file leak~~ | ~~`telegram/bot.test.ts`~~ | ✅ Session files now cleaned up |
| ~~Gateway test serialization~~ | ~~`scripts/test-parallel.mjs`~~ | ✅ Now runs in parallel with extensions |

### Deprecated Code to Clean Up

| Item | Location | Notes |
|------|----------|-------|
| ~~`skipProviders`~~ | ~~`commands/onboard-types.ts:86`~~ | ✅ Removed |
| `deepgram` (standalone) | `config/types.tools.ts:56` | ⚠️ Deprecated with warning |
| `messages.messagePrefix` | `config/types.messages.ts:53` | ⚠️ Deprecated with warning |
| ~~`buildMessageWithAttachments`~~ | ~~`gateway/chat-attachments.ts`~~ | ✅ Removed |

---

## Changelog

| Date | Task | Status | Notes |
|------|------|--------|-------|
| 2026-01-30 | Initial review | ✅ Complete | Identified 6 priority tasks + additional findings |
| 2026-01-30 | Task 1: Tracker persistence | ✅ Complete | Wired loadAllTrackers/saveAllTrackers into gateway lifecycle |
| 2026-01-30 | Task 2: Sticker cleanup timer | ✅ Complete | Added stickerCleanupInterval to return + close handler |
| 2026-01-30 | Task 3: Unbounded caches | ✅ Complete | Added LRU limits to session manager, presence, and Prometheus caches |
| 2026-01-30 | Task 4: Image model fallback | ✅ Complete | Applied ML tracker reordering to image model candidates |
| 2026-01-30 | Task 5: Silent catch blocks | ⏭️ Deferred | Analysis showed most catches are appropriately silent |
| 2026-01-30 | Task 6: Test fixtures | ⏭️ Deferred | Low impact (~100-200ms savings) - not worth complexity |
| 2026-01-30 | Task 7: Tracker persistence timing | ✅ Complete | Added timing metrics to saveAllTrackers |
| 2026-01-30 | Task 8: Cache hit/miss tracking | ✅ Complete | Added getCacheTraceStats() for cache hit rate |
| 2026-01-30 | Task 9: Media cleanup visibility | ✅ Complete | Added cleanup stats return + logging |
| 2026-01-30 | Task 10: E2E test timeouts | ✅ Complete | Added testTimeout/hookTimeout to vitest.e2e.config.ts |
| 2026-01-30 | Task 11: Telegram test cleanup | ✅ Complete | Added afterAll to clean temp session file |
| 2026-01-30 | Task 12: Remove skipProviders | ✅ Complete | Removed deprecated alias from onboarding |
| 2026-01-30 | Task 13: Deprecate deepgram config | ✅ Complete | Added deprecation warning, updated tests to new format |
| 2026-01-30 | Task 14: Deprecate messages.messagePrefix | ✅ Complete | Added deprecation warning in resolveMessagePrefix |
| 2026-01-30 | Task 15: Remove buildMessageWithAttachments | ✅ Complete | Removed deprecated function and tests |
| 2026-01-30 | Task 16: Auth profile success tracking | ✅ Complete | Added successCount to ProfileUsageStats, rate-based ordering |
| 2026-01-30 | Task 17: Tool error pattern learning | ✅ Complete | Added shouldAvoidTool() + getErrorPatternSummary() |
| 2026-01-30 | Task 18: Memory search feedback | ✅ Complete | Added markMemoryResultsUsed/Ignored + recordMemorySearchFeedback |
| 2026-01-30 | Task 19: Compaction optimization learning | ✅ Complete | Added getSessionStats, predictSessionCompression, getSessionRecommendations |
| 2026-01-30 | Task 20: Response quality signals | ✅ Complete | Added ResponseQualitySignals type + getQualitySignals/getQualityAdjustedScore methods |
| 2026-01-30 | Task 21: Fix health check blindspots | ✅ Complete | Added subsystemIssues to HealthSummary with model/tool/channel failure detection |
| 2026-01-30 | Task 22: Add failure state alerts | ✅ Complete | Added onAlert callbacks + failure_state_entered/recovered events to both trackers |
| 2026-01-30 | Task 23: Parallelize gateway tests | ✅ Complete | Removed gateway serialization; now runs in parallel on high-memory systems |
| 2026-01-30 | Task 24: shouldAvoidTool tests | ✅ Complete | Added test coverage for shouldAvoidTool() method |
| 2026-01-30 | Task 25: Alert logging integration | ✅ Complete | Wired onAlert callbacks to gateway startup for failure state logging |
| 2026-01-30 | Task 26: Cache stats in health | ✅ Complete | Added getCacheTraceStats() to health command output |
| 2026-01-30 | Task 27: Memory feedback infra | ✅ Complete | Memory feedback methods ready for use (markMemoryResultsUsed/Ignored) |

