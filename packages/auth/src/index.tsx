import { AquaClient, ApiError } from '@aquaflow/api-client';
import { KeyValueStore, UserCache } from '@aquaflow/cache';
import type { ApiScope, Permission, SessionInfo, SessionTenant } from '@aquaflow/types';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

export type SessionStatus = 'loading' | 'anonymous' | 'ready' | 'offline';
export interface Credentials { identifier: string; password: string }
export interface Registration { fullName: string; email?: string; phone?: string; password: string; asCustomer?: boolean }
export interface SessionValue {
  status: SessionStatus; client: AquaClient; session: SessionInfo | null; tenant: SessionTenant | null; permissions: ReadonlySet<string>; roles: string[]; store: KeyValueStore; cache: UserCache | null;
  /** Hides what the person cannot use. The API decides; this never grants anything. */
  can(...anyOf: Permission[]): boolean;
  login(c: Credentials): Promise<void>; register(r: Registration): Promise<void>; logout(): Promise<void>; selectTenant(id: string): void; reload(): Promise<void>;
}
const Context = createContext<SessionValue | null>(null);
export function useSession(): SessionValue { const v = useContext(Context); if (!v) throw new Error('SessionProvider is missing'); return v; }

export function permissionsOf(scope: ApiScope, s: SessionInfo | null, tenantId: string | null): string[] {
  if (!s) return [];
  return scope === 'platform' ? s.platform?.permissions ?? [] : scope === 'customer' ? s.customer?.permissions ?? [] : s.tenants.find((t) => t.id === tenantId)?.permissions ?? [];
}
export function rolesOf(scope: ApiScope, s: SessionInfo | null, tenantId: string | null): string[] {
  if (!s) return [];
  return scope === 'platform' ? s.platform?.roles ?? [] : scope === 'customer' ? (s.customer ? [s.customer.type === 'CORPORATE' ? 'CORPORATE_CUSTOMER' : 'CUSTOMER'] : []) : s.tenants.find((t) => t.id === tenantId)?.roles ?? [];
}
export interface SessionProviderProps {
  client: AquaClient; store: KeyValueStore; children: ReactNode;
  /** Which of the person's businesses this app serves, in order of preference. */
  acceptTenant?: (t: SessionTenant) => boolean;
  /** A phone keeps work that was not sent yet when a session merely expires. Logging out always removes it. */
  keepUnsent?: boolean;
  /** Remembers the chosen business; only an id is stored. */
  preference?: { get(key: string): string | null | Promise<string | null>; set(key: string, value: string): void };
}
const LAST_SESSION = 'last-session';

export function SessionProvider({ client, store, children, acceptTenant, preference, keepUnsent = false }: SessionProviderProps): ReactNode {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [tenantId, setTenantId] = useState<string | null>(null);
  const channel = useRef<{ postMessage(m: unknown): void; close(): void } | null>(null);
  const current = useRef<SessionInfo | null>(null);

  const adopt = useCallback(async (s: SessionInfo) => {
    let chosen: string | null = null;
    if (client.scope === 'tenant') {
      const mine = s.tenants.filter((t) => !acceptTenant || acceptTenant(t)); const last = await preference?.get(`tenant:${s.user.id}`);
      chosen = (mine.find((t) => t.id === last) ?? mine[0])?.id ?? null;
    }
    client.tenantId = chosen; current.current = s; setTenantId(chosen); setSession(s); setStatus('ready');
  }, [client, acceptTenant, preference]);
  const forget = useCallback(async (keepQueue = false) => {
    const id = current.current?.user.id ?? (await store.get<SessionInfo>(LAST_SESSION))?.user.id; current.current = null; client.tenantId = null; setSession(null); setTenantId(null); setStatus('anonymous');
    if (id) await UserCache.purgeUser(store, id, { keepQueue });
    await store.delete(LAST_SESSION);
  }, [client, store]);
  const reload = useCallback(async () => {
    try { const s = await client.restore(); if (s) { await adopt(s); await store.set(LAST_SESSION, s); } else await forget(keepUnsent); } catch (e) {
      // Without a network the person keeps seeing their own cached pages. Nothing can be confirmed until the server answers.
      const last = e instanceof ApiError && e.temporary ? await store.get<SessionInfo>(LAST_SESSION) : undefined;
      if (last) { await adopt(last); setStatus('offline'); } else setStatus('anonymous');
    }
  }, [client, adopt, forget, store, keepUnsent]);

  useEffect(() => {
    void reload();
    if (typeof BroadcastChannel === 'undefined') return;
    const c = new BroadcastChannel(`aquaflow-session-${client.scope}`); channel.current = c;
    c.onmessage = (e: { data: unknown }) => { if (e.data === 'logout') void forget(); if (e.data === 'login') void reload(); };
    return () => c.close();
  }, [reload, forget, client]);
  useEffect(() => {
    if (status !== 'offline' || typeof window === 'undefined' || !window.addEventListener) return;
    const back = () => void reload(); window.addEventListener('online', back); const again = setInterval(back, 20_000); return () => { window.removeEventListener('online', back); clearInterval(again); };
  }, [status, reload]);

  const value = useMemo<SessionValue>(() => {
    const permissions = new Set(permissionsOf(client.scope, session, tenantId));
    return {
      status, client, session, store, permissions, tenant: session?.tenants.find((t) => t.id === tenantId) ?? null, roles: rolesOf(client.scope, session, tenantId),
      cache: session ? new UserCache(store, { userId: session.user.id, tenantId }) : null,
      can: (...anyOf) => !anyOf.length || anyOf.some((p) => permissions.has(p)),
      async login(c) { const s = await client.login(c.identifier, c.password); await adopt(s); await store.set(LAST_SESSION, s); channel.current?.postMessage('login'); },
      async register(r) { const s = await client.register(r); await adopt(s); await store.set(LAST_SESSION, s); channel.current?.postMessage('login'); },
      async logout() { try { await client.logout(); } finally { await forget(); channel.current?.postMessage('logout'); } },
      selectTenant(id) { if (!session?.tenants.some((t) => t.id === id)) return; client.tenantId = id; preference?.set(`tenant:${session.user.id}`, id); setTenantId(id); },
      reload,
    };
  }, [status, session, tenantId, client, store, adopt, forget, reload, preference]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
