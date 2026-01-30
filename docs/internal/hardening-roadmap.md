# Moltbot Hardening Roadmap

> Generated: 2026-01-30
> Status: In Progress

This document tracks security hardening, performance optimizations, and reliability improvements identified during the codebase review.

---

## Database & Caching Architecture Recommendations

### Current State
- **SQLite**: Already used for memory/vector search (`src/memory/`)
- **In-Memory**: All ML feedback trackers, caches (presence, stickers, sent messages)
- **File-based**: Session data, config, sticker cache JSON

### Recommended Architecture

| Component | Current | Recommended | Rationale |
|-----------|---------|-------------|-----------|
| ML Feedback Trackers | In-memory (lost on restart) | **SQLite** | Lightweight, no external deps, already in stack |
| Session Transcripts | JSONL files | Keep as-is | Works well, good for streaming writes |
| Discord Presence Cache | Unbounded Map | **Redis** (optional) or LRU Map | Fast TTL eviction, shared across instances |
| Rate Limiting | In-memory | **Redis** (if multi-instance) | Shared state for distributed deployments |
| Hot Config Cache | File reload | **Redis** (optional) | Fast config propagation in clusters |

### When to Add Redis
- Multi-instance gateway deployments
- Need for distributed rate limiting
- Shared session state across nodes
- Sub-millisecond cache access requirements

### When to Add Postgres
- Multi-tenant deployments with user isolation
- Complex querying of historical data
- Need for ACID transactions across tables
- Audit logging with complex retention policies

**For single-instance VPS deployment: SQLite is sufficient for persistence.**

---

## Phase 1: ML Feedback Tracker Integration

### Status: Complete

All 4 ML feedback trackers are **100% integrated** with production code. Persistence and Prometheus metrics export complete.

| Task | File | Status | Notes |
|------|------|--------|-------|
| 1.1 Model Performance Tracking | `src/agents/pi-embedded-runner/run/attempt.ts` | ✅ DONE | Wire `recordSuccess`/`recordFailure` |
| 1.2 Tool Execution Tracking | `src/agents/pi-embedded-subscribe.handlers.tools.ts` | ✅ DONE | Wire `startExecution`/`recordSuccess`/`recordFailure` |
| 1.3 Compaction Quality Tracking | `src/agents/pi-embedded-runner/compact.ts` | ✅ DONE | Wire `recordCompaction` |
| 1.4 Memory Search Tracking | `src/memory/manager.ts` | ✅ DONE | Wire `recordSearch` in `MemoryIndexManager.search()` |
| 1.5 Tracker Persistence Layer | `src/agents/tracker-persistence.ts` | ✅ DONE | SQLite-based `saveAllTrackers()`/`loadAllTrackers()` |
| 1.6 Tracker Metrics Export | `src/infra/metrics-prometheus.ts` | ✅ DONE | `moltbot_ml_*` metrics on `/metrics` endpoint |

---

## Phase 2: Memory Leak Fixes

### Status: Complete

Unbounded caches that grow indefinitely in long-running processes.

| Task | File | Status | Issue | Fix |
|------|------|--------|-------|-----|
| 2.1 Discord Presence Cache | `src/discord/monitor/presence-cache.ts` | ✅ DONE | No size limit | Add LRU eviction (10k limit) |
| 2.2 Memory INDEX_CACHE | `src/memory/manager.ts:116` | ✅ DONE | Global unbounded Map | Wrap with LRU (100 entries) |
| 2.3 Cache Trace Writers | `src/agents/cache-trace.ts:80` | ✅ DONE | Unbounded writer cache | LRU eviction (max 5 writers) |
| 2.4 Telegram Sent Messages | `src/telegram/sent-message-cache.ts` | ✅ DONE | Cleanup only on threshold | LRU (1k chats) + periodic timer cleanup |
| 2.5 Session Delta Map | `src/memory/manager.ts` | ✅ DONE | No documented cleanup | LRU (500) + clear on close |

---

## Phase 3: Testing Coverage

### Status: Complete

Critical paths without adequate test coverage.

| Task | File | LOC | Status | Risk Level |
|------|------|-----|--------|------------|
| 3.1 State Migrations | `src/infra/state-migrations.ts` | 775 | ✅ DONE | 🔴 HIGH - data loss |
| 3.2 Security Audit Extra | `src/security/audit-extra.ts` | 958 | ✅ DONE | 🔴 HIGH - security |
| 3.3 Security Fix | `src/security/fix.ts` | 494 | ✅ DONE | 🟡 MEDIUM |
| 3.4 Device Pairing | `src/infra/device-pairing.ts` | 504 | ✅ DONE | 🟡 MEDIUM - auth |
| 3.5 ML Tracker Edge Cases | `src/agents/*-tracker.test.ts` | - | ✅ DONE | 🟡 MEDIUM |
| 3.6 Windows ACL | `src/security/windows-acl.ts` | 203 | ✅ DONE | 🟢 LOW (platform-specific) |

