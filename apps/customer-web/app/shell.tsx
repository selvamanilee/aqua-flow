'use client';
import { ago, AppProviders, Bell, Button, cx, Empty, Loader, Mark, Popover, ThemeSwitch, useSession, Wordmark } from '@aquaflow/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { FormEvent, ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { PinButton } from './parts';
import { ShopProvider, useShop } from './state';

const MAIN = [{ href: '/shop', label: 'Water' }, { href: '/services', label: 'Purifier care' }, { href: '/sellers', label: 'Sellers' }];
export const MINE = [
  { href: '/me', label: 'Overview', icon: 'pi-home' }, { href: '/orders', label: 'Orders', icon: 'pi-shopping-cart' }, { href: '/subscriptions', label: 'Subscriptions', icon: 'pi-sync' }, { href: '/jars', label: 'Jars and deposits', icon: 'pi-replay' },
  { href: '/services/bookings', label: 'Purifier visits', icon: 'pi-wrench' }, { href: '/amc', label: 'Yearly care', icon: 'pi-calendar' }, { href: '/warranties', label: 'Warranties', icon: 'pi-shield' }, { href: '/wallet', label: 'Wallet', icon: 'pi-wallet' }, { href: '/invoices', label: 'Invoices', icon: 'pi-file' },
  { href: '/saved', label: 'Saved products', icon: 'pi-heart' }, { href: '/addresses', label: 'Addresses', icon: 'pi-map-marker' }, { href: '/support', label: 'Help', icon: 'pi-comments' }, { href: '/account', label: 'Account', icon: 'pi-user' },
];
const active = (path: string, href: string): boolean => path === href || path.startsWith(`${href}/`);

export function Providers({ children }: { children: ReactNode }) { return <AppProviders scope="customer"><ShopProvider><Frame>{children}</Frame></ShopProvider></AppProviders>; }

