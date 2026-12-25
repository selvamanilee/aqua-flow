'use client';
import type { AquaClient, Query } from '@aquaflow/api-client';
import { useSession } from '@aquaflow/auth';
import type { Page, Permission } from '@aquaflow/types';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { z } from 'zod';
import { Button, Empty, Facts, Failure, PageHead, Panel, SavedNotice, Skeleton, Status } from './bits';
import { invalidate, useApi } from './data';
import { FieldInput, Option, SchemaForm } from './form';
import { cx, date, dateTime, get, label as toLabel, number, rupees, slot } from './format';
import { Overlay, useDesk } from './overlay';

/** Everything a screen needs to know about who is looking at it. */
export interface ScreenContext { client: AquaClient; scope: string; tenantId: string | null; roles: string[]; businessType: string | null; can: (...p: Permission[]) => boolean }
export interface Column<T = any> { key: string; label: string; as?: 'text' | 'money' | 'number' | 'date' | 'datetime' | 'status' | 'label' | 'slot' | 'percent' | 'yes'; render?: (row: T, ctx: ScreenContext) => ReactNode; sort?: boolean; show?: (ctx: ScreenContext) => boolean; strong?: boolean }
export interface FormSpec<T = any> { schema: z.ZodType; fields: FieldInput[]; submit?: string; /** Heading of the panel when the button text alone does not say enough. */ title?: string; intro?: ReactNode; defaults?: (row: T) => any; body?: (values: any, row: T) => any; draft?: string; columns?: 1 | 2; editing?: boolean;
  /** Reads what the form needs before it opens, such as the lines of an order. */ load?: (row: T, ctx: ScreenContext) => Promise<any> }
export interface Action<T = any> {
  key: string; label: string; can?: Permission[]; when?: (row: T, ctx: ScreenContext) => boolean; icon?: string; tone?: 'primary' | 'secondary' | 'danger-quiet';
  method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE'; path?: (row: T) => string; body?: (row: T) => any;
  form?: FormSpec<T>; confirm?: { title: string | ((row: T) => string); body?: ReactNode; danger?: boolean; reason?: boolean | string; reasonKey?: string };
  /** For actions that are not one API call, such as a download. */
  run?: (row: T, ctx: ScreenContext) => Promise<unknown>; href?: (row: T) => string; done?: string | ((result: any, row: T) => string); touches?: string[]; /** Also shown in the list when the record has its own page. */ inList?: boolean; after?: (result: any, row: T, go: (href: string) => void) => void;
}
export interface Filter { name: string; label: string; options?: (string | Option)[]; raw?: boolean }
export interface Section<T = any> { title: string; when?: (row: T, ctx: ScreenContext) => boolean; facts?: (row: T, ctx: ScreenContext) => { label: string; value: ReactNode }[]; rows?: (row: T) => any[] | undefined; columns?: Column[]; actions?: Action[]; empty?: string; render?: (row: T, ctx: ScreenContext) => ReactNode; side?: boolean; /** Without a panel, for notices. */ bare?: boolean }
export interface Detail<T = any> { api: (id: string, ctx: ScreenContext) => string; title: (row: T) => ReactNode; intro?: (row: T) => ReactNode; status?: (row: T) => string | null | undefined; sections: Section<T>[]; refresh?: string[] }
export interface Resource<T = any> {
  path: string; title: string; intro?: string; can?: Permission[]; api: string | ((ctx: ScreenContext) => string); query?: Query; columns: Column<T>[]; filters?: Filter[]; search?: string; dates?: boolean; sort?: string;
  create?: Action; pageActions?: Action[]; actions?: Action<T>[]; detail?: Detail<T>; empty: { title: string; text?: string }; rowHref?: (row: T, ctx: ScreenContext) => string | null; above?: (ctx: ScreenContext) => ReactNode; unpaged?: boolean; noun: string; icon?: string; /** Lists that belong together share one menu entry and appear as tabs. */ tabs?: { path: string; label: string; can?: Permission[] }[];
}
/** A page that is not a list of records. */
export interface PageScreen { path: string; title: string; can?: Permission[]; page: (id?: string) => ReactNode; tabs?: Resource['tabs'] }
export type Screen = Resource | PageScreen;
export function useScreen(): ScreenContext { const s = useSession(); return { client: s.client, scope: s.client.scope, tenantId: s.tenant?.id ?? null, roles: s.roles, businessType: s.tenant?.businessType ?? null, can: (...p) => s.can(...p) }; }
export function cellOf(row: any, c: Column, ctx: ScreenContext): ReactNode {
  if (c.render) return c.render(row, ctx);
  const v = get(row, c.key);
  switch (c.as) { case 'money': return rupees(v); case 'number': return number(v); case 'date': return date(v); case 'datetime': return dateTime(v); case 'status': return <Status value={v} />; case 'label': return toLabel(v); case 'slot': return slot(v); case 'percent': return v === null || v === undefined ? '–' : `${Number(v)}%`; case 'yes': return v ? 'Yes' : 'No'; default: return v === null || v === undefined || v === '' ? '–' : typeof v === 'object' ? (v.name ?? '–') : String(v); }
}
const END = new Set(['money', 'number', 'percent']);

