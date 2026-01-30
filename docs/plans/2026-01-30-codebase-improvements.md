# Codebase Improvements Plan

**Created:** 2026-01-30
**Status:** In Progress

## Overview

Comprehensive analysis of moltbot codebase identified gaps in observability, caching, testing, automation, and ML feedback loops. This document tracks implementation progress.

---

## Phase 1: Observability

### 1.1 Prometheus Metrics Endpoint
- **Status:** ✅ Complete
- **Location:** `src/infra/metrics-prometheus.ts`
- **Description:** Built-in `/metrics` endpoint exposing:
  - `moltbot_tokens_total` - Token usage by provider/model/channel/type
  - `moltbot_cost_usd_total` - Cost tracking by provider/model
  - `moltbot_llm_duration_ms` - LLM latency histogram
  - `moltbot_webhook_received_total`, `moltbot_webhook_processed_total` - Webhook metrics
  - `moltbot_messages_queued_total`, `moltbot_messages_processed_total` - Message processing
  - `moltbot_message_duration_ms`, `moltbot_webhook_duration_ms` - Duration histograms
  - `moltbot_queue_depth` - Queue depth histogram
  - `moltbot_session_state_transitions_total`, `moltbot_session_stuck_total` - Session metrics
  - `moltbot_lane_enqueue_total`, `moltbot_lane_dequeue_total`, `moltbot_lane_wait_ms` - Lane metrics
  - `moltbot_run_attempts_total` - Run attempt tracking
  - `moltbot_uptime_seconds` - Gateway uptime gauge
- **Files created/modified:**
  - `src/infra/metrics-prometheus.ts` - Metrics registry and handler
  - `src/infra/metrics-prometheus.test.ts` - Test suite (6 tests)
  - `src/gateway/server-http.ts` - Added metrics endpoint handler
  - `src/gateway/server.impl.ts` - Added startup/shutdown calls

### 1.2 OpenTelemetry Tracing
- **Status:** ⏳ Pending
- **Location:** All async paths
- **Description:** Add span/trace correlation across:
  - Channel → Agent → Memory Search → LLM → Outbound
- **Files to modify:**
  - `src/gateway/server.impl.ts`
  - `src/agents/` (orchestration)
  - `src/memory/manager.ts`
  - `src/infra/outbound/deliver.ts`

### 1.3 Provider Quota Monitoring + Alerts
- **Status:** ✅ Complete
- **Location:** `src/infra/provider-quota-monitor.ts`
- **Description:**
  - Scheduled quota check task running hourly by default
  - Alerts on 80% (warn) and 95% (critical) usage thresholds
  - Emits `quota.alert` diagnostic events tracked in Prometheus metrics
  - `formatQuotaAlerts()` for visual display with emoji indicators
  - `getProviderQuotaStatus()` for per-provider status lookup
- **Files created/modified:**
  - `src/infra/provider-quota-monitor.ts` - Quota monitor implementation
  - `src/infra/provider-quota-monitor.test.ts` - Test suite (19 tests)
  - `src/infra/diagnostic-events.ts` - Added `DiagnosticQuotaAlertEvent` type
  - `src/infra/metrics-prometheus.ts` - Added `moltbot_quota_alerts_total` counter
  - `src/gateway/server.impl.ts` - Added startup/shutdown integration

### 1.4 Cache Trace Analysis
- **Status:** ✅ Complete
- **Location:** `src/agents/cache-trace-analyzer.ts`
- **Description:**
  - Analyzes cache-trace.jsonl files for prompt caching effectiveness
  - Calculates message cache hit/miss rates from fingerprint deduplication
  - Calculates system prompt cache hit/miss rates from digest repetition
  - Provides per-provider breakdown of cache effectiveness
  - `getCacheEffectivenessIndicator()` for quick status display
  - `formatCacheAnalysisSummary()` for detailed human-readable output
- **Files created:**
  - `src/agents/cache-trace-analyzer.ts` - Analyzer implementation
  - `src/agents/cache-trace-analyzer.test.ts` - Test suite (11 tests)

---

## Phase 2: Automation

### 2.1 Incremental Memory Indexing
- **Status:** ⏳ Pending
- **Location:** `src/memory/manager.ts`
- **Description:**
  - Connect chokidar file watcher
  - Track file changes with hashes
  - Re-index only changed files
