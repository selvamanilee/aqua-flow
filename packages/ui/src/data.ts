'use client';
import { ApiError, Query, toQuery } from '@aquaflow/api-client';
import { useSession } from '@aquaflow/auth';
import { useCallback, useEffect, useRef, useState } from 'react';

interface Entry { data: unknown; at: number }
const FRESH_MS = 15_000;
const memory = new Map<string, Entry>(); const inflight = new Map<string, Promise<unknown>>(); const listeners = new Set<(prefix: string) => void>();

/** Re-reads every visible request whose path starts with `prefix`; '' refreshes the whole page. */
export function invalidate(...prefixes: string[]): void {
  for (const p of prefixes) { for (const key of [...memory.keys()]) if (key.split('|')[1].startsWith(p)) memory.delete(key); for (const l of [...listeners]) l(p); }
}
export function forgetEverything(): void { memory.clear(); inflight.clear(); }

export interface ApiState<T> { data: T | undefined; error: ApiError | undefined; loading: boolean; refreshing: boolean; /** Shown from this device because the server could not be reached. */ savedAt: number | null; reload: () => Promise<void> }
/** Reads from the API with a short memory cache. With `offline`, the last answer is kept on the device for this user only. */
export function useApi<T = any>(path: string | null, query?: Query, options: { offline?: boolean } = {}): ApiState<T> {
  const { client, session, tenant, cache, status } = useSession();
  const url = path === null ? null : path + toQuery(query); const key = url === null ? null : `${session?.user.id ?? '-'}:${tenant?.id ?? '-'}|${url}`;
  const [state, setState] = useState<{ key: string | null; data?: T; error?: ApiError; busy: boolean; savedAt: number | null }>(() => ({ key, data: key ? (memory.get(key)?.data as T) : undefined, busy: true, savedAt: null }));
  const live = useRef(key); live.current = key; const offline = options.offline;
  const load = useCallback(async (force = false) => {
    if (!key || !url) return;
    const hit = memory.get(key);
    if (hit && !force && Date.now() - hit.at < FRESH_MS) { setState({ key, data: hit.data as T, busy: false, savedAt: null }); return; }
    setState((s) => (s.key === key ? { ...s, busy: true } : { key, data: hit?.data as T, busy: true, savedAt: null }));
    try {
      const run = inflight.get(key) ?? client.get<T>(url).finally(() => inflight.delete(key)); inflight.set(key, run);
      const data = (await run) as T; memory.set(key, { data, at: Date.now() });
      if (offline) void cache?.write(url, data, 24 * 3_600_000);
      if (live.current === key) setState({ key, data, busy: false, savedAt: null });
    } catch (e) {
      const error = e instanceof ApiError ? e : new ApiError(0, 'UNEXPECTED', 'Something went wrong while loading this page');
      const saved = offline && error.offline ? await cache?.read<T>(url) : undefined;
      if (live.current === key) setState((s) => (saved ? { key, data: saved.value, busy: false, savedAt: saved.storedAt } : { key, data: s.key === key ? s.data : undefined, error, busy: false, savedAt: null }));
    }
  }, [key, url, client, cache, offline]);
  useEffect(() => { if (status !== 'loading') void load(); }, [load, status]);
  useEffect(() => { const l = (prefix: string) => { if (url?.startsWith(prefix)) void load(true); }; listeners.add(l); return () => { listeners.delete(l); }; }, [url, load]);
  const mine = state.key === key;
  return { data: mine ? state.data : undefined, error: mine ? state.error : undefined, loading: !!key && (!mine || (state.busy && state.data === undefined)), refreshing: mine && state.busy && state.data !== undefined, savedAt: mine ? state.savedAt : null, reload: () => load(true) };
}
/** Runs one action at a time and turns failures into a message the person can act on. */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>): { run: (...args: A) => Promise<R | undefined>; busy: boolean; error: ApiError | null; clear: () => void } {
  const [busy, setBusy] = useState(false); const [error, setError] = useState<ApiError | null>(null); const lock = useRef(false); const latest = useRef(fn); latest.current = fn;
  const run = useCallback(async (...args: A) => {
    if (lock.current) return undefined;
    lock.current = true; setBusy(true); setError(null);
    try { return await latest.current(...args); } catch (e) { setError(e instanceof ApiError ? e : new ApiError(0, 'UNEXPECTED', e instanceof Error ? e.message : 'Something went wrong')); return undefined; } finally { lock.current = false; setBusy(false); }
  }, []);
  return { run, busy, error, clear: () => setError(null) };
}
/** Keeps half-finished input on this device until it is sent. Never use it for passwords, codes or bank details. */
export function useDraft<T>(key: string | null, value: T, restore: (v: T) => void): { discard: () => void } {
  const { cache } = useSession(); const ready = useRef(false); const back = useRef(restore); back.current = restore;
  useEffect(() => { ready.current = false; if (!key || !cache) return; let on = true; void cache.read<T>(`draft:${key}`).then((d) => { if (on && d) back.current(d.value); ready.current = true; }); return () => { on = false; }; }, [key, cache]);
  useEffect(() => { if (!key || !cache || !ready.current) return; const t = setTimeout(() => void cache.write(`draft:${key}`, value, 7 * 86_400_000), 400); return () => clearTimeout(t); }, [key, cache, value]);
  return { discard: () => { if (key) void cache?.invalidate(`draft:${key}`); } };
}
