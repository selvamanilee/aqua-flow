'use client';
import { ApiError, newIdempotencyKey } from '@aquaflow/api-client';
import { SyncAction, SyncQueue } from '@aquaflow/cache';
import { invalidate, useApi, useDesk, useSession } from '@aquaflow/ui';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

/** What a visitor put aside before signing in. It holds no personal data, and prices are asked again at sign-in. */
export interface GuestLine { variantId: string; quantity: number; name: string; variant: string; slug: string; price: string; seller: string; productType: string; image: string | null }
interface Shop {
  pin: string; setPin(v: string): void;
  count: number; guest: GuestLine[]; setGuest(variantId: string, quantity: number): void; add(line: GuestLine): Promise<void>;
  waiting: SyncAction[]; /** Sends now, or keeps the change on this device until the connection is back. */ send(label: string, method: SyncAction['method'], path: string, body?: unknown): Promise<'sent' | 'waiting'>; retry(a: SyncAction): void; discard(a: SyncAction): void;
}
const Context = createContext<Shop | null>(null);
export function useShop(): Shop { const v = useContext(Context); if (!v) throw new Error('ShopProvider is missing'); return v; }
const GUEST = 'aq-guest-cart'; const PIN = 'aq-pin';
const read = <T,>(key: string, or: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? '') as T; } catch { return or; } };

export function ShopProvider({ children }: { children: ReactNode }) {
  const { status, client, session, store } = useSession(); const { toast } = useDesk(); const user = session?.user.id ?? null; const signedIn = status === 'ready' || status === 'offline';
  const [pin, keepPin] = useState(''); const [guest, keepGuest] = useState<GuestLine[]>([]); const [waiting, setWaiting] = useState<SyncAction[]>([]); const [ready, setReady] = useState(false);
  useEffect(() => { keepPin(read<string>(PIN, '')); keepGuest(read<GuestLine[]>(GUEST, [])); setReady(true); }, []);
  const setPin = useCallback((v: string) => { keepPin(v); localStorage.setItem(PIN, JSON.stringify(v)); }, []);
  const saveGuest = useCallback((next: GuestLine[]) => { keepGuest(next); if (next.length) localStorage.setItem(GUEST, JSON.stringify(next)); else localStorage.removeItem(GUEST); }, []);
  const cart = useApi<any>(signedIn ? '/carts/current' : null, undefined, { offline: true });

  const queue = useMemo(() => (user ? new SyncQueue(store, { userId: user }) : null), [user, store]);
  const refresh = useCallback(async () => setWaiting(queue ? await queue.list() : []), [queue]);
  const flush = useCallback(async () => {
    if (!queue || !(await queue.list()).length) return;
    const r = await queue.flush(async (a) => { try { await client.request(a.method, a.path, { body: a.body, idempotencyKey: a.idempotencyKey }); return { status: 200 }; } catch (e) { return e instanceof ApiError ? { status: e.status, message: e.message } : { status: 0 }; } });
    if (r.synced.length) { toast(r.synced.length === 1 ? 'Your saved change was sent' : `${r.synced.length} saved changes were sent`); invalidate('/'); }
    if (r.conflicts.length) toast('A saved change could not be applied', 'bad', r.conflicts[0].lastError);
    await refresh();
  }, [queue, client, toast, refresh]);
  useEffect(() => { void refresh(); void flush(); const t = setInterval(() => void flush(), 30_000); const go = () => void flush(); window.addEventListener('online', go); return () => { clearInterval(t); window.removeEventListener('online', go); }; }, [refresh, flush, status]);
  const send = useCallback<Shop['send']>(async (label, method, path, body) => {
    const idempotencyKey = newIdempotencyKey(); // the same key later, so a lost answer never doubles the change
    try { await client.request(method, path, { body, idempotencyKey }); return 'sent'; } catch (e) {
      if (!(e instanceof ApiError) || !e.offline || !queue) throw e;
      await queue.enqueue({ label, method, path, body, idempotencyKey }); await refresh(); toast('Saved on this device', 'info', 'We send it as soon as you are back online.'); return 'waiting';
    }
  }, [client, queue, refresh, toast]);

  // The visitor's basket moves into the account once. The server then checks price and stock of every line.
  const moving = useRef(false);
  useEffect(() => {
    if (status !== 'ready' || !session?.customer || !ready || moving.current) return; const lines = read<GuestLine[]>(GUEST, []); if (!lines.length) return; moving.current = true;
    void (async () => {
      const left: GuestLine[] = []; for (const l of lines) try { await client.post('/carts/current/items', { variantId: l.variantId, quantity: l.quantity }); } catch (e) { if (e instanceof ApiError && e.temporary) left.push(l); else toast(`${l.name} could not be moved to your cart`, 'bad', e instanceof Error ? e.message : undefined); }
      saveGuest(left); invalidate('/carts'); moving.current = false;
    })();
  }, [status, session, ready, client, saveGuest, toast]);

  const setGuest = useCallback((id: string, quantity: number) => saveGuest(quantity > 0 ? guest.map((l) => (l.variantId === id ? { ...l, quantity } : l)) : guest.filter((l) => l.variantId !== id)), [guest, saveGuest]);
  const add = useCallback(async (line: GuestLine) => {
    if (!signedIn) { const had = guest.find((l) => l.variantId === line.variantId); saveGuest(had ? guest.map((l) => (l === had ? { ...l, quantity: l.quantity + line.quantity } : l)) : [...guest, line]); toast('Added to your cart', 'good', `${line.quantity} × ${line.name}`); return; }
    if ((await send(`Add ${line.quantity} × ${line.name} to the cart`, 'POST', '/carts/current/items', { variantId: line.variantId, quantity: line.quantity })) === 'sent') { invalidate('/carts'); toast('Added to your cart', 'good', `${line.quantity} × ${line.name}`); }
  }, [signedIn, guest, saveGuest, send, toast]);

  const count = signedIn ? cart.data?.itemCount ?? 0 : guest.reduce((n, l) => n + l.quantity, 0);
  const value = useMemo<Shop>(() => ({ pin, setPin, count, guest, setGuest, add, waiting, send, retry: (a) => void queue?.retry(a.id).then(flush), discard: (a) => void queue?.discard(a.id).then(refresh) }), [pin, setPin, count, guest, setGuest, add, waiting, send, queue, flush, refresh]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
