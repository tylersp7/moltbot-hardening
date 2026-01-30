import type { GatewayPresenceUpdate } from "discord-api-types/v10";

import { LruMap } from "../../utils/lru-map.js";

/** Maximum presence entries per account to prevent unbounded memory growth. */
const MAX_PRESENCES_PER_ACCOUNT = 10_000;

/** Maximum number of accounts to track (outer map). */
const MAX_ACCOUNTS = 100;

/**
 * In-memory cache of Discord user presence data.
 * Populated by PRESENCE_UPDATE gateway events when the GuildPresences intent is enabled.
 * Uses LRU eviction to limit memory usage (10k entries per account, 100 accounts max).
 */
const presenceCache = new LruMap<string, LruMap<string, GatewayPresenceUpdate>>(MAX_ACCOUNTS);

function resolveAccountKey(accountId?: string): string {
  return accountId ?? "default";
}

/** Update cached presence for a user. */
export function setPresence(
  accountId: string | undefined,
  userId: string,
  data: GatewayPresenceUpdate,
): void {
  const accountKey = resolveAccountKey(accountId);
  let accountCache = presenceCache.get(accountKey);
  if (!accountCache) {
    accountCache = new LruMap(MAX_PRESENCES_PER_ACCOUNT);
    presenceCache.set(accountKey, accountCache);
  }
  accountCache.set(userId, data);
}

/** Get cached presence for a user. Returns undefined if not cached. */
export function getPresence(
  accountId: string | undefined,
  userId: string,
): GatewayPresenceUpdate | undefined {
  return presenceCache.get(resolveAccountKey(accountId))?.get(userId);
}

/** Clear cached presence data. */
export function clearPresences(accountId?: string): void {
  if (accountId) {
    presenceCache.delete(resolveAccountKey(accountId));
    return;
  }
  presenceCache.clear();
}

/** Get the number of cached presence entries. */
export function presenceCacheSize(): number {
  let total = 0;
  for (const accountCache of presenceCache.values()) {
    total += accountCache.size;
  }
  return total;
}
