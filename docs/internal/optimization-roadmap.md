# Moltbot Optimization Roadmap

> Generated: 2026-01-30
> Status: In Progress
> Last Updated: 2026-01-30

## Next Steps (Resume Here)

1. **Phase 4: Test Coverage** - Mostly complete. New tests created:
   - ✅ `src/infra/provider-usage.auth.ts` - 16 tests
   - ✅ `src/commands/oauth-flow.ts` - 10 tests
   - ✅ `src/infra/device-auth-store.ts` - 20 tests
   - ✅ `src/web/auth-store.ts` - 28 tests
   - Verified existing coverage: memory manager (22 tests), telegram/send (52 tests)
   - ⏳ Complex files remaining: ws-connection/message-handler.ts, discord/native-command.ts

2. **All deferred items complete!**
   - Phase 2.3: Memory search now returns `searchId` for ML feedback tracking
   - Phase 3.4: Device pairing now enforces MAX_PAIRED_DEVICES=50 limit

This document tracks optimizations, enhancements, and fixes identified during the comprehensive codebase review following the hardening work.

---

## Phase 1: Code Quality Fixes

### Status: Complete

| Task | File | Status | Issue | Priority |
|------|------|--------|-------|----------|
| 1.1 Remove console.log from session-memory hook | `src/hooks/bundled/session-memory/handler.ts` | ✅ DONE | 14 console.log/error calls should use subsystem logger | 🔴 HIGH |
| 1.2 Remove console.warn from soul-evil hook | `src/hooks/bundled/soul-evil/handler.ts` | ✅ DONE | 2 console.warn calls should use subsystem logger | 🔴 HIGH |
| 1.3 Remove console.error from command-logger hook | `src/hooks/bundled/command-logger/handler.ts` | ✅ DONE | 1 console.error call should use subsystem logger | 🔴 HIGH |

---

## Phase 2: ML Feedback Loop Integration

### Status: Complete

The ML trackers are recording data but not actively used for optimization decisions.

| Task | File | Status | Description | Priority |
|------|------|--------|-------------|----------|
| 2.1 Use tracker in model fallback ordering | `src/agents/model-fallback.ts` | ✅ DONE | Replace static config order with `tracker.getFallbackOrder()` | 🔴 HIGH |
| 2.2 Bias model selection by reliability | `src/auto-reply/reply/model-selection.ts` | ⏭️ SKIP | Covered by 2.1—this file handles name resolution, not runtime selection | 🟢 N/A |
| 2.3 Close memory search feedback loop | `src/memory/manager.ts` | ✅ DONE | Returns `searchId` from search(); usage detection via `markResultsUsed()` available | 🟠 MEDIUM |
| 2.4 Add token/cost tracking to model metrics | `src/agents/model-performance-tracker.ts` | ✅ DONE | Track input/output tokens and costs per model | 🟠 MEDIUM |
| 2.5 Add latency percentiles | `src/agents/model-performance-tracker.ts` | ✅ DONE | Added `getLatencyPercentiles()` + exported to Prometheus | 🟡 LOW |
| 2.6 Export tracker metrics to Prometheus | `src/infra/metrics-prometheus.ts` | ✅ DONE | Already exports moltbot_ml_model_*, moltbot_ml_tool_*, etc. | 🟠 MEDIUM |

---

## Phase 3: Resource Protection

### Status: Complete

| Task | File | Status | Issue | Priority |
|------|------|--------|-------|----------|
| 3.1 Add concurrency limit to port inspection | `src/infra/ports-inspect.ts` | ✅ DONE | Added `mapWithLimit` with SUBPROCESS_CONCURRENCY=4 | 🔴 HIGH |
| 3.2 Add max size to tool execution tracker | `src/agents/tool-execution-tracker.ts` | ✅ DONE | Added maxTools=200 config with LRU eviction | 🟡 LOW |
| 3.3 Add cleanup interval to memory search tracker | `src/agents/memory-search-tracker.ts` | ✅ DONE | Already has maxEvents=200 with trimming in recordSearch() | 🟡 LOW |
| 3.4 Add max device count to device pairing | `src/infra/device-pairing.ts` | ✅ DONE | Max 50 paired devices; repairs exempt from limit | 🟡 LOW |
| 3.5 Add concurrency limit to image cache cleanup | `src/media/image-ops.ts` | ⏭️ SKIP | Cache limited to 100 entries; fs.stat handled efficiently by libuv | 🟢 N/A |

---

## Phase 4: Test Coverage

### Status: In Progress

Critical files without adequate test coverage.