export function DataTable<T extends Record<string, any>>({ rows, columns, ctx, href, actions, sort, onSort, caption }: { rows: T[]; columns: Column<T>[]; ctx: ScreenContext; href?: (row: T) => string | null; actions?: Action<T>[]; sort?: string; onSort?: (s: string) => void; caption?: string }) {
  const router = useRouter(); const shown = columns.filter((c) => !c.show || c.show(ctx)); const usable = (actions ?? []).filter((a) => !a.can || ctx.can(...a.can)); const withActions = usable.length > 0 && rows.some((r) => usable.some((a) => !a.when || a.when(r, ctx)));
  return (
    <div className="table-wrap"><table className="data stack">{caption && <caption className="sr-only">{caption}</caption>}
      <thead><tr>{shown.map((c) => { const dir = sort === c.key ? 'ascending' : sort === `-${c.key}` ? 'descending' : undefined; return <th key={c.key} scope="col" className={END.has(c.as ?? '') ? 'end' : undefined} aria-sort={dir}>{c.sort && onSort ? <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => onSort(dir === 'descending' ? c.key : `-${c.key}`)}>{c.label}<i className={cx('pi text-[.6875rem]', dir === 'ascending' ? 'pi-arrow-up' : dir === 'descending' ? 'pi-arrow-down' : 'pi-sort-alt opacity-50')} aria-hidden /></button> : c.label}</th>; })}{withActions && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
      <tbody>{rows.map((r, i) => { const to = href?.(r) ?? null; return <tr key={r.id ?? i} data-link={!!to} onClick={to ? (e) => { if (!(e.target as HTMLElement).closest('a,button,input,select')) router.push(to); } : undefined}>
        {shown.map((c, n) => <td key={c.key} data-label={c.label} className={cx(END.has(c.as ?? '') && 'end', c.strong && 'font-semibold')}>{n === 0 && to ? <Link href={to} className="font-semibold text-water no-underline hover:underline">{cellOf(r, c, ctx)}</Link> : cellOf(r, c, ctx)}</td>)}
        {withActions && <td className="actions"><ActionBar row={r} actions={usable} ctx={ctx} small /></td>}</tr>; })}</tbody></table></div>
  );
}

