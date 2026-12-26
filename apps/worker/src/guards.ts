export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface BurstEntry {
  windowStartMs: number;
  count: number;
}

/**
 * Zero-cost in-isolate burst guard (runs before D1/DO calls).
 * Caps memory strictly at maxEntries so abusive unique-key floods never OOM the Worker.
 */
export function createSoftBurstLimiter(opts: {
  limit: number;
  windowMs: number;
  maxEntries?: number;
}) {
  const maxEntries = opts.maxEntries ?? 5_000;
  const buckets = new Map<string, BurstEntry>();

  return {
    check(key: string, nowMs = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
      const existing = buckets.get(key);
      if (!existing || nowMs - existing.windowStartMs >= opts.windowMs) {
        if (!existing && buckets.size >= maxEntries) {
          // Evict expired first, then oldest inserted entry (Map preserves insertion order)
          for (const [k, v] of buckets) {
            if (nowMs - v.windowStartMs >= opts.windowMs) buckets.delete(k);
            if (buckets.size < maxEntries) break;
          }
          if (buckets.size >= maxEntries) {
            const oldestKey = buckets.keys().next().value;
            if (oldestKey !== undefined) buckets.delete(oldestKey);
          }
        }
        buckets.set(key, { windowStartMs: nowMs, count: 1 });
        return { allowed: true, retryAfterSeconds: Math.ceil(opts.windowMs / 1000) };
      }
      const retryAfterSeconds = Math.max(1, Math.ceil((opts.windowMs - (nowMs - existing.windowStartMs)) / 1000));
      if (existing.count >= opts.limit) {
        return { allowed: false, retryAfterSeconds };
      }
      existing.count += 1;
      return { allowed: true, retryAfterSeconds };
    },
    size(): number {
      return buckets.size;
    },
  };
}
