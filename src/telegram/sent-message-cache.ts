/**
 * In-memory cache of sent message IDs per chat.
 * Used to identify bot's own messages for reaction filtering ("own" mode).
 */

import { LruMap } from "../utils/lru-map.js";

const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
const MAX_CHATS = 1000; // Maximum number of chats to track

type CacheEntry = {
  messageIds: Set<number>;
  timestamps: Map<number, number>;
};

const sentMessages = new LruMap<string, CacheEntry>(MAX_CHATS);
let cleanupTimer: ReturnType<typeof setInterval> | null = null;

function getChatKey(chatId: number | string): string {
  return String(chatId);
}

function cleanupExpired(entry: CacheEntry): void {
  const now = Date.now();
  for (const [msgId, timestamp] of entry.timestamps) {
    if (now - timestamp > TTL_MS) {
      entry.messageIds.delete(msgId);
      entry.timestamps.delete(msgId);
    }
  }
}

/**
 * Record a message ID as sent by the bot.
 */
export function recordSentMessage(chatId: number | string, messageId: number): void {
  // Auto-start cleanup timer on first use
  if (!cleanupTimer) {
    startSentMessageCleanup();
  }

  const key = getChatKey(chatId);
  let entry = sentMessages.get(key);
  if (!entry) {
    entry = { messageIds: new Set(), timestamps: new Map() };
    sentMessages.set(key, entry);
  }
  entry.messageIds.add(messageId);
  entry.timestamps.set(messageId, Date.now());
  // Periodic cleanup
  if (entry.messageIds.size > 100) {
    cleanupExpired(entry);
  }
}

/**
 * Check if a message was sent by the bot.
 */
export function wasSentByBot(chatId: number | string, messageId: number): boolean {
  const key = getChatKey(chatId);
  const entry = sentMessages.get(key);
  if (!entry) return false;
  // Clean up expired entries on read
  cleanupExpired(entry);
  return entry.messageIds.has(messageId);
}

/**
 * Clear all cached entries (for testing).
 */
export function clearSentMessageCache(): void {
  sentMessages.clear();
}

/**
 * Perform periodic cleanup of all chat entries.
 * Removes expired messages and clears empty entries.
 */
function performPeriodicCleanup(): void {
  for (const [key, entry] of sentMessages) {
    cleanupExpired(entry);
    // Remove empty entries
    if (entry.messageIds.size === 0) {
      sentMessages.delete(key);
    }
  }
}

/**
 * Start the periodic cleanup timer.
 */
export function startSentMessageCleanup(): void {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(performPeriodicCleanup, CLEANUP_INTERVAL_MS);
  // Don't prevent process exit
  cleanupTimer.unref();
}

/**
 * Stop the periodic cleanup timer.
 */
export function stopSentMessageCleanup(): void {
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
}
