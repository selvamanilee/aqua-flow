/**
 * Level 1: per-process LRU cache for common, non-sensitive data.
 * Each API instance owns its own copy; PostgreSQL stays the source of truth.
 */
export interface LruOptions { maxEntries: number; defaultTtlMs: number; staleMs?: number; now?: () => number }
export interface LruStats { entries: number; maxEntries: number; hits: number; staleHits: number; misses: number; sets: number; evictions: number; expirations: number; invalidations: number; hitRate: number }
interface Entry { value: unknown; expiresAt: number; staleUntil: number; tags: readonly string[] }

export class LruCache {
  private readonly store = new Map<string, Entry>();
  private readonly byTag = new Map<string, Set<string>>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly now: () => number;
  /** Bumped by every invalidation so a load that started earlier can never write stale data back. */
  private epoch = 0;
  private counters = { hits: 0, staleHits: 0, misses: 0, sets: 0, evictions: 0, expirations: 0, invalidations: 0 };

  constructor(private readonly options: LruOptions) {
    if (options.maxEntries < 1) throw new Error('maxEntries must be at least 1');
    this.now = options.now ?? Date.now;
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry || entry.expiresAt <= this.now()) {
      if (entry && entry.staleUntil <= this.now()) { this.remove(key); this.counters.expirations++; }
      this.counters.misses++;
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    this.counters.hits++;
    return entry.value as T;
  }

  set(key: string, value: unknown, options: { ttlMs?: number; tags?: readonly string[] } = {}): void {
    this.remove(key);
    const ttl = options.ttlMs ?? this.options.defaultTtlMs;
    const expiresAt = this.now() + ttl;
    const tags = options.tags ?? [];
    this.store.set(key, { value, expiresAt, staleUntil: expiresAt + (this.options.staleMs ?? 0), tags });
    for (const tag of tags) (this.byTag.get(tag) ?? this.byTag.set(tag, new Set()).get(tag)!).add(key);
    this.counters.sets++;
    while (this.store.size > this.options.maxEntries) {
      this.remove(this.store.keys().next().value as string);
      this.counters.evictions++;
    }
  }

  /**
   * Read-through with single-flight. If the loader fails, a recently expired value is served
   * (bounded by `staleMs`); beyond that window the error propagates.
   */
  async wrap<T>(key: string, loader: () => Promise<T>, options: { ttlMs?: number; tags?: readonly string[] } = {}): Promise<T> {
    const stale = this.store.get(key);
    const cached = this.get<T>(key);
    if (cached !== undefined) return cached;
    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<T>;
    const epoch = this.epoch;
    const load = loader()
      .then((value) => {
        if (epoch === this.epoch) this.set(key, value, options);
        return value;
      })
      .catch((error) => {
        if (stale && stale.staleUntil > this.now() && epoch === this.epoch) { this.counters.staleHits++; return stale.value as T; }
        throw error;
      })
      .finally(() => { if (this.inflight.get(key) === load) this.inflight.delete(key); });
    this.inflight.set(key, load);
    return load;
  }

  invalidateTags(...tags: string[]): number {
    this.epoch++;
    this.inflight.clear();
    let removed = 0;
    for (const tag of tags) for (const key of [...(this.byTag.get(tag) ?? [])]) if (this.remove(key)) removed++;
    this.counters.invalidations += removed;
    return removed;
  }

  clear(): void { this.epoch++; this.inflight.clear(); this.store.clear(); this.byTag.clear(); }

  stats(): LruStats {
    const reads = this.counters.hits + this.counters.misses;
    return { entries: this.store.size, maxEntries: this.options.maxEntries, ...this.counters, hitRate: reads ? Number((this.counters.hits / reads).toFixed(4)) : 0 };
  }

  private remove(key: string): boolean {
    const entry = this.store.get(key);
    if (!entry) return false;
    this.store.delete(key);
    for (const tag of entry.tags) {
      const keys = this.byTag.get(tag);
      keys?.delete(key);
      if (keys?.size === 0) this.byTag.delete(tag);
    }
    return true;
  }
}