---

## Phase 4: Service Automation

### Status: Complete

| Task | File | Status | Description |
|------|------|--------|-------------|
| 4.1 WebSocket Idle Timeout | `src/gateway/server-maintenance.ts` | ✅ DONE | Add 5-min ping/pong timeout |
| 4.2 Sticker Cache TTL | `src/telegram/sticker-cache.ts` | ✅ DONE | Add 30-day expiration |
| 4.3 Cache Size Metrics | `src/infra/metrics-prometheus.ts` | ✅ DONE | Expose cache sizes to monitoring |
| 4.4 Tracker Dashboard | NEW: Control UI component | ✅ DONE | Visualize ML feedback metrics |

---

## Phase 5: Code Cleanup

### Status: Mostly Complete

Deprecated code and technical debt.

| Task | File | Status | Action |
|------|------|--------|--------|
| 5.1 OpenAI Batch Wrapper | `src/memory/openai-batch.ts` | ✅ DONE | Deleted (no imports existed) |
| 5.2 Deprecated Audio Config | `src/config/types.messages.ts:44,53` | ✅ DONE | JSDoc @deprecated in place, unused, kept for compat |
| 5.3 Duplicate Deepgram Config | `src/config/types.tools.ts:56,89` | ✅ DONE | JSDoc @deprecated, backward compat via providerOptions merge |
| 5.4 Legacy CLI Auth Profiles | `src/commands/doctor-auth.ts:98-145` | ✅ DONE | Kept - active migration helper for deprecated profiles |

---

## Additional Ideas (Added During Implementation)

| Idea | Priority | Notes |
|------|----------|-------|
| Created `src/utils/lru-map.ts` | Utility | Simple LRU Map for bounded caches, used in Phase 2 fixes |

---

## Changelog

| Date | Phase | Task | Status | Commit |
|------|-------|------|--------|--------|
| 2026-01-30 | Setup | Created roadmap document | ✅ Done | - |
| 2026-01-30 | 0 | Fixed symlink permission bug | ✅ Done | fc688c816 |
| 2026-01-30 | 1.4 | Integrated memory search tracking | ✅ Done | - |
| 2026-01-30 | 1.5 | Created tracker persistence layer | ✅ Done | - |
| 2026-01-30 | 1.6 | Added Prometheus metrics for ML trackers | ✅ Done | - |
| 2026-01-30 | 2.1-2.5 | Fixed memory leaks with LRU eviction | ✅ Done | - |
| 2026-01-30 | 3.1 | Added unit tests for state-migrations internals (31 tests) | ✅ Done | - |
| 2026-01-30 | 3.2 | Added unit tests for security/audit-extra internals (36 tests) | ✅ Done | - |
| 2026-01-30 | 3.3 | Added edge case tests for security/fix (11 tests total) | ✅ Done | - |
| 2026-01-30 | 3.4 | Added comprehensive device-pairing tests (32 tests total) | ✅ Done | - |
| 2026-01-30 | 3.5 | ML tracker tests reviewed - existing coverage sufficient (4 trackers × ~50 tests each) | ✅ Done | - |
| 2026-01-30 | 3.6 | Added Windows ACL tests (37 tests for icacls parsing, principal classification, commands) | ✅ Done | - |
| 2026-01-30 | 4.1 | Added WebSocket ping/pong with 5-min idle timeout | ✅ Done | - |
| 2026-01-30 | 4.2 | Added 30-day sticker cache TTL with hourly cleanup | ✅ Done | - |
| 2026-01-30 | 4.3 | Added cache size Prometheus metrics (moltbot_cache_size_entries) | ✅ Done | - |
| 2026-01-30 | 5.1 | Deleted deprecated openai-batch.ts wrapper (no imports) | ✅ Done | - |
| 2026-01-30 | 5.2-5.4 | Verified deprecated configs have proper @deprecated JSDoc and migration paths | ✅ Done | - |
| 2026-01-30 | Infra | Fixed test OOM on low-memory systems (sequential runs, memory-aware workers) | ✅ Done | - |
| 2026-01-30 | 4.4 | Added Tracker Dashboard to Control UI (gateway RPC, navigation, view) | ✅ Done | - |