| Task | File | LOC | Status | Risk Level |
|------|------|-----|--------|------------|
| 4.1 Memory manager tests | `src/memory/manager.ts` | 2,262 | ✅ EXISTS | 🔴 CRITICAL |
| 4.2 WebSocket message handler tests | `src/gateway/server/ws-connection/message-handler.ts` | 941 | ⏳ COMPLEX | 🔴 CRITICAL |
| 4.3 Provider auth tests | `src/infra/provider-usage.auth.ts` | 244 | ✅ DONE | 🔴 CRITICAL |
| 4.4 OAuth flow tests | `src/commands/oauth-flow.ts` | 52 | ✅ DONE | 🔴 CRITICAL |
| 4.5 Telegram send tests | `src/telegram/send.ts` | 724 | ✅ EXISTS | 🟠 HIGH |
| 4.6 Discord native command tests | `src/discord/monitor/native-command.ts` | 875 | ⏳ COMPLEX | 🟠 HIGH |
| 4.7 WhatsApp auth store tests | `src/web/auth-store.ts` | 200+ | ✅ DONE | 🟠 HIGH |
| 4.8 Device auth store tests | `src/infra/device-auth-store.ts` | 150+ | ✅ DONE | 🟠 HIGH |

---

## Phase 5: Cache Enhancements

### Status: Complete

| Task | File | Status | Description | Priority |
|------|------|--------|-------------|----------|
| 5.1 Cache model catalog lookups | `src/agents/model-catalog.ts` | ✅ DONE | Already cached via singleton promise; multiple calls reuse cache | 🟡 LOW |
| 5.2 Cache API key resolution | `src/agents/model-auth.ts` | ✅ DONE | Key lookups cached with 30s TTL (10s for OAuth) | 🟡 LOW |

---

## Additional Ideas (To Investigate)

| Idea | Priority | Notes |
|------|----------|-------|
| Add request queue depth metrics | ✅ EXISTS | Already tracked via `moltbot_queue_depth` histogram |
| Add retry rate metrics per model | ✅ EXISTS | Derivable from `moltbot_ml_model_success_rate` (failure rate = 1 - success_rate) |
| Add budget alerts for cost tracking | ✅ EXISTS | `provider-quota-monitor.ts` emits alerts at 80%/95% thresholds |
| Document LanceDB query limits | ✅ DONE | Added JSDoc to `MemoryDB.search()` in memory-lancedb plugin |

---

## Changelog

| Date | Phase | Task | Status | Notes |
|------|-------|------|--------|-------|
| 2026-01-30 | Setup | Created optimization roadmap | ✅ Done | Initial document |
| 2026-01-30 | Phase 1 | 1.1-1.3 Console cleanup | ✅ Done | All bundled hooks now use subsystem logger |
| 2026-01-30 | Phase 2 | 2.1 ML tracker in model fallback | ✅ Done | `runWithModelFallback` now reorders candidates by reliability score |
| 2026-01-30 | Phase 3 | 3.1 Port inspection concurrency | ✅ Done | Limited subprocess spawning to 4 concurrent calls |
| 2026-01-30 | Phase 3 | 3.2 Tool tracker max size | ✅ Done | Added maxTools=200 with LRU eviction |
| 2026-01-30 | Phase 2 | 2.6 Prometheus metrics | ✅ Done | Verified already implemented |
| 2026-01-30 | Phase 5 | 5.1 Model catalog cache | ✅ Done | Verified already implemented |
| 2026-01-30 | Phase 3 | 3.3 Memory search tracker cleanup | ✅ Done | Verified already has maxEvents with trimming |
| 2026-01-30 | Phase 2 | 2.5 Latency percentiles | ✅ Done | Added getLatencyPercentiles() + Prometheus export |
| 2026-01-30 | Phase 2 | 2.4 Token/cost tracking | ✅ Done | Added TokenUsage tracking + Prometheus export |
| 2026-01-30 | Phase 5 | 5.2 API key caching | ✅ Done | Added TTL-based auth cache (30s API keys, 10s OAuth) |
| 2026-01-30 | Phase 4 | 4.3 Provider auth tests | ✅ Done | 16 tests covering ZAI/Minimax/Xiaomi/OAuth auth resolution |
| 2026-01-30 | Phase 4 | 4.4 OAuth flow tests | ✅ Done | 10 tests covering VPS-aware OAuth handlers (remote/local modes) |
| 2026-01-30 | Phase 4 | 4.8 Device auth store tests | ✅ Done | 20 tests covering store/load/clear operations, role normalization, error handling |
| 2026-01-30 | Phase 4 | 4.7 WhatsApp auth store tests | ✅ Done | 28 tests covering creds paths, backup restore, auth existence, identity reading |
| 2026-01-30 | Phase 4 | 4.5 Telegram send tests | ✅ Verified | Already has 52 tests across multiple files (send.*.test.ts) |
| 2026-01-30 | Phase 4 | 4.1 Memory manager tests | ✅ Verified | Already has 22 tests across 6 files (manager.*.test.ts) |
| 2026-01-30 | Additional | Document LanceDB query limits | ✅ Done | Added JSDoc to MemoryDB.search() with limit < 1000 guidance |
| 2026-01-30 | Phase 3 | 3.4 Max device count | ✅ Done | Added MAX_PAIRED_DEVICES=50 limit; repairs exempt |
| 2026-01-30 | Phase 2 | 2.3 Memory search feedback | ✅ Done | search() now returns searchId for ML tracking |