export function ActionBar<T = any>({ row, actions, ctx, small }: { row: T; actions: Action<T>[]; ctx: ScreenContext; small?: boolean }) {
  const list = actions.filter((a) => (!a.can || ctx.can(...a.can)) && (!a.when || a.when(row, ctx)));
  return <div className={cx('flex flex-wrap gap-2', small && 'justify-end')}>{list.map((a) => <ActionButton key={a.key} action={a} row={row} ctx={ctx} small={small} />)}</div>;
}
export function ActionButton<T = any>({ action: a, row, ctx, small }: { action: Action<T>; row: T; ctx: ScreenContext; small?: boolean }) {
  const { toast, ask } = useDesk(); const router = useRouter(); const [open, setOpen] = useState(false); const [start, setStart] = useState<any>(); const [busy, setBusy] = useState(false);
  const finish = useCallback((result: any) => {
    invalidate(...(a.touches ?? ['/'])); if (a.done !== undefined) toast(typeof a.done === 'function' ? a.done(result, row) : a.done);
    a.after?.(result, row, (href) => router.push(href));
  }, [a, row, router, toast]);
  const send = (body?: any): Promise<any> => (a.run ? a.run(row, ctx) : ctx.client.request(a.method ?? 'POST', a.path!(row), { body: body ?? a.body?.(row) ?? (a.method === 'DELETE' ? undefined : {}) }));
  const click = async () => {
    if (a.href) { router.push(a.href(row)); return; }
    if (a.form) {
      if (!a.form.load) { setStart(a.form.defaults?.(row)); setOpen(true); return; }
      setBusy(true); try { setStart(await a.form.load(row, ctx)); setOpen(true); } catch (e: any) { toast(e.message, 'bad'); } finally { setBusy(false); } return;
    }
    let extra: any;
    if (a.confirm) { const r = await ask({ title: typeof a.confirm.title === 'function' ? a.confirm.title(row) : a.confirm.title, body: a.confirm.body, action: a.label, danger: a.confirm.danger, reason: a.confirm.reason }); if (!r) return; if (a.confirm.reason) extra = { ...a.body?.(row), [a.confirm.reasonKey ?? 'reason']: r.reason }; }
    setBusy(true);
    try { finish(await send(extra)); } catch (e: any) { toast(e.message ?? 'That did not work', 'bad'); if (e.status === 409) invalidate(...(a.touches ?? ['/'])); } finally { setBusy(false); }
  };
  const tone = a.tone ?? (a.confirm?.danger ? 'danger-quiet' : 'secondary');
  return <><Button tone={tone} size={small ? 'sm' : undefined} icon={a.icon} busy={busy} onClick={(e) => { e.stopPropagation(); void click(); }}>{a.label}</Button>
    {a.form && open && <Overlay open side="right" onClose={() => setOpen(false)} title={a.form.title ?? a.label}><SchemaForm schema={a.form.schema} fields={a.form.fields} intro={a.form.intro} defaults={start} editing={a.form.editing} columns={a.form.columns} draft={a.form.draft} footer="sticky" submit={a.form.submit ?? a.label} onCancel={() => setOpen(false)} onSubmit={async (v) => { const r = await send(a.form!.body ? a.form!.body(v, row) : v); setOpen(false); finish(r); }} /></Overlay>}</>;
}

export function Pager({ meta, onPage, noun }: { meta: Page<unknown>['meta']; onPage: (p: number) => void; noun: string }) {
  if (meta.total === 0) return null; const from = (meta.page - 1) * meta.pageSize + 1;
  return <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-[.9375rem]"><span className="num text-ink-2">{from} to {Math.min(meta.total, from + meta.pageSize - 1)} of {number(meta.total)} {noun}</span>{meta.totalPages > 1 && <span className="flex gap-2"><Button size="sm" icon="pi-chevron-left" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>Previous</Button><Button size="sm" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>Next<i className="pi pi-chevron-right" aria-hidden /></Button></span>}</nav>;
}