- **Files to modify:**
  - `src/memory/manager.ts`

### 2.2 Scheduled Media Cleanup
- **Status:** ✅ Complete
- **Location:** `src/gateway/server-maintenance.ts`
- **Description:**
  - `cleanOldMedia()` now runs on a schedule (every 5 minutes)
  - Integrated with gateway maintenance timers
  - Uses 10-minute TTL (more generous than the reactive 2-minute cleanup)
  - Logs cleanup errors via dedicated media logger
- **Files modified:**
  - `src/gateway/server-maintenance.ts` - Added media cleanup interval
  - `src/gateway/server.impl.ts` - Added logMedia logger, wired up mediaCleanup
  - `src/gateway/server-close.ts` - Added mediaCleanup to shutdown handler

### 2.3 Auto-Apply Safe Migrations
- **Status:** ✅ Complete
- **Location:** `src/gateway/server.impl.ts`
- **Description:**
  - Auto-detect pending migrations at startup
  - Apply safe migrations without user intervention (sessions, agent dirs, WhatsApp auth)
  - Log applied migrations via subsystem logger
- **Files modified:**
  - `src/gateway/server.impl.ts` - Added `autoMigrateLegacyState` import and call during startup
- **Notes:**
  - Uses existing `autoMigrateLegacyState()` which already has re-run guard (`autoMigrateChecked`)
  - Runs after config loading/plugin auto-enable but before security audit

### 2.4 Continuous Security Audit Mode
- **Status:** ✅ Complete
- **Location:** `src/gateway/server-reload-handlers.ts`
- **Description:**
  - Run audit on config changes (after every hot reload)
  - Auto-alert user to new security issues via gateway logs
  - Baseline audit at gateway startup for comparison
  - Only logs new/escalated findings (warn/critical)
- **Files modified:**
  - `src/gateway/server-reload-handlers.ts` - Added security audit after hot reload
  - `src/gateway/server.impl.ts` - Added security logger, audit report holder, baseline audit

---

## Phase 3: Caching Enhancements

### 3.1 Auth Profile Resolution Cache
- **Status:** ✅ Complete
- **Location:** `src/agents/auth-profiles/order.ts`
- **Description:**
  - Cache config-derived profile lookups (configuredOrder, explicitProfiles) per provider
  - Invalidate on config change via config hash comparison
  - Simple LRU eviction at 50 entries
- **Files modified:**
  - `src/agents/auth-profiles/order.ts` - Added profileListCache with config hash key

### 3.2 Image Optimization Disk Cache
- **Status:** ✅ Complete
- **Location:** `src/media/image-ops.ts`
- **Description:**
  - Disk cache at `~/.moltbot/cache/images/` with content hash + maxBytes key
  - 1-hour TTL (longer than media file TTL since optimized images are reusable)
  - LRU eviction at 100 entries (deletes oldest 10% when full)
  - `cleanImageCache()` for manual cleanup, `__resetImageCacheForTest()` for tests
- **Files modified:**
  - `src/media/image-ops.ts` - Added cache functions and integrated with optimizeImageToPng

### 3.3 Tool Schema Compilation Cache
- **Status:** ✅ Complete
- **Location:** `src/agents/pi-tools.schema.ts`
- **Description:**
  - WeakMap cache keyed on tool objects (automatic cleanup on GC)
  - Caches normalized tool schemas per input tool
  - Avoids repeated schema transformation for same tool objects
- **Files modified:**
  - `src/agents/pi-tools.schema.ts` - Added normalizedToolCache WeakMap and cache lookup/store

### 3.4 Channel Directory ETag Caching
- **Status:** ✅ Complete
- **Location:** `src/infra/outbound/directory-cache.ts`
- **Description:**
  - Added `computeEtag()` using SHA256 hash of JSON content
  - Added `getEtag(key, cfg)` to retrieve cached entry's ETag
  - Added `setIfChanged(key, value, cfg)` for conditional updates
  - `setIfChanged` returns false if ETag matches (no actual change)
  - Enables callers to skip UI updates when data hasn't changed
- **Files modified:**
  - `src/infra/outbound/directory-cache.ts` - Added ETag computation and conditional update methods

---

