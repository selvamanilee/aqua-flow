'use client';
import { useSession } from '@aquaflow/auth';
import type { Page, Permission } from '@aquaflow/types';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { Button, Empty, Skeleton } from './bits';
import { invalidate, useApi } from './data';
import { ago, cx, label } from './format';
import { Mark } from './kolam';
import { Overlay } from './overlay';
import { Theme, useTheme } from './providers';

export interface NavItem { path: string; label: string; icon: string; can?: Permission[] }
export interface NavGroup { title?: string; items: NavItem[] }

/** A small menu that closes on Escape, on a click elsewhere and after a choice. */
export function Popover({ button, label: name, children, className, align = 'right' }: { button: ReactNode; label: string; children: (close: () => void) => ReactNode; className?: string; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null); const trigger = useRef<HTMLButtonElement>(null); const close = () => setOpen(false);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', out); document.addEventListener('keydown', esc); return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc); };
  }, [open]);
  return <div ref={box} className="relative"><button ref={trigger} type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={className ?? 'icon-btn'}>{button}<span className="sr-only">{name}</span></button>{open && <div className={cx('p-list absolute top-full z-50 mt-1.5 w-max max-w-[calc(100vw-2rem)]', align === 'right' ? 'right-0' : 'left-0')}>{children(close)}</div>}</div>;
}
export function ThemeSwitch() {
  const [theme, set] = useTheme(); const icons: Record<Theme, string> = { light: 'pi-sun', dark: 'pi-moon', system: 'pi-desktop' };
  return <fieldset className="flex items-center gap-1 px-3 py-2"><legend className="sr-only">Theme</legend>{(['light', 'dark', 'system'] as const).map((t) => <button key={t} type="button" aria-pressed={theme === t} onClick={() => set(t)} className={cx('flex flex-1 items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-sm', theme === t ? 'border-water bg-water-wash font-semibold' : 'border-line-strong')}><i className={cx('pi', icons[t])} aria-hidden />{label(t)}</button>)}</fieldset>;
}
interface Note { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }
export function NoteList({ items, onPick }: { items: Note[]; onPick?: () => void }) {
  const { client } = useSession(); const router = useRouter();
  const pick = async (n: Note) => { onPick?.(); if (!n.readAt) { await client.post(`/notifications/${n.id}/read`).catch(() => undefined); invalidate('/notifications'); } if (n.link) router.push(n.link); };
  return <ul className="divide-y divide-line">{items.map((n) => <li key={n.id}><button type="button" onClick={() => void pick(n)} className="flex w-full gap-3 px-4 py-3 text-left hover:bg-water-wash"><span aria-hidden className={cx('mt-2 h-2 w-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-turmeric')} /><span className="min-w-0"><span className={cx('block', !n.readAt && 'font-semibold')}>{n.title}{!n.readAt && <span className="sr-only"> (new)</span>}</span><span className="block text-[.9375rem] text-ink-2">{n.body}</span><span className="block text-sm text-ink-3">{ago(n.createdAt)}</span></span></button></li>)}</ul>;
}
export function Bell({ className }: { className?: string }) {
  const { client } = useSession(); const count = useApi<{ count?: number; unread?: number }>('/notifications/unread-count'); const unread = count.data?.count ?? count.data?.unread ?? 0;
  return <Popover label={unread ? `Notifications, ${unread} new` : 'Notifications'} className={className} button={<span className="relative"><i className="pi pi-bell text-lg" aria-hidden />{unread > 0 && <span aria-hidden className="num absolute -top-2 -right-2.5 grid h-[1.125rem] min-w-[1.125rem] place-items-center rounded-full bg-turmeric px-1 text-xs leading-none font-bold text-[#0d2126]">{unread > 99 ? '99+' : unread}</span>}</span>}>{(close) => <BellPanel close={close} readAll={async () => { await client.post('/notifications/read-all'); invalidate('/notifications'); }} />}</Popover>;
}
function BellPanel({ close, readAll }: { close: () => void; readAll: () => Promise<void> }) {
  const { data, loading } = useApi<Page<Note>>('/notifications', { pageSize: 8 });
  return <div className="w-[min(24rem,calc(100vw-2.5rem))]"><div className="flex items-center justify-between px-4 py-2"><h2 className="text-lg">Notifications</h2><button type="button" className="link text-[.9375rem]" onClick={() => void readAll()}>Mark all as read</button></div><div className="max-h-[60vh] overflow-y-auto border-y border-line">{loading ? <Skeleton rows={4} /> : data?.data.length ? <NoteList items={data.data} onPick={close} /> : <p className="px-4 py-6 text-ink-2">Nothing new. Updates about your work appear here.</p>}</div><Link href="/notifications" onClick={close} className="link block px-4 py-2.5">See all notifications</Link></div>;
}
function Nav({ groups, onPick }: { groups: NavGroup[]; onPick?: () => void }) {
  const { can } = useSession(); const path = usePathname(); const all = groups.flatMap((g) => g.items).map((i) => i.path); const active = all.filter((p) => path === p || (p !== '/' && path.startsWith(`${p}/`))).sort((a, b) => b.length - a.length)[0];
  return <nav aria-label="Main" className="grid gap-4 px-3 pb-6">{groups.map((g, i) => { const items = g.items.filter((x) => !x.can || can(...x.can)); return items.length ? <div key={g.title ?? i}>{g.title && <h2 className="px-3 pb-1 text-[.9063rem] font-medium text-kolam/65">{g.title}</h2>}<ul className="grid gap-px">{items.map((x) => <li key={x.path}><Link href={x.path} onClick={onPick} aria-current={x.path === active ? 'page' : undefined} className={cx('flex items-center gap-3 rounded-md px-3 py-[.4375rem] no-underline', x.path === active ? 'bg-kolam/14 font-semibold text-kolam' : 'text-kolam/85 hover:bg-kolam/8 hover:text-kolam')}><i className={cx('pi w-4 text-center text-[.9375rem]', x.icon)} aria-hidden />{x.label}</Link></li>)}</ul></div> : null; })}</nav>;
}
export function ConsoleShell({ product, groups, tenants, children }: { product: string; groups: NavGroup[]; tenants?: { id: string; name: string }[]; children: ReactNode }) {
  const { session, tenant, roles, logout, selectTenant, status } = useSession(); const [menu, setMenu] = useState(false); const path = usePathname(); const main = useRef<HTMLElement>(null); const first = useRef(true); const router = useRouter();
  useEffect(() => { if (first.current) { first.current = false; return; } main.current?.focus({ preventScroll: true }); window.scrollTo(0, 0); }, [path]);
  const brand = <Link href="/" className="flex items-center gap-2.5 px-5 py-4 text-kolam no-underline" onClick={() => setMenu(false)}><Mark className="h-9 w-9" /><span><span className="block text-xl leading-tight font-semibold" style={{ fontStretch: '118%' }}>AquaFlow</span><span className="block text-[.875rem] leading-tight text-kolam/70">{product}</span></span></Link>;
  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[15.5rem_minmax(0,1fr)]">
      <a href="#main" className="skip">Skip to content</a>
      <aside className="no-print sticky top-0 hidden h-dvh overflow-y-auto bg-stone lg:block">{brand}<Nav groups={groups} /></aside>
      <Overlay open={menu} onClose={() => setMenu(false)} side="left" title={<span className="text-kolam">{product}</span>}><div className="-mx-5 -mt-2"><Nav groups={groups} onPick={() => setMenu(false)} /></div></Overlay>
      <div className="flex min-w-0 flex-col">
        <header className="no-print sticky top-0 z-40 flex h-15 items-center gap-2 border-b border-line bg-panel px-3 sm:px-6">
          <button type="button" className="icon-btn lg:hidden" aria-label="Open the menu" onClick={() => setMenu(true)}><i className="pi pi-bars text-lg" aria-hidden /></button>
          <span className="text-water lg:hidden"><Mark className="h-8 w-8" /></span>
          {tenants && tenants.length > 1 ? <label className="min-w-0"><span className="sr-only">Business</span><select className="input !w-auto max-w-[46vw] !border-transparent !bg-transparent font-semibold hover:!border-line-strong" value={tenant?.id ?? ''} onChange={(e) => { selectTenant(e.target.value); router.push('/'); }}>{tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label> : tenant && <span className="hidden truncate font-semibold sm:block">{tenant.name}</span>}
          {status === 'offline' && <span className="badge badge-warn">Offline</span>}
          <div className="ml-auto flex items-center gap-1"><Bell />
            <Popover label="Your account" className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-sunk" button={<><span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-stone text-sm font-semibold text-kolam">{session?.user.fullName.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span><span className="hidden text-left leading-tight md:block"><span className="block font-medium">{session?.user.fullName}</span><span className="block text-sm text-ink-2">{roles.map(label).join(', ')}</span></span></>}>
              {(close) => <div className="w-64"><Link href="/account" onClick={close} className="p-option flex items-center gap-2.5 no-underline"><i className="pi pi-user" aria-hidden />Your account</Link><ThemeSwitch /><button type="button" className="p-option flex w-full items-center gap-2.5 border-t border-line text-left" onClick={() => void logout()}><i className="pi pi-sign-out" aria-hidden />Sign out</button></div>}
            </Popover></div>
        </header>
        <main id="main" ref={main} tabIndex={-1} className="mx-auto w-full max-w-[84rem] flex-1 px-4 py-6 outline-none sm:px-6 sm:py-8">{children}</main>
      </div>
    </div>
  );
}
export function NotificationsPage() {
  const { client } = useSession(); const [page, setPage] = useState(1); const { data, loading } = useApi<Page<Note>>('/notifications', { page, pageSize: 20 });
  return <><div className="mb-6 flex flex-wrap items-end justify-between gap-3"><h1 className="text-[1.875rem]">Notifications</h1><Button onClick={async () => { await client.post('/notifications/read-all'); invalidate('/notifications'); }}>Mark all as read</Button></div><div className="panel">{loading ? <Skeleton /> : data?.data.length ? <NoteList items={data.data} /> : <Empty title="No notifications yet">Updates about orders, visits and payouts appear here.</Empty>}</div>{data && data.meta.totalPages > 1 && <div className="mt-4 flex gap-2"><Button disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</Button><Button disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)}>Older</Button></div>}</>;
}
