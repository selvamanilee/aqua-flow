import { sayDates } from '@aquaflow/shared';
import { ApiError, newIdempotencyKey } from '@aquaflow/api-client';
import { useSession } from '@aquaflow/auth';
import { SyncAction, SyncAttachment, SyncQueue, SyncResponse } from '@aquaflow/cache';
import { useNetworkState } from 'expo-network';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import { API_URL } from './config';
import type { LocalAction } from './expected';
import { cleanPictures, dropPicture, openPicture } from './pictures';

export interface Step { label: string; path: string; body?: Record<string, unknown>; attachment?: SyncAttachment }
export interface Note { id: number; tone: 'good' | 'bad' | 'info'; title: string; text?: string }
interface Work {
  online: boolean; /** Changes whenever screens should read again. */ version: number; refresh(): void;
  /** Steps that wait on this phone, oldest first. */ waiting: SyncAction[];
  /** Waiting steps plus those the server accepted after `since`; see expected.ts. */ stepsSince(since: number): LocalAction[];
  /** Sends a step now, or keeps it until there is a network. Throws when the server refuses it. */ run(step: Step): Promise<'done' | 'waiting'>;
  retry(id: string): Promise<void>; discard(a: SyncAction): Promise<void>;
  note: Note | null; say(tone: Note['tone'], title: string, text?: string): void; hush(): void;
}
const Context = createContext<Work | null>(null);
export function useWork(): Work { const v = useContext(Context); if (!v) throw new Error('WorkProvider is missing'); return v; }