## Phase 4: ML/LLM Feedback Loops

### 4.1 Error-Driven Model Selection
- **Status:** ⏳ Pending
- **Location:** `src/agents/opencode-zen-models.ts`
- **Description:**
  - Track error rates per model per query type
  - Adjust fallback priority dynamically
- **Files to modify:**
  - `src/agents/opencode-zen-models.ts`
  - New: `src/agents/model-performance-tracker.ts`

### 4.2 Tool Execution Success Tracking
- **Status:** ⏳ Pending
- **Location:** `src/agents/` (tool execution)
- **Description:**
  - Record tool success/failure rates
  - Influence tool proposal frequency
- **Files to modify:**
  - `src/agents/bash-tools/`
  - New: `src/agents/tool-feedback.ts`

### 4.3 Compaction Quality Measurement
- **Status:** ⏳ Pending
- **Location:** `src/agents/compaction.ts`
- **Description:**
  - Track compression effectiveness (original vs summary tokens)
  - Measure subsequent model performance
- **Files to modify:**
  - `src/agents/compaction.ts`

### 4.4 Memory Search Relevance Feedback
- **Status:** ⏳ Pending
- **Location:** `src/memory/manager.ts`
- **Description:**
  - Track which results were used/cited by model
  - Incorporate into ranking refinement
- **Files to modify:**
  - `src/memory/manager.ts`
  - `src/memory/manager-search.ts`

---

## Phase 5: Testing Coverage

### 5.1 Gateway Bootstrap Tests
- **Status:** ⏳ Pending
- **Location:** `src/gateway/server.impl.ts`
- **Description:**
  - Auth token generation tests
  - Security check tests
  - WebSocket message routing tests
- **Files to create:**
  - `src/gateway/server.impl.bootstrap.test.ts`

### 5.2 Heartbeat Delivery Tests
- **Status:** ⏳ Pending
- **Location:** `src/infra/heartbeat-runner.ts`
- **Description:**
  - Offline client handling
  - Retry behavior
  - Rate limiting tests
- **Files to create:**
  - `src/infra/heartbeat-runner.delivery.test.ts`

### 5.3 Memory Search Edge Case Tests
- **Status:** ⏳ Pending
- **Location:** `src/memory/manager.ts`
- **Description:**
  - Concurrent batch requests
  - Chunk boundary handling
  - Hybrid search merging
- **Files to create:**
  - `src/memory/manager.edge-cases.test.ts`

### 5.4 Outbound Pipeline Tests
- **Status:** ⏳ Pending
- **Location:** `src/infra/outbound/message-action-runner.ts`
- **Description:**
  - Media optimization under memory pressure
  - Message threading guarantees
  - Rate limit backoff
- **Files to create:**
  - `src/infra/outbound/message-action-runner.stress.test.ts`

---

## Progress Log

| Date | Item | Status | Notes |
|------|------|--------|-------|
| 2026-01-30 | Document created | ✅ | Initial analysis complete |
| 2026-01-30 | 1.1 Prometheus metrics endpoint | ✅ | Built-in /metrics with counters/histograms |
| 2026-01-30 | 1.3 Provider quota monitoring | ✅ | Hourly checks with 80%/95% thresholds |
| 2026-01-30 | 1.4 Cache trace analysis | ✅ | Fingerprint-based hit/miss calculation |
| 2026-01-30 | 2.2 Scheduled media cleanup | ✅ | 5-min interval with 10-min TTL |
| 2026-01-30 | 2.3 Auto-apply safe migrations | ✅ | Runs autoMigrateLegacyState at gateway startup |
| 2026-01-30 | 2.4 Continuous security audit | ✅ | Audit after hot reload, logs new findings |
| 2026-01-30 | 3.1 Auth profile resolution cache | ✅ | Config-derived lookups cached per provider |
| 2026-01-30 | 3.2 Image optimization disk cache | ✅ | Content hash key, 1hr TTL, LRU eviction |
| 2026-01-30 | 3.3 Tool schema compilation cache | ✅ | WeakMap cache for normalized tool schemas |
| 2026-01-30 | 3.4 Channel directory ETag caching | ✅ | SHA256 ETag with setIfChanged method |

---

## Ideas Added During Implementation

*(New ideas discovered while implementing will be added here)*

