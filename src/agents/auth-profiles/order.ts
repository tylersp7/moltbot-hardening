import type { MoltbotConfig } from "../../config/config.js";
import { normalizeProviderId } from "../model-selection.js";
import { listProfilesForProvider } from "./profiles.js";
import type { AuthProfileStore } from "./types.js";
import { isProfileInCooldown } from "./usage.js";

// Cache for config-derived profile lists per provider
// Key: provider key, Value: { configHash, configuredOrder, explicitProfiles }
type ProfileListCache = Map<
  string,
  { configHash: string; configuredOrder: string[] | undefined; explicitProfiles: string[] }
>;
const profileListCache: ProfileListCache = new Map();

function hashAuthConfig(cfg: MoltbotConfig | undefined): string {
  if (!cfg?.auth) return "empty";
  try {
    // Hash relevant auth config parts
    return JSON.stringify({
      profiles: cfg.auth.profiles,
      order: cfg.auth.order,
    });
  } catch {
    return "error";
  }
}

/**
 * Reset cache for testing.
 */
export function __resetProfileListCacheForTest(): void {
  profileListCache.clear();
}

function resolveProfileUnusableUntil(stats: {
  cooldownUntil?: number;
  disabledUntil?: number;
}): number | null {
  const values = [stats.cooldownUntil, stats.disabledUntil]
    .filter((value): value is number => typeof value === "number")
    .filter((value) => Number.isFinite(value) && value > 0);
  if (values.length === 0) return null;
  return Math.max(...values);
}

export function resolveAuthProfileOrder(params: {
  cfg?: MoltbotConfig;
  store: AuthProfileStore;
  provider: string;
  preferredProfile?: string;
}): string[] {
  const { cfg, store, provider, preferredProfile } = params;
  const providerKey = normalizeProviderId(provider);
  const now = Date.now();

  // Check cache for config-derived lookups
  const configHash = hashAuthConfig(cfg);
  const cacheKey = `${providerKey}`;
  const cached = profileListCache.get(cacheKey);

  let configuredOrder: string[] | undefined;
  let explicitProfiles: string[];

  if (cached && cached.configHash === configHash && cached.explicitProfiles !== undefined) {
    // Use cached config-derived values
    configuredOrder = cached.configuredOrder;
    explicitProfiles = cached.explicitProfiles;
  } else {
    // Compute and cache config-derived lookups
    configuredOrder = (() => {
      const order = cfg?.auth?.order;
      if (!order) return undefined;
      for (const [key, value] of Object.entries(order)) {
        if (normalizeProviderId(key) === providerKey) return value;
      }
      return undefined;
    })();
    explicitProfiles = cfg?.auth?.profiles
      ? Object.entries(cfg.auth.profiles)
          .filter(([, profile]) => normalizeProviderId(profile.provider) === providerKey)
          .map(([profileId]) => profileId)
      : [];

    // Store in cache (simple LRU: limit to 50 entries)
    if (profileListCache.size >= 50) {
      const firstKey = profileListCache.keys().next().value;
      if (firstKey) profileListCache.delete(firstKey);
    }
    profileListCache.set(cacheKey, {
      configHash,
      configuredOrder,
      explicitProfiles,
    });
  }

  // Store order is not cached - it comes from the store which changes independently
  const storedOrder = (() => {
    const order = store.order;
    if (!order) return undefined;
    for (const [key, value] of Object.entries(order)) {
      if (normalizeProviderId(key) === providerKey) return value;
    }
    return undefined;
  })();

  const explicitOrder = storedOrder ?? configuredOrder;
  const baseOrder =
    explicitOrder ??
    (explicitProfiles.length > 0 ? explicitProfiles : listProfilesForProvider(store, providerKey));
  if (baseOrder.length === 0) return [];

  const filtered = baseOrder.filter((profileId) => {
    const cred = store.profiles[profileId];
    if (!cred) return false;
    if (normalizeProviderId(cred.provider) !== providerKey) return false;
    const profileConfig = cfg?.auth?.profiles?.[profileId];
    if (profileConfig) {
      if (normalizeProviderId(profileConfig.provider) !== providerKey) {
        return false;
      }
      if (profileConfig.mode !== cred.type) {
        const oauthCompatible = profileConfig.mode === "oauth" && cred.type === "token";
        if (!oauthCompatible) return false;
      }
    }
    if (cred.type === "api_key") return Boolean(cred.key?.trim());
    if (cred.type === "token") {
      if (!cred.token?.trim()) return false;
      if (
        typeof cred.expires === "number" &&
        Number.isFinite(cred.expires) &&
        cred.expires > 0 &&
        now >= cred.expires
      ) {
        return false;
      }
      return true;
    }
    if (cred.type === "oauth") {
      return Boolean(cred.access?.trim() || cred.refresh?.trim());
    }
    return false;
  });
  const deduped: string[] = [];
  for (const entry of filtered) {
    if (!deduped.includes(entry)) deduped.push(entry);
  }

  // If user specified explicit order (store override or config), respect it
  // exactly, but still apply cooldown sorting to avoid repeatedly selecting
  // known-bad/rate-limited keys as the first candidate.
  if (explicitOrder && explicitOrder.length > 0) {
    // ...but still respect cooldown tracking to avoid repeatedly selecting a
    // known-bad/rate-limited key as the first candidate.
    const available: string[] = [];
    const inCooldown: Array<{ profileId: string; cooldownUntil: number }> = [];

    for (const profileId of deduped) {
      const cooldownUntil = resolveProfileUnusableUntil(store.usageStats?.[profileId] ?? {}) ?? 0;
      if (
        typeof cooldownUntil === "number" &&
        Number.isFinite(cooldownUntil) &&
        cooldownUntil > 0 &&
        now < cooldownUntil
      ) {
        inCooldown.push({ profileId, cooldownUntil });
      } else {
        available.push(profileId);
      }
    }

    const cooldownSorted = inCooldown
      .sort((a, b) => a.cooldownUntil - b.cooldownUntil)
      .map((entry) => entry.profileId);

    const ordered = [...available, ...cooldownSorted];

    // Still put preferredProfile first if specified
    if (preferredProfile && ordered.includes(preferredProfile)) {
      return [preferredProfile, ...ordered.filter((e) => e !== preferredProfile)];
    }
    return ordered;
  }

  // Otherwise, use round-robin: sort by lastUsed (oldest first)
  // preferredProfile goes first if specified (for explicit user choice)
  // lastGood is NOT prioritized - that would defeat round-robin
  const sorted = orderProfilesByMode(deduped, store);

  if (preferredProfile && sorted.includes(preferredProfile)) {
    return [preferredProfile, ...sorted.filter((e) => e !== preferredProfile)];
  }

  return sorted;
}

