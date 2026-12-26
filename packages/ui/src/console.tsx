'use client';
import { useSession } from '@aquaflow/auth';
import type { ApiScope, SessionTenant } from '@aquaflow/types';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useMemo } from 'react';
import { AccountPage } from './account';
import type { PhotoName } from './photo';
import { AuthFrame, ForgotForm, LoginForm, RegisterForm } from './auth-pages';
import { Button, Empty, LinkButton, Loader, PageHead } from './bits';
import { Dashboard } from './dashboard';
import { AppProviders } from './providers';
import { ReportsPage } from './reports';
import { KnownPaths, PageScreen, Resource, ResourceDetail, ResourceList, Screen, Tabs } from './resource';
import { ConsoleShell, NavGroup, NotificationsPage } from './shell';

export interface ConsoleApp {
  product: string; promise: string; photo: PhotoName; scope: ApiScope; nav: NavGroup[]; screens: Screen[]; quick?: { href: string; label: string; icon: string }[];
  acceptTenant?: (t: SessionTenant) => boolean; /** Shown to people who sign in without a business this app serves. */ onboarding?: () => ReactNode; register?: boolean; banner?: () => ReactNode; aliases?: Record<string, string>;
}
const BUILT_IN: Screen[] = [{ path: '/account', title: 'Your account', page: () => <AccountPage /> }, { path: '/notifications', title: 'Notifications', page: () => <NotificationsPage /> }, { path: '/reports', title: 'Reports', can: ['reports.read'], page: () => <ReportsPage /> }];
const isPage = (s: Screen): s is PageScreen => 'page' in s;
export function findScreen(screens: Screen[], path: string): { screen: Screen; id?: string } | null {
  const exact = screens.find((s) => s.path === path); if (exact) return { screen: exact };
  const cut = path.lastIndexOf('/'); const parent = screens.find((s) => s.path === path.slice(0, cut)); return parent && (isPage(parent) || (parent as Resource).detail) ? { screen: parent, id: path.slice(cut + 1) } : null;
}
export function Console({ app }: { app: ConsoleApp }) { return <AppProviders scope={app.scope} acceptTenant={app.acceptTenant}><Gate app={app} /></AppProviders>; }

function Gate({ app }: { app: ConsoleApp }) {
  const { status, session, tenant, can, logout } = useSession(); const path = usePathname(); const router = useRouter(); const screens = useMemo(() => [...app.screens, ...BUILT_IN], [app]); const paths = useMemo(() => new Set(screens.filter((s) => !s.can || can(...s.can)).map((s) => s.path)), [screens, can]);
  const real = Object.entries(app.aliases ?? {}).reduce((p, [from, to]) => (p === from || p.startsWith(`${from}/`) ? to + p.slice(from.length) : p), path);
  const hit = findScreen(screens, real); const title = real === '/' ? 'Home' : hit?.screen.title ?? app.product;
  useEffect(() => { document.title = `${status === 'anonymous' ? 'Sign in' : title}, AquaFlow ${app.product}`; }, [title, status, app.product]);
  const guest = path === '/forgot' || path === '/register';
  useEffect(() => { if ((status === 'ready' || status === 'offline') && guest) router.replace('/'); }, [status, guest, router]);
  if (status === 'loading') return <div className="grid min-h-dvh place-items-center"><Loader>Opening {app.product}</Loader></div>;
  if (status === 'anonymous') return <AuthFrame product={app.product} promise={app.promise} photo={app.photo}>{path === '/forgot' ? <ForgotForm back="/" /> : path === '/register' && app.register ? <RegisterForm login="/" asCustomer={false} title="Register your business" /> : <LoginForm forgot="/forgot" register={app.register ? <span>New here? <LinkButton tone="quiet" size="sm" href="/register">Register your business</LinkButton></span> : undefined} />}</AuthFrame>;
  if (app.scope === 'platform' && !session?.platform) return <div className="mx-auto grid min-h-dvh max-w-xl place-items-center"><Empty title="This account has no platform role" action={<Button onClick={() => void logout()}>Sign out</Button>}>Sign in with an account of the platform team, or ask a super admin for access.</Empty></div>;
  const mine = session?.tenants.filter((t) => !app.acceptTenant || app.acceptTenant(t)) ?? [];
  if (app.scope === 'tenant' && !tenant && path !== '/account') return <ConsoleShell product={app.product} groups={[]}>{app.onboarding?.() ?? <Empty title={`You are not part of a business that uses ${app.product}`}>Ask the owner to add you, or sign in with another account.</Empty>}</ConsoleShell>;
  const known = (href: string): boolean => { const p = href.split('?')[0]; const f = findScreen(screens, Object.entries(app.aliases ?? {}).reduce((x, [from, to]) => (x === from ? to : x), p)); return p === '/' || (!!f && (!f.screen.can || can(...f.screen.can))); };
  const body = (): ReactNode => {
    if (real === '/') return <Dashboard photo={app.photo} known={known} quick={app.quick?.filter((q) => known(q.href))} />;
    if (!hit) return <Empty title="This page does not exist" action={<LinkButton href="/">Go to the home page</LinkButton>}>The address may be old or mistyped.</Empty>;
    if (hit.screen.can && !can(...hit.screen.can)) return <Empty title="Your role does not include this page" action={<LinkButton href="/">Go to the home page</LinkButton>}>Ask the owner of your business to change your role if you need it.</Empty>;
    if (isPage(hit.screen)) return hit.id || hit.screen.tabs === undefined ? hit.screen.page(hit.id) : <><PageHead title={hit.screen.title} /><Tabs tabs={hit.screen.tabs} />{hit.screen.page()}</>;
    return hit.id ? <ResourceDetail key={real} resource={hit.screen} id={hit.id} /> : <ResourceList key={real} resource={hit.screen} />;
  };
  return <KnownPaths value={paths}><ConsoleShell product={app.product} groups={app.nav} tenants={mine}>{app.banner?.()}{body()}</ConsoleShell></KnownPaths>;
}
