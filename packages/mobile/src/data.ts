import { ApiError, Query, toQuery } from '@aquaflow/api-client';
import { useSession } from '@aquaflow/auth';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useWork } from './work';

export interface Data<T> { data?: T; /** When the server was asked for this data. */ at: number; error?: ApiError; busy: boolean; reload(): Promise<void> }
const KEEP = 7 * 86_400_000;

/** Shows what is stored on this phone at once, then reads again. Without a network the stored version stays on screen, with its age. */
export function useData<T>(path: string | null, query?: Query): Data<T> {
  const { client, cache, status } = useSession(); const { version } = useWork(); const key = path ? path + toQuery(query) : null;
  const [state, setState] = useState<{ key: string | null; data?: T; at: number; error?: ApiError; busy: boolean }>({ key, at: 0, busy: !!key }); const latest = useRef(0);
  const read = useCallback(async () => {
    if (!key) return; const mine = ++latest.current; const at = Date.now(); setState((s) => (s.key === key ? { ...s, busy: true } : { key, at: 0, busy: true }));
    const stored = await cache?.read<T>(key).catch(() => undefined); if (mine !== latest.current) return;
    if (stored) setState((s) => (s.key === key && s.data !== undefined ? s : { key, data: stored.value, at: stored.storedAt, busy: true }));
    if (status === 'offline') { setState((s) => ({ ...s, busy: false, error: s.data === undefined ? new ApiError(0, 'NETWORK_UNAVAILABLE', 'This page was not opened while you were online.') : undefined })); return; }
    try {
      const data = await client.get<T>(key); if (mine !== latest.current) return;
      setState({ key, data, at, busy: false }); void cache?.write(key, data, KEEP).catch(() => undefined);
    } catch (e) {
      if (mine !== latest.current) return; const error = e instanceof ApiError ? e : new ApiError(0, 'UNKNOWN', 'This could not be loaded.');
      setState((s) => (error.temporary ? { ...s, busy: false, error } : { key, at, busy: false, error }));
    }
  }, [key, client, cache, status]);
  useEffect(() => { void read(); }, [read, version]);
  const seen = useRef(false);
  useFocusEffect(useCallback(() => { if (seen.current) void read(); seen.current = true; }, [read]));
  return state.key === key ? { ...state, reload: read } : { at: 0, busy: !!key, reload: read };
}

/** Puts every row of a list where its own page looks for it, so a stop opens without a network even if it was never opened before. */
export function usePrime(prefix: string, rows: { id: string }[] | undefined): void {
  const { cache } = useSession();
  useEffect(() => { if (cache && rows) void (async () => { for (const r of rows) { const key = `${prefix}/${r.id}`; const old = await cache.read<object>(key); await cache.write(key, { ...old?.value, ...r }, KEEP); } })().catch(() => undefined); }, [cache, prefix, rows]);
}