function calculateSuccessRate(stats: { successCount?: number; errorCount?: number }): number {
  const successes = stats.successCount ?? 0;
  const errors = stats.errorCount ?? 0;
  const total = successes + errors;
  if (total === 0) return 1.0; // No data = assume good
  return successes / total;
}

function orderProfilesByMode(order: string[], store: AuthProfileStore): string[] {
  const now = Date.now();

  // Partition into available and in-cooldown
  const available: string[] = [];
  const inCooldown: string[] = [];

  for (const profileId of order) {
    if (isProfileInCooldown(store, profileId)) {
      inCooldown.push(profileId);
    } else {
      available.push(profileId);
    }
  }

  // Sort available profiles considering type, success rate, and round-robin
  const scored = available.map((profileId) => {
    const type = store.profiles[profileId]?.type;
    const typeScore = type === "oauth" ? 0 : type === "token" ? 1 : type === "api_key" ? 2 : 3;
    const stats = store.usageStats?.[profileId] ?? {};
    const lastUsed = stats.lastUsed ?? 0;
    const successRate = calculateSuccessRate(stats);
    // Profiles with < 50% success rate are deprioritized
    const lowSuccessRate = successRate < 0.5;
    return { profileId, typeScore, lastUsed, successRate, lowSuccessRate };
  });

  // Primary sort: type preference (oauth > token > api_key).
  // Secondary sort: low success rate profiles go to end of their type group.
  // Tertiary sort: lastUsed (oldest first for round-robin within type).
  const sorted = scored
    .sort((a, b) => {
      // First by type (oauth > token > api_key)
      if (a.typeScore !== b.typeScore) return a.typeScore - b.typeScore;
      // Deprioritize low success rate profiles within type
      if (a.lowSuccessRate !== b.lowSuccessRate) return a.lowSuccessRate ? 1 : -1;
      // Then by lastUsed (oldest first for round-robin)
      return a.lastUsed - b.lastUsed;
    })
    .map((entry) => entry.profileId);

  // Append cooldown profiles at the end (sorted by cooldown expiry, soonest first)
  const cooldownSorted = inCooldown
    .map((profileId) => ({
      profileId,
      cooldownUntil: resolveProfileUnusableUntil(store.usageStats?.[profileId] ?? {}) ?? now,
    }))
    .sort((a, b) => a.cooldownUntil - b.cooldownUntil)
    .map((entry) => entry.profileId);

  return [...sorted, ...cooldownSorted];
}
