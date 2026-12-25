import 'fake-indexeddb/auto';
import { createIndexedDbStore, createMemoryStore, createSqliteStore, isOfflineAllowed, KeyValueStore, LruCache, SyncQueue, UserCache } from './index';

describe('LruCache', () => {
  let t = 0;
  const make = (maxEntries = 3, staleMs = 0) => new LruCache({ maxEntries, defaultTtlMs: 100, staleMs, now: () => t });
  beforeEach(() => { t = 0; });

  it('evicts the least recently used entry', () => {
    const c = make();
    ['a', 'b', 'c'].forEach((k) => c.set(k, k));
    c.get('a'); c.set('d', 'd');
    expect(c.get('b')).toBeUndefined();
    expect(c.get('a')).toBe('a');
    expect(c.stats()).toMatchObject({ entries: 3, evictions: 1 });
  });
  it('expires by TTL and reports the hit rate', () => {
    const c = make(); c.set('a', 1); expect(c.get('a')).toBe(1); t = 100; expect(c.get('a')).toBeUndefined();
    expect(c.stats()).toMatchObject({ hits: 1, misses: 1, hitRate: 0.5, expirations: 1 });
  });
  it('shares one load between concurrent readers', async () => {
    const c = make(); const load = jest.fn(async () => 'v');
    expect(await Promise.all([c.wrap('k', load), c.wrap('k', load)])).toEqual(['v', 'v']);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it('never writes back data loaded before an invalidation', async () => {
    const c = make(); let finish!: (v: string) => void;
    const pending = c.wrap('k', () => new Promise<string>((r) => { finish = r; }), { tags: ['products'] });
    c.invalidateTags('products'); finish('old'); await pending;
    expect(c.get('k')).toBeUndefined();
    expect(await c.wrap('k', async () => 'new')).toBe('new');
  });
  it('serves a bounded stale value only when the source fails', async () => {
    const c = make(3, 50); c.set('k', 'v1'); t = 120;
    expect(await c.wrap('k', async () => { throw new Error('db down'); })).toBe('v1');
    t = 200;
    await expect(c.wrap('k', async () => { throw new Error('db down'); })).rejects.toThrow('db down');
  });
  it('invalidates by tag', () => { const c = make(); c.set('a', 1, { tags: ['x'] }); c.set('b', 2, { tags: ['y'] }); expect(c.invalidateTags('x')).toBe(1); expect(c.get('b')).toBe(2); });
});

const fakeSqlite = () => {
  const rows = new Map<string, string>();
  return {
    execAsync: async () => undefined,
    runAsync: async (sql: string, p: any[]) => { if (sql.startsWith('INSERT')) rows.set(p[0], p[1]); else if (sql.includes('LIKE')) { for (const k of [...rows.keys()]) if (k.startsWith(p[0].slice(0, -1).replace(/\\(.)/g, '$1'))) rows.delete(k); } else rows.delete(p[0]); },
    getFirstAsync: async <T>(_: string, p: any[]) => (rows.has(p[0]) ? ({ value: rows.get(p[0]) } as T) : null),
    getAllAsync: async <T>(_: string, p: any[]) => [...rows].filter(([k]) => k.startsWith(p[0].slice(0, -1).replace(/\\(.)/g, '$1'))).sort().map(([key, value]) => ({ key, value })) as T[],
  };
};
const stores: [string, () => KeyValueStore][] = [
  ['memory', createMemoryStore], ['IndexedDB', () => createIndexedDbStore(`db-${Math.random()}`)],
  ['SQLite', () => createSqliteStore(async () => fakeSqlite(), { encode: (s) => Buffer.from(s).toString('base64'), decode: (s) => Buffer.from(s, 'base64').toString() })],
];
describe.each(stores)('device cache on %s', (_name, create) => {
  it('isolates users and tenants and purges a user on logout', async () => {
    const s = create();
    const a = new UserCache(s, { userId: 'a', tenantId: 't1' }); const a2 = new UserCache(s, { userId: 'a', tenantId: 't2' }); const b = new UserCache(s, { userId: 'b', tenantId: 't1' });
    await a.write('/orders', ['A']); await a2.write('/orders', ['A2']);
    expect(await b.read('/orders')).toBeUndefined();
    expect((await a2.read<string[]>('/orders'))?.value).toEqual(['A2']);
    await b.write('/orders', ['B']);
    await UserCache.purgeUser(s, 'a');
    expect(await a.read('/orders')).toBeUndefined(); expect(await a2.read('/orders')).toBeUndefined();
    expect((await b.read<string[]>('/orders'))?.value).toEqual(['B']);
  });
  it('marks expired entries as stale and invalidates by prefix', async () => {
    let t = 0; const c = new UserCache(create(), { userId: 'a' }, () => t);
    await c.write('/orders?page=1', 1, 10); await c.write('/profile', 2, 10); t = 11;
    expect(await c.read('/profile')).toEqual({ value: 2, storedAt: 0, stale: true });
    await c.invalidate('/orders'); expect(await c.read('/orders?page=1')).toBeUndefined();
  });
});

describe('SyncQueue', () => {
  let t = 1000; const make = () => new SyncQueue(createMemoryStore(), { userId: 'u', tenantId: 't' }, () => t);
  const action = (path = '/deliveries/1/complete') => ({ label: 'Complete delivery', method: 'POST' as const, path, body: { otp: '1' } });
  beforeEach(() => { t = 1000; });

  it('refuses to queue financial operations', async () => {
    for (const path of ['/checkout', '/payments', '/payout-approvals/1/approve', '/service-bookings']) await expect(make().enqueue(action(path))).rejects.toThrow(/internet connection/);
  });
  it('sends in order and removes only what the server accepted', async () => {
    const q = make(); await q.enqueue(action('/deliveries/1/start')); await q.enqueue(action());
    const sent: string[] = []; const r = await q.flush(async (a) => { sent.push(a.path); return { status: 200 }; });
    expect(sent).toEqual(['/deliveries/1/start', '/deliveries/1/complete']); expect(r).toMatchObject({ remaining: 0 }); expect(r.synced).toHaveLength(2);
  });
  it('keeps the idempotency key across retries and backs off', async () => {
    const q = make(); await q.enqueue(action()); const keys: string[] = [];
    await q.flush(async (a) => { keys.push(a.idempotencyKey); throw new Error('offline'); });
    await q.flush(async (a) => { keys.push(a.idempotencyKey); return { status: 200 }; });
    expect(keys).toHaveLength(1); expect((await q.list())[0]).toMatchObject({ status: 'PENDING', attempts: 0, lastError: 'offline' });
    t += 2_000; await q.flush(async (a) => { keys.push(a.idempotencyKey); return { status: 200 }; });
    expect(keys[0]).toBe(keys[1]); expect(await q.list()).toHaveLength(0);
  });
  it('survives an expired session but not a logout', async () => {
    const store = createMemoryStore(); const me = { userId: 'u:1', tenantId: 't' }; const q = new SyncQueue(store, me); const cache = new UserCache(store, me);
    await q.enqueue(action()); await cache.write('/deliveries', [1]);
    await UserCache.purgeUser(store, me.userId, { keepQueue: true }); expect(await q.list()).toHaveLength(1); expect(await cache.read('/deliveries')).toBeUndefined();
    await UserCache.purgeUser(store, me.userId); expect(await q.list()).toHaveLength(0);
  });
  it('never gives up because there was no network, but does when the server keeps failing', async () => {
    const q = make(); await q.enqueue(action());
    for (let i = 0; i < 50; i++) { t += 300_000; await q.flush(async () => { throw new Error('offline'); }); }
    expect((await q.list())[0].status).toBe('PENDING');
    for (let i = 0; i < 8; i++) { t += 300_000; await q.flush(async () => ({ status: 503 })); }
    expect((await q.list())[0]).toMatchObject({ status: 'FAILED', attempts: 8 });
  });
  it('sends at once when asked to, without waiting for the next attempt', async () => {
    const q = make(); await q.enqueue(action()); await q.flush(async () => { throw new Error('offline'); });
    expect((await q.flush(async () => ({ status: 200 }))).remaining).toBe(1); expect((await q.flush(async () => ({ status: 200 }), { now: true })).remaining).toBe(0);
  });
  it('lets a technician work a whole visit without a network, but never quote or bill', () => {
    for (const p of ['/service-assignments/1/accept', '/service-visits', '/service-visits/1/diagnosis', '/service-tickets/1/photos', '/work-orders', '/work-orders/1/parts', '/work-orders/1/complete']) expect(isOfflineAllowed(p)).toBe(true);
    for (const p of ['/service-quotations', '/technicians/1/bank', '/service-tickets', '/service-tickets/1/close', '/service-visits/1', '/work-orders/1']) expect(isOfflineAllowed(p)).toBe(false);
  });
  it('parks conflicts for the user and continues', async () => {
    const q = make(); const first = await q.enqueue(action('/deliveries/1/start')); await q.enqueue(action('/deliveries/2/start'));
    const r = await q.flush(async (a) => (a.id === first.id ? { status: 409, message: 'Already delivered' } : { status: 200 }));
    expect(r.conflicts[0]).toMatchObject({ status: 'CONFLICT', lastError: 'Already delivered' }); expect(r.synced).toHaveLength(1);
    await q.retry(first.id); expect((await q.list())[0].status).toBe('PENDING');
  });
  it('shares a running flush', async () => {
    const q = make(); await q.enqueue(action()); const send = jest.fn(async () => ({ status: 200 }));
    await Promise.all([q.flush(send), q.flush(send)]); expect(send).toHaveBeenCalledTimes(1);
  });
});
