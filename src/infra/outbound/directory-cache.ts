import crypto from "node:crypto";
import type { ChannelDirectoryEntryKind, ChannelId } from "../../channels/plugins/types.js";
import type { MoltbotConfig } from "../../config/config.js";

type CacheEntry<T> = {
  value: T;
  fetchedAt: number;
  etag?: string;
};

/**
 * Compute an ETag (content hash) for a value.
 * Used to detect if cached data has actually changed.
 */
function computeEtag(value: unknown): string {
  try {
    const content = JSON.stringify(value);
    return crypto.createHash("sha256").update(content).digest("hex").slice(0, 16);
  } catch {
    // Fallback for non-serializable values
    return Date.now().toString(16);
  }
}

export type DirectoryCacheKey = {
  channel: ChannelId;
  accountId?: string | null;
  kind: ChannelDirectoryEntryKind;
  source: "cache" | "live";
  signature?: string | null;
};

export function buildDirectoryCacheKey(key: DirectoryCacheKey): string {
  const signature = key.signature ?? "default";
  return `${key.channel}:${key.accountId ?? "default"}:${key.kind}:${key.source}:${signature}`;
}

export class DirectoryCache<T> {
  private readonly cache = new Map<string, CacheEntry<T>>();
  private lastConfigRef: MoltbotConfig | null = null;

  constructor(private readonly ttlMs: number) {}

  get(key: string, cfg: MoltbotConfig): T | undefined {
    this.resetIfConfigChanged(cfg);
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.fetchedAt > this.ttlMs) {
      this.cache.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, cfg: MoltbotConfig): void {
    this.resetIfConfigChanged(cfg);
    const etag = computeEtag(value);
    this.cache.set(key, { value, fetchedAt: Date.now(), etag });
  }

  /**
   * Get the ETag for a cached entry.
   * Returns undefined if the entry doesn't exist or is expired.
   */
  getEtag(key: string, cfg: MoltbotConfig): string | undefined {
    this.resetIfConfigChanged(cfg);
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.fetchedAt > this.ttlMs) {
      this.cache.delete(key);
      return undefined;
    }
    return entry.etag;
  }

  /**
   * Conditionally set a value only if it has changed (different ETag).
   * Returns true if the value was updated, false if unchanged.
   * Useful for preventing unnecessary UI updates when data hasn't changed.
   */
  setIfChanged(key: string, value: T, cfg: MoltbotConfig): boolean {
    this.resetIfConfigChanged(cfg);
    const newEtag = computeEtag(value);
    const existing = this.cache.get(key);

    // Check if existing entry is still valid and has same ETag
    if (existing && existing.etag === newEtag && Date.now() - existing.fetchedAt <= this.ttlMs) {
      // Update fetchedAt but keep the same value (refresh TTL)
      existing.fetchedAt = Date.now();
      return false; // No change
    }

    // Value changed or entry expired/missing
    this.cache.set(key, { value, fetchedAt: Date.now(), etag: newEtag });
    return true; // Changed
  }

  clearMatching(match: (key: string) => boolean): void {
    for (const key of this.cache.keys()) {
      if (match(key)) this.cache.delete(key);
    }
  }

  clear(cfg?: MoltbotConfig): void {
    this.cache.clear();
    if (cfg) this.lastConfigRef = cfg;
  }

  private resetIfConfigChanged(cfg: MoltbotConfig): void {
    if (this.lastConfigRef && this.lastConfigRef !== cfg) {
      this.cache.clear();
    }
    this.lastConfigRef = cfg;
  }
}
