import { Injectable, Logger } from '@nestjs/common';
import { LruCache } from '@aquaflow/cache';
import { Db, Tx } from './db';
import { env } from './env';

/** Everything that may enter the shared cache. Anything personal, financial or tenant-confidential must never be listed here. */
export const CACHE_TAGS = ['categories', 'products', 'vendors', 'services', 'reference', 'roles', 'flags'] as const;
export type CacheTag = (typeof CACHE_TAGS)[number];

@Injectable()
export class CacheService {
  private readonly log = new Logger('Cache');
  private readonly lru = new LruCache({ maxEntries: env().CACHE_MAX_ENTRIES, defaultTtlMs: env().CACHE_TTL_SECONDS * 1000, staleMs: env().CACHE_STALE_SECONDS * 1000 });
  private readonly warmers = new Map<string, () => Promise<unknown>>();
  readonly startedAt = new Date();

  /** Read-through for public data. The key must not contain a user, customer or tenant id. */
  common<T>(tag: CacheTag, key: string, load: () => Promise<T>, ttlSeconds?: number): Promise<T> {
    return this.lru.wrap(`${tag}:${key}`, load, { tags: [tag], ttlMs: ttlSeconds ? ttlSeconds * 1000 : undefined });
  }
  /** Drops tags here and, once the transaction commits, on every other instance (NOTIFY is transactional). */
  async invalidate(tx: Tx | Db, ...tags: CacheTag[]): Promise<void> {
    this.lru.invalidateTags(...tags);
    await tx.$executeRaw`SELECT pg_notify('aquaflow_cache', ${tags.join(',')})`;
  }
  /** Called for notifications, including our own: this removes anything re-cached between the mutation and its commit. */
  onRemoteInvalidation(payload: string): void {
    const tags = payload.split(',').filter((t) => (CACHE_TAGS as readonly string[]).includes(t));
    this.lru.invalidateTags(...tags);
  }
  registerWarmer(name: string, load: () => Promise<unknown>): void { this.warmers.set(name, load); }
  async warm(): Promise<string[]> {
    const done: string[] = [];
    for (const [name, load] of this.warmers) try { await load(); done.push(name); } catch (error) { this.log.warn(`Could not warm ${name}: ${error}`); }
    return done;
  }
  clear(): void { this.lru.clear(); }
  stats() { return { scope: 'this API instance only', startedAt: this.startedAt, ttlSeconds: env().CACHE_TTL_SECONDS, ...this.lru.stats() }; }
}
