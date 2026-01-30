/**
 * Simple LRU (Least Recently Used) Map implementation.
 * Evicts the oldest entries when the size limit is exceeded.
 */
export class LruMap<K, V> extends Map<K, V> {
  private readonly maxSize: number;

  constructor(maxSize: number) {
    super();
    this.maxSize = maxSize;
  }

  /**
   * Get a value from the map.
   * Moves the key to the end (most recently used) if it exists.
   */
  override get(key: K): V | undefined {
    if (!super.has(key)) return undefined;
    // Move to end by delete + re-set
    const value = super.get(key)!;
    super.delete(key);
    super.set(key, value);
    return value;
  }

  /**
   * Set a value in the map.
   * If the key already exists, moves it to the end.
   * If the map exceeds maxSize, evicts the oldest entry.
   */
  override set(key: K, value: V): this {
    // If key exists, delete first to reset position
    if (super.has(key)) {
      super.delete(key);
    }
    super.set(key, value);

    // Evict oldest entries if over limit
    while (this.size > this.maxSize) {
      const oldestKey = this.keys().next().value;
      if (oldestKey !== undefined) {
        super.delete(oldestKey);
      }
    }
    return this;
  }

  /**
   * Get the maximum size of this LRU map.
   */
  getMaxSize(): number {
    return this.maxSize;
  }
}
