interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

/**
 * Simple bounded in-memory TTL cache for static/semi-static menu reads.
 * Tracks hit/miss counters for performance reporting.
 */
export class TtlCache<V> {
  private readonly store = new Map<string, CacheEntry<V>>();
  public hits = 0;
  public misses = 0;

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 250,
  ) {}

  get(key: string, nowMs = Date.now()): V | undefined {
    if (this.ttlMs <= 0) {
      this.misses += 1;
      return undefined;
    }
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (entry.expiresAt <= nowMs) {
      this.store.delete(key);
      this.misses += 1;
      return undefined;
    }
    // LRU touch
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: V, nowMs = Date.now()): void {
    if (this.ttlMs <= 0) return;
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: nowMs + this.ttlMs });
  }

  invalidate(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  stats() {
    return { size: this.store.size, hits: this.hits, misses: this.misses };
  }
}