function Search({ className, onDone }: { className?: string; onDone?: () => void }) {
  const router = useRouter(); const { pin } = useShop(); const [q, setQ] = useState('');
  return <form role="search" className={cx('relative', className)} onSubmit={(e: FormEvent) => { e.preventDefault(); router.push(`/shop?${new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(pin && { pin }) })}`); onDone?.(); }}><i className="pi pi-search absolute top-1/2 left-3 -translate-y-1/2 text-ink-2" aria-hidden /><input type="search" aria-label="Search for water, purifiers and parts" placeholder="Jars, bottles, filters" className="input !pl-9" value={q} onChange={(e) => setQ(e.target.value)} /></form>;
}
function Frame({ children }: { children: ReactNode }) {
  const { status, session, logout } = useSession(); const { count, waiting, retry, discard } = useShop(); const path = usePathname(); const router = useRouter(); const [find, setFind] = useState(false); const main = useRef<HTMLElement>(null); const first = useRef(true);
  const inside = status === 'ready' || status === 'offline';
  useEffect(() => { if (first.current) { first.current = false; return; } setFind(false); main.current?.focus({ preventScroll: true }); }, [path]);
  useEffect(() => { if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') void navigator.serviceWorker.register('/sw.js').catch(() => undefined); }, []);
  if (['/login', '/register', '/forgot'].includes(path)) return children;
  const link = (l: { href: string; label: string }) => <Link key={l.href} href={l.href} aria-current={active(path, l.href) ? 'page' : undefined} className="rounded-md px-3 py-2 font-medium no-underline hover:bg-sunk aria-[current=page]:text-water">{l.label}</Link>;
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="skip">Skip to content</a>
      <header className="no-print sticky top-0 z-40 border-b border-line bg-panel"><div className="mx-auto flex h-16 max-w-[80rem] items-center gap-1 px-4 sm:px-6">
        <Link href="/" aria-label="AquaFlow, home" className="mr-3 text-water no-underline"><span className="hidden sm:inline-flex"><Wordmark /></span><Mark className="h-9 w-9 sm:hidden" /></Link>
        <nav aria-label="Shop" className="hidden items-center md:flex">{MAIN.map(link)}</nav>
        <Search className="mx-3 hidden w-64 lg:block" />
        <div className="ml-auto flex items-center gap-0.5"><Suspense><PinButton /></Suspense>
          <button type="button" className="icon-btn lg:hidden" aria-label="Search" aria-expanded={find} onClick={() => setFind(!find)}><i className="pi pi-search text-lg" aria-hidden /></button>
          {inside && <Bell />}
          <Link href="/cart" className="icon-btn relative" aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}><i className="pi pi-shopping-cart text-xl" aria-hidden />{count > 0 && <span className="num absolute -top-0.5 -right-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-turmeric px-1 text-xs font-semibold text-[#0f2b31]">{count}</span>}</Link>
          {inside ? <Popover label="Your account" className="ml-1 grid h-9 w-9 place-items-center rounded-full bg-stone text-sm font-semibold text-kolam" button={<span aria-hidden>{session?.user.fullName.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>}>{(close) => <div className="max-h-[70dvh] w-64 overflow-y-auto">{MINE.map((m) => <Link key={m.href} href={m.href} onClick={close} className="p-option flex items-center gap-2.5 no-underline"><i className={`pi ${m.icon}`} aria-hidden />{m.label}</Link>)}<ThemeSwitch /><button type="button" className="p-option flex w-full items-center gap-2.5 border-t border-line text-left" onClick={() => void logout().then(() => router.push('/'))}><i className="pi pi-sign-out" aria-hidden />Sign out</button></div>}</Popover>
            : status === 'anonymous' && <Link href="/login" className="btn btn-secondary btn-sm ml-1.5">Sign in</Link>}
        </div></div>{find && <div className="border-t border-line px-4 py-3 lg:hidden"><Search onDone={() => setFind(false)} /></div>}</header>
      {(status === 'offline' || waiting.length > 0) && <div role="status" className="no-print bg-warn-wash"><div className="mx-auto grid max-w-[80rem] gap-1.5 px-4 py-2.5 sm:px-6">{status === 'offline' && <p><span className="font-semibold">You are offline.</span> You see what this device saved. Orders and payments need a connection.</p>}
        {waiting.map((a) => <p key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1"><span>{a.label}</span><span className="text-ink-2">{a.status === 'CONFLICT' || a.status === 'FAILED' ? a.lastError : `waiting since ${ago(new Date(a.createdAt).toISOString())}`}</span>{(a.status === 'CONFLICT' || a.status === 'FAILED') && <Button size="sm" onClick={() => retry(a)}>Try again</Button>}<Button size="sm" tone="quiet" onClick={() => discard(a)}>Remove</Button></p>)}</div></div>}
      <main id="main" ref={main} tabIndex={-1} className="flex-1 outline-none">{children}</main>
      <footer className="no-print mt-16 bg-stone pb-24 text-kolam md:pb-0"><div className="mx-auto grid max-w-[80rem] grid-cols-2 gap-x-6 gap-y-9 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr_1fr]"><div className="col-span-2 grid content-start gap-3 md:col-span-1"><Wordmark /><p className="max-w-[34ch] text-kolam/75">Drinking water and purifier care from local businesses, with every jar accounted for.</p></div>
        {[{ t: 'Shop', l: [['/shop?category=water-jars', 'Water jars'], ['/shop?category=packaged-water', 'Bottles and cases'], ['/services', 'Purifier care'], ['/sellers', 'Sellers']] }, { t: 'Your water', l: [['/orders', 'Orders'], ['/subscriptions', 'Subscriptions'], ['/jars', 'Jars and deposits'], ['/support', 'Help'], ['/photos', 'Photo credits']] }, { t: 'For businesses', l: [[process.env.NEXT_PUBLIC_VENDOR_URL ?? 'http://localhost:3002', 'Sell on AquaFlow'], [process.env.NEXT_PUBLIC_SERVICE_URL ?? 'http://localhost:3003', 'Service providers'], [process.env.NEXT_PUBLIC_DISTRIBUTION_URL ?? 'http://localhost:3004', 'Distributors']] }].map((g) => <nav key={g.t} aria-label={g.t} className="grid content-start gap-2"><h2 className="text-[1.0625rem]">{g.t}</h2>{g.l.map(([href, label]) => <Link key={href} href={href} className="text-kolam/80 no-underline hover:underline">{label}</Link>)}</nav>)}</div></footer>
      <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] md:hidden">{[{ href: '/', label: 'Home', icon: 'pi-home' }, { href: '/shop', label: 'Water', icon: 'pi-shopping-bag' }, { href: '/services', label: 'Care', icon: 'pi-wrench' }, { href: '/orders', label: 'Orders', icon: 'pi-box' }, { href: '/me', label: 'You', icon: 'pi-user' }].map((t) => <Link key={t.href} href={t.href} aria-current={(t.href === '/' ? path === '/' : active(path, t.href)) ? 'page' : undefined} className="grid justify-items-center gap-0.5 py-2 text-[.8125rem] text-ink-2 no-underline aria-[current=page]:font-semibold aria-[current=page]:text-water"><i className={`pi ${t.icon} text-lg`} aria-hidden />{t.label}</Link>)}</nav>
    </div>
  );
}
export const Wide = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx('mx-auto w-full max-w-[80rem] px-4 sm:px-6', className)}>{children}</div>;

/** Pages that belong to one person. A visitor is asked to sign in and comes back here. */
export function Mine({ children, menu = true }: { children: ReactNode; menu?: boolean }) {
  const { status, session, logout } = useSession(); const path = usePathname(); const router = useRouter();
  useEffect(() => { if (status === 'anonymous') router.replace(`/login?next=${encodeURIComponent(path + window.location.search)}`); }, [status, path, router]);
  if (status === 'loading' || status === 'anonymous') return <Loader>Opening your page</Loader>;
  if (!session?.customer) return <Wide className="py-16"><Empty title="This account is not a customer account" action={<Button onClick={() => void logout()}>Sign out</Button>}>It belongs to a business or to the platform team. Create a customer account to order water.</Empty></Wide>;
  if (!menu) return <Wide className="py-8">{children}</Wide>;
  return <Wide className="grid gap-8 py-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:py-10"><nav aria-label="Your pages" className="no-print hidden lg:block"><ul className="sticky top-24 grid gap-0.5">{MINE.map((m) => { const on = active(path, m.href) || (m.href === '/services/bookings' && path.startsWith('/services/')) || (m.href === '/support' && path.startsWith('/disputes')); return <li key={m.href}><Link href={m.href} aria-current={on ? 'page' : undefined} className="flex items-center gap-2.5 rounded-md px-3 py-2 no-underline hover:bg-sunk aria-[current=page]:bg-water-wash aria-[current=page]:font-semibold"><i className={`pi ${m.icon} text-ink-2`} aria-hidden />{m.label}</Link></li>; })}</ul></nav><div className="min-w-0">{children}</div></Wide>;
}
