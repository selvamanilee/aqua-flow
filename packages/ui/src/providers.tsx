'use client';
import { THEME_KEY } from './theme';
import { AquaClient } from '@aquaflow/api-client';
import { SessionProvider, useSession } from '@aquaflow/auth';
import { createIndexedDbStore, createMemoryStore, KeyValueStore } from '@aquaflow/cache';
import type { ApiScope, SessionTenant } from '@aquaflow/types';
import { PrimeReactProvider } from 'primereact/api';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { forgetEverything, invalidate } from './data';
import { DeskProvider, useDesk } from './overlay';
import { prime } from './prime';

export type Theme = 'light' | 'dark' | 'system';
/** Runs before the first paint, so the page never flashes in the wrong theme. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>('system');
  useEffect(() => { setTheme((localStorage.getItem(THEME_KEY) as Theme | null) ?? 'system'); }, []);
  return [theme, (t) => { setTheme(t); localStorage.setItem(THEME_KEY, t); document.documentElement.dataset.theme = t === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t; }];
}
const preference = { get: (k: string) => localStorage.getItem(`aq-${k}`), set: (k: string, v: string) => localStorage.setItem(`aq-${k}`, v) };

/** Pushes only say "something changed". The page then asks the API again, so permissions are checked on every read. */
function Realtime(): null {
  const { status, client, tenant, session } = useSession(); const { toast } = useDesk(); const say = useRef(toast); say.current = toast;
  const user = session?.user.id;
  useEffect(() => {
    forgetEverything(); if (status !== 'ready' || !user) return;
    // A host without standing connections: look again regularly, but only while somebody is looking.
    if (process.env.NEXT_PUBLIC_REALTIME_URL === 'off') { const look = setInterval(() => { if (document.visibilityState === 'visible') invalidate('/'); }, 45_000); return () => clearInterval(look); }
    const socket = io(process.env.NEXT_PUBLIC_REALTIME_URL ?? 'http://localhost:4000', { path: '/ws', transports: ['websocket'], auth: (cb) => cb({ token: client.getAccessToken() }), reconnectionDelayMax: 30_000 });
    let timer: ReturnType<typeof setTimeout> | undefined; let before = false;
    socket.onAny((event: string, data: any) => {
      if (event === 'ready' && !before) { before = true; return; } // a later 'ready' follows a gap in which hints were lost
      if (event === 'notification') say.current(data.title, 'info', data.body);
      clearTimeout(timer); timer = setTimeout(() => invalidate('/'), 400);
    });
    // The server closes the socket when the token expires. The next request renews it, then we connect again.
    socket.on('disconnect', (reason) => { if (reason === 'io server disconnect') setTimeout(() => void client.get('/notifications/unread-count').then(() => socket.connect()).catch(() => undefined), 2_000); });
    return () => { clearTimeout(timer); socket.close(); };
  }, [status, client, user, tenant?.id]);
  return null;
}
export function AppProviders({ scope, acceptTenant, children }: { scope: ApiScope; acceptTenant?: (t: SessionTenant) => boolean; children: ReactNode }) {
  const [parts] = useState<{ client: AquaClient; store: KeyValueStore }>(() => ({ client: new AquaClient({ baseUrl: '', scope, onSessionExpired: () => { forgetEverything(); window.location.reload(); } }), store: typeof indexedDB === 'undefined' ? createMemoryStore() : createIndexedDbStore() }));
  return <PrimeReactProvider value={prime}><SessionProvider client={parts.client} store={parts.store} acceptTenant={acceptTenant} preference={preference}><DeskProvider><Realtime />{children}</DeskProvider></SessionProvider></PrimeReactProvider>;
}
