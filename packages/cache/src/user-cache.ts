import type { KeyValueStore } from './store';

export interface CacheIdentity { userId: string; tenantId?: string | null }
export interface CachedValue<T> { value: T; storedAt: number; stale: boolean }
interface Stored { v: unknown; t: number; ttl: number; schema: number }
/** Bump when the shape of cached payloads changes; older entries are then ignored. */
export const CACHE_SCHEMA_VERSION = 1;
const DEFAULT_TTL = 5 * 60_000;

export const namespaceOf = (id: CacheIdentity): string => `u:${encodeURIComponent(id.userId)}:t:${encodeURIComponent(id.tenantId ?? '-')}:`;

/**
 * Level 2: data that belongs to one signed-in user, held on that user's device only.
 * Keys are namespaced by user and tenant, so switching account or tenant can never surface another user's data.
 * It is a display cache: the server re-validates price, stock, status and permission on every action.
 */
export class UserCache {
  private readonly ns: string;
  constructor(private readonly store: KeyValueStore, readonly identity: CacheIdentity, private readonly now: () => number = Date.now) {
    if (!identity.userId) throw new Error('A user id is required for the device cache');
    this.ns = namespaceOf(identity) + 'c:';
  }
  async read<T>(key: string): Promise<CachedValue<T> | undefined> {
    const row = await this.store.get<Stored>(this.ns + key);
    if (!row || row.schema !== CACHE_SCHEMA_VERSION) return undefined;
    return { value: row.v as T, storedAt: row.t, stale: row.t + row.ttl <= this.now() };
  }
  write(key: string, value: unknown, ttlMs = DEFAULT_TTL): Promise<void> {
    return this.store.set(this.ns + key, { v: value, t: this.now(), ttl: ttlMs, schema: CACHE_SCHEMA_VERSION } satisfies Stored);
  }
  /** Drop every key that starts with `prefix`, e.g. "/orders" after placing an order. */
  invalidate(prefix: string): Promise<void> { return this.store.deletePrefix(this.ns + prefix); }
  clear(): Promise<void> { return this.store.deletePrefix(this.ns); }
  /** Logout: remove cache, drafts and queue of this user across all of their tenants. `keepQueue` spares work that was not sent yet. */
  static async purgeUser(store: KeyValueStore, userId: string, options: { keepQueue?: boolean } = {}): Promise<void> {
    const mine = `u:${encodeURIComponent(userId)}:`;
    if (!options.keepQueue) return store.deletePrefix(mine);
    for (const [key] of await store.entries(mine)) if (!/^u:[^:]*:t:[^:]*:q:/.test(key)) await store.delete(key);
  }
}