/** List state lives in the address bar, so a filtered view can be bookmarked, shared and reached with the back button. */
export function ResourceList({ resource: r, embedded }: { resource: Resource; embedded?: boolean }) {
  const ctx = useScreen(); const params = useSearchParams(); const path = usePathname(); const router = useRouter();
  const q = params.get('q') ?? ''; const page = Number(params.get('page') ?? 1); const sort = params.get('sort') ?? r.sort; const [typed, setTyped] = useState(q);
  const put = useCallback((change: Record<string, string | null>) => { const p = new URLSearchParams(params.toString()); for (const [k, v] of Object.entries({ page: null, ...change })) if (v) p.set(k, v); else p.delete(k); router.replace(`${path}${p.size ? `?${p}` : ''}`, { scroll: false }); }, [params, path, router]);
  useEffect(() => { setTyped(q); }, [q]);
  useEffect(() => { if (typed === q) return; const t = setTimeout(() => put({ q: typed || null }), 350); return () => clearTimeout(t); }, [typed, q, put]);
  const filters = Object.fromEntries((r.filters ?? []).flatMap((f) => { const v = params.get(f.name); return v ? [[f.raw ? f.name : `filter_${f.name}`, v]] : []; }));
  const query = { ...r.query, ...filters, page, pageSize: 20, sort, q, from: params.get('from') ?? undefined, to: params.get('to') ?? undefined };
  const state = useApi<any>(typeof r.api === 'function' ? r.api(ctx) : r.api, r.unpaged ? { ...r.query, ...filters } : query); const rows: any[] = Array.isArray(state.data) ? state.data : state.data?.data ?? []; const meta = Array.isArray(state.data) ? null : state.data?.meta;
  const narrowed = !!q || Object.keys(filters).length > 0 || params.has('from') || params.has('to');
  const href: ((row: any) => string | null) | undefined = r.rowHref ? (row: any) => r.rowHref!(row, ctx) : r.detail ? (row: any) => `${r.path}/${row.id}` : undefined;
  const top = [...(r.pageActions ?? []), ...(r.create ? [r.create] : [])];
  const body = (
    <>
      {r.above?.(ctx)}
      <div className="panel">
        {(r.search || r.filters?.length || r.dates) && <div className="no-print flex flex-wrap items-end gap-3 border-b border-line p-3 sm:px-4">
          {r.search && <div className="relative min-w-0 flex-1 basis-60"><label className="sr-only" htmlFor="list-search">{r.search}</label><i className="pi pi-search absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" aria-hidden /><input id="list-search" type="search" className="input !pl-9" placeholder={r.search} value={typed} onChange={(e) => setTyped(e.target.value)} /></div>}
          {r.filters?.map((f) => <div key={f.name} className="min-w-36"><label className="sr-only" htmlFor={`f-${f.name}`}>{f.label}</label><select id={`f-${f.name}`} className="input" value={params.get(f.name) ?? ''} onChange={(e) => put({ [f.name]: e.target.value || null })}><option value="">{f.label}: all</option>{(f.options ?? []).map((o) => (typeof o === 'string' ? { value: o, label: toLabel(o) } : o)).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>)}
          {r.dates && <div className="flex min-w-0 gap-3 max-sm:w-full max-sm:flex-col">{(['from', 'to'] as const).map((k) => <label key={k} className="flex flex-1 items-center gap-2 text-[.9375rem] text-ink-2 [&>span]:max-sm:w-10"><span>{k === 'from' ? 'From' : 'To'}</span><input type="date" className="input" value={params.get(k) ?? ''} onChange={(e) => put({ [k]: e.target.value || null })} /></label>)}</div>}
          {narrowed && <Button tone="quiet" onClick={() => { setTyped(''); router.replace(path, { scroll: false }); }}>Clear filters</Button>}
        </div>}
        <div aria-live="polite" aria-busy={state.loading || state.refreshing} className={state.refreshing ? 'opacity-70 transition-opacity' : undefined}>
          {state.loading ? <Skeleton rows={7} /> : state.error ? <Failure error={state.error} retry={state.reload} /> : rows.length ? <DataTable rows={rows} columns={r.columns} ctx={ctx} href={href} actions={r.detail || r.rowHref ? r.actions?.filter((a) => a.inList) : r.actions} sort={sort} onSort={(s) => put({ sort: s })} caption={r.title} />
            : narrowed ? <Empty title={`No ${r.noun} match`} action={<Button onClick={() => { setTyped(''); router.replace(path, { scroll: false }); }}>Clear filters</Button>}>Try a wider date range or fewer filters.</Empty>
            : <Empty title={r.empty.title} action={r.create && (!r.create.can || ctx.can(...r.create.can)) ? <ActionButton action={r.create} row={{}} ctx={ctx} /> : undefined}>{r.empty.text}</Empty>}
        </div>
        {meta && <Pager meta={meta} noun={r.noun} onPage={(p) => put({ page: String(p) })} />}
      </div>
    </>
  );
  return embedded ? body : <><PageHead title={r.title} intro={r.intro} actions={top.length ? <ActionBar row={{}} actions={top.map((a) => (a === r.create ? { tone: 'primary' as const, icon: 'pi-plus', ...a } : a))} ctx={ctx} /> : undefined} /><Tabs tabs={r.tabs} /><SavedNotice at={state.savedAt} />{body}</>;
}
/** Paths this app has and this person may open. Screens are shared between apps, so a tab may point at one that is not part of this app. */
export const KnownPaths = createContext<ReadonlySet<string> | null>(null);
export function Tabs({ tabs }: { tabs?: Resource['tabs'] }) {
  const path = usePathname(); const { can } = useSession(); const known = useContext(KnownPaths); const list = (tabs ?? []).filter((t) => (!known || known.has(t.path)) && (!t.can || can(...t.can))); if (list.length < 2) return null;
  return <nav aria-label="Related pages" className="no-print mb-4 flex gap-1 overflow-x-auto border-b border-line">{list.map((t) => <Link key={t.path} href={t.path} aria-current={path === t.path ? 'page' : undefined} className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 no-underline', path === t.path ? 'border-water font-semibold text-ink' : 'border-transparent text-ink-2 hover:text-ink')}>{t.label}</Link>)}</nav>;
}
export function ResourceDetail({ resource: r, id }: { resource: Resource; id: string }) {
  const ctx = useScreen(); const d = r.detail!; const { data: row, error, loading, reload, savedAt } = useApi<any>(d.api(id, ctx)); const back = { href: r.path, label: r.title };
  if (loading) return <><PageHead title="Loading" back={back} /><div className="panel"><Skeleton rows={8} /></div></>;
  if (error || !row) return <><PageHead title={r.title} back={back} /><div className="panel">{error && <Failure error={error} retry={reload} />}</div></>;
  const sections = d.sections.filter((s) => !s.when || s.when(row, ctx)); const main = sections.filter((s) => !s.side); const side = sections.filter((s) => s.side);
  const draw = (s: Section): ReactNode => { const rows = s.rows?.(row) ?? []; if (s.bare) return <div key={s.title}>{s.render!(row, ctx)}</div>; return <Panel key={s.title} title={s.title} flush={!!s.columns} action={s.actions && !s.columns ? <ActionBar row={row} actions={s.actions} ctx={ctx} small /> : undefined}>{s.render ? s.render(row, ctx) : s.columns ? (rows.length ? <DataTable rows={rows} columns={s.columns} ctx={ctx} actions={s.actions} caption={s.title} /> : <p className="px-5 pb-4 text-ink-2">{s.empty ?? 'Nothing here yet.'}</p>) : <Facts items={s.facts!(row, ctx)} cols={s.side ? 1 : 3} />}</Panel>; };
  return <><PageHead title={d.title(row)} intro={d.intro?.(row)} back={back} status={d.status && <Status value={d.status(row)} />} actions={<ActionBar row={row} actions={r.actions ?? []} ctx={ctx} />} /><SavedNotice at={savedAt} /><div className={cx('grid items-start gap-5', side.length > 0 && 'xl:grid-cols-[minmax(0,1fr)_21rem]')}><div className="grid min-w-0 gap-5">{main.map(draw)}</div>{side.length > 0 && <div className="grid min-w-0 gap-5">{side.map(draw)}</div>}</div></>;
}
/** Order, status and time in one readable list. */
export const Timeline = ({ items }: { items: { at: string; title: ReactNode; text?: ReactNode }[] }) => <ol className="grid gap-0">{items.map((i, n) => <li key={n} className="grid grid-cols-[1rem_1fr] gap-x-3"><span aria-hidden className="flex flex-col items-center"><span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full border-2 border-water bg-panel" />{n < items.length - 1 && <span className="w-px flex-1 bg-line-strong" />}</span><div className="pb-4"><p className="font-semibold">{i.title}</p><p className="text-[.9063rem] text-ink-2">{dateTime(i.at)}</p>{i.text && <p className="mt-0.5">{i.text}</p>}</div></li>)}</ol>;
