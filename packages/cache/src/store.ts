/** Storage-agnostic key/value contract behind the Level 2 (on-device) cache. */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  entries<T>(prefix: string): Promise<[string, T][]>;
  deletePrefix(prefix: string): Promise<void>;
}

export function createMemoryStore(): KeyValueStore {
  const map = new Map<string, unknown>();
  return {
    get: async <T>(key: string) => map.get(key) as T | undefined,
    set: async (key, value) => void map.set(key, value),
    delete: async (key) => void map.delete(key),
    entries: async <T>(prefix: string) => [...map].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)) as [string, T][],
    deletePrefix: async (prefix) => { for (const k of [...map.keys()]) if (k.startsWith(prefix)) map.delete(k); },
  };
}

const request = <T>(r: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export function createIndexedDbStore(name = 'aquaflow'): KeyValueStore {
  let opening: Promise<IDBDatabase> | undefined;
  const open = () =>
    (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => {
        r.result.onversionchange = () => { r.result.close(); opening = undefined; };
        resolve(r.result);
      };
      r.onerror = () => { opening = undefined; reject(r.error); };
    }));
  const range = (prefix: string) => IDBKeyRange.bound(prefix, prefix + '\uffff');
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => Promise<T>) => fn((await open()).transaction('kv', mode).objectStore('kv'));
  return {
    get: <T>(key: string) => run('readonly', (s) => request(s.get(key) as IDBRequest<T | undefined>)),
    set: async (key, value) => { await run('readwrite', (s) => request(s.put(value, key))); },
    delete: async (key) => { await run('readwrite', (s) => request(s.delete(key))); },
    entries: <T>(prefix: string) =>
      run('readonly', async (s) => {
        const [keys, values] = await Promise.all([request(s.getAllKeys(range(prefix))), request(s.getAll(range(prefix)))]);
        return keys.map((k, i) => [String(k), values[i] as T] as [string, T]);
      }),
    deletePrefix: async (prefix) => { await run('readwrite', (s) => request(s.delete(range(prefix)))); },
  };
}

/** Minimal surface of expo-sqlite so this package needs no native dependency. */
export interface SqliteDatabase {
  execAsync(sql: string): Promise<unknown>;
  runAsync(sql: string, params: any[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, params: any[]): Promise<T | null>;
  getAllAsync<T>(sql: string, params: any[]): Promise<T[]>;
}
/** `codec` lets the mobile apps encrypt values at rest. */
export interface ValueCodec { encode(text: string): Promise<string> | string; decode(text: string): Promise<string> | string }
const plain: ValueCodec = { encode: (t) => t, decode: (t) => t };

export function createSqliteStore(open: () => Promise<SqliteDatabase>, codec: ValueCodec = plain): KeyValueStore {
  let ready: Promise<SqliteDatabase> | undefined;
  const db = () => (ready ??= open().then(async (d) => { await d.execAsync('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)'); return d; }).catch((e) => { ready = undefined; throw e; }));
  const like = (prefix: string) => prefix.replace(/[\\%_]/g, (c) => `\\${c}`) + '%';
  return {
    get: async <T>(key: string) => {
      const row = await (await db()).getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key]);
      return row ? (JSON.parse(await codec.decode(row.value)) as T) : undefined;
    },
    set: async (key, value) => { await (await db()).runAsync('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, await codec.encode(JSON.stringify(value))]); },
    delete: async (key) => { await (await db()).runAsync('DELETE FROM kv WHERE key = ?', [key]); },
    entries: async <T>(prefix: string) => {
      const rows = await (await db()).getAllAsync<{ key: string; value: string }>("SELECT key, value FROM kv WHERE key LIKE ? ESCAPE '\\' ORDER BY key", [like(prefix)]);
      return Promise.all(rows.map(async (r) => [r.key, JSON.parse(await codec.decode(r.value)) as T] as [string, T]));
    },
    deletePrefix: async (prefix) => { await (await db()).runAsync("DELETE FROM kv WHERE key LIKE ? ESCAPE '\\'", [like(prefix)]); },
  };
}