export function WorkProvider({ children }: { children: ReactNode }) {
  const { status, client, session, tenant, store, reload } = useSession(); const net = useNetworkState();
  const connected = net.isConnected !== false; const online = connected && status !== 'offline';
  const user = session?.user.id; const tenantId = tenant?.id;
  const [version, setVersion] = useState(0); const [waiting, setWaiting] = useState<SyncAction[]>([]); const [note, setNote] = useState<Note | null>(null);
  const settled = useRef<LocalAction[]>([]); const noteId = useRef(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const say = useCallback<Work['say']>((tone, title, text) => setNote({ id: ++noteId.current, tone, title, text }), []); const hush = useCallback(() => setNote(null), []);
  const queue = useMemo(() => (user && tenantId ? new SyncQueue(store, { userId: user, tenantId }) : null), [store, user, tenantId]);

  const send = useCallback(async (a: SyncAction): Promise<SyncResponse> => {
    try {
      let body = a.body as Record<string, unknown> | undefined;
      if (a.attachment) {
        const file = await openPicture(a.attachment).catch(() => null);
        if (!file) return { status: 410, message: 'The picture is no longer on this phone. Take it again.' };
        body = { ...body, [a.attachment.field]: (await client.upload(file, a.attachment.purpose, a.attachment.name, `${a.idempotencyKey}-file`)).id };
      }
      await client.request(a.method, a.path, { body, idempotencyKey: a.idempotencyKey }); return { status: 200 };
    } catch (e) { return e instanceof ApiError ? { status: e.status, message: e.message } : { status: 0, message: 'No connection' }; }
  }, [client]);
  /** Steps whose sender still looks at the form: a refusal is told there and nowhere else. */
  const asked = useRef(new Set<string>());
  const list = useCallback(async () => { const all = queue ? await queue.list() : []; setWaiting(all.filter((a) => a.status !== 'CONFLICT' || !asked.current.has(a.id))); return all; }, [queue]);
  const flush = useCallback(async (now: boolean) => {
    if (!queue || !client.tenantId) return null;
    const r = await queue.flush(send, { now }); const at = Date.now();
    if (r.synced.length) { for (const a of r.synced) if (a.attachment) dropPicture(a.attachment.uri); settled.current = [...settled.current, ...r.synced.map((a) => ({ ...a, syncedAt: at }))].slice(-60); }
    await list(); if (r.synced.length || r.conflicts.length) refresh();
    return r;
  }, [queue, client, send, list, refresh]);

  const background = useCallback(async () => {
    if (!queue || !(await queue.list()).length) return; const r = await flush(true); if (!r) return;
    if (r.conflicts.length) say('bad', `${r.conflicts[0].label}: not accepted`, r.conflicts[0].lastError);
    else if (r.synced.length) say('good', r.synced.length === 1 ? 'Sent' : `${r.synced.length} steps sent`, r.synced.length === 1 ? r.synced[0].label : undefined);
  }, [queue, flush, say]);
  // Tidy up once per sign-in, then send whatever was left from last time.
  useEffect(() => { settled.current = []; void list().then((all) => cleanPictures(new Set(all.flatMap((a) => (a.attachment ? [a.attachment.uri] : []))))); }, [list]);
  useEffect(() => { if (status === 'ready' && connected) { void background(); refresh(); } if (status === 'offline' && connected) void reload(); }, [status, connected, background, refresh, reload]);
  useEffect(() => { const t = setInterval(() => { if (status === 'ready') void background(); }, 30_000); return () => clearInterval(t); }, [background, status]);
  useEffect(() => { const s = AppState.addEventListener('change', (state) => { if (state === 'active') { refresh(); void background(); } }); return () => s.remove(); }, [refresh, background]);

  const run = useCallback<Work['run']>(async ({ label, path, body, attachment }) => {
    if (!queue) throw new Error('Sign in first');
    const a = await queue.enqueue({ label, method: 'POST', path, body, attachment, idempotencyKey: newIdempotencyKey() }); asked.current.add(a.id);
    // A flush that is already running may have listed the queue before this step was added, so look again.
    try { for (let i = 0; i < 3; i++) {
      await flush(true); const mine = (await queue.list()).find((x) => x.id === a.id);
      if (!mine) return 'done';
      if (mine.status === 'CONFLICT') { await queue.discard(a.id); await list(); throw new Error(mine.lastError); } // the person is right here and can correct it
      if (mine.lastError) break;
    } } finally { asked.current.delete(a.id); }
    await list(); refresh(); return 'waiting';
  }, [queue, flush, list, refresh]);
  const retry = useCallback(async (id: string) => { await queue?.retry(id); await flush(true); }, [queue, flush]);
  const discard = useCallback(async (a: SyncAction) => { await queue?.discard(a.id); if (a.attachment) dropPicture(a.attachment.uri); await list(); refresh(); }, [queue, list, refresh]);
  const stepsSince = useCallback((since: number): LocalAction[] => [...settled.current.filter((a) => (a.syncedAt ?? 0) >= since), ...waiting], [waiting]);

  // The socket only hints that something changed. Screens then read again through the API.
  useEffect(() => {
    if (status !== 'ready' || !user) return;
    const socket = io(API_URL, { path: '/ws', transports: ['websocket'], auth: (cb) => cb({ token: client.getAccessToken() }), reconnectionDelayMax: 30_000 });
    let timer: ReturnType<typeof setTimeout> | undefined; let before = false;
    socket.onAny((event: string, data: { title?: string; body?: string }) => {
      if (event === 'ready' && !before) { before = true; return; }
      if (event === 'notification' && data.title) say('info', sayDates(data.title), data.body && sayDates(data.body));
      clearTimeout(timer); timer = setTimeout(refresh, 400);
    });
    socket.on('disconnect', (reason) => { if (reason === 'io server disconnect') setTimeout(() => void client.get('/notifications/unread-count').then(() => socket.connect()).catch(() => undefined), 2_000); });
    return () => { clearTimeout(timer); socket.close(); };
  }, [status, client, user, tenantId, refresh, say]);

  const value = useMemo<Work>(() => ({ online, version, refresh, waiting, stepsSince, run, retry, discard, note, say, hush }), [online, version, refresh, waiting, stepsSince, run, retry, discard, note, say, hush]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
