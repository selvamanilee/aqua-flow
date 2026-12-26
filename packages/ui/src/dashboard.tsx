'use client';
import { useSession } from '@aquaflow/auth';
import Link from 'next/link';
import { ReactNode } from 'react';
import { Failure, LinkButton, PageHead, Panel, SavedNotice, Skeleton } from './bits';
import { Columns } from './charts';
import { useApi } from './data';
import { Photo, PhotoCredit, PhotoName } from './photo';
import { cx, inr, number, sayDates } from './format';

interface Kpi { key: string; label: string; value: number | string; kind: 'money' | 'int'; hint?: string; attention?: boolean; href?: string }
const show = (k: Kpi): string => (k.kind === 'money' ? inr(k.value) : number(k.value));
const hello = (): string => { const h = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date())); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

/** Work first, figures second. The API decides what each role gets to see; links that this app does not have are shown as plain rows. */
export function Dashboard({ known, quick, below, intro, photo }: { intro?: string; photo: PhotoName; known: (href: string) => boolean; quick?: { href: string; label: string; icon: string }[]; below?: ReactNode }) {
  const { session, tenant } = useSession(); const { data, error, loading, reload, savedAt } = useApi<{ kpis: Kpi[]; trend: { title: string; kind: 'money' | 'int'; points: { label: string; value: string }[] } | null }>('/dashboard', undefined, { offline: true });
  const todo = data?.kpis.filter((k) => k.attention) ?? []; const calm = data?.kpis.filter((k) => !k.attention) ?? [];
  const wrap = (k: Kpi, body: ReactNode, className: string) => (k.href && known(k.href) ? <Link href={k.href} className={cx(className, 'no-underline hover:bg-water-wash')}>{body}</Link> : <div className={className}>{body}</div>);
  return (
    <><PageHead title={`${hello()}, ${session?.user.fullName.split(' ')[0]}`} intro={intro ?? tenant?.name ?? 'What needs you today across the platform.'} actions={quick?.length ? quick.map((q) => <LinkButton key={q.href} href={q.href} icon={q.icon}>{q.label}</LinkButton>) : undefined} /><SavedNotice at={savedAt} />
      {error ? <div className="panel"><Failure error={error} retry={reload} /></div> : loading || !data ? <div className="panel"><Skeleton rows={8} /></div> : <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-5"><Panel title={todo.length ? 'Waiting for you' : 'Nothing is waiting for you'} flush>{todo.length ? <ul className="divide-y divide-line">{todo.map((k) => <li key={k.key}>{wrap(k, <><span className="num min-w-14 text-right text-[1.75rem] leading-none font-semibold" style={{ fontStretch: '112%' }}>{show(k)}</span><span className="min-w-0 flex-1"><span className="block font-semibold">{k.label}</span>{k.hint && <span className="block text-[.9375rem] text-ink-2">{sayDates(k.hint)}</span>}</span><span aria-hidden className="h-2.5 w-2.5 rounded-full bg-turmeric" /></>, 'flex items-center gap-4 px-5 py-3.5')}</li>)}</ul> : <p className="px-5 pb-4 text-ink-2">What needs an answer from you appears here.</p>}</Panel>
          {data.trend && <Panel><div className="pt-2.5"><Columns points={data.trend.points} kind={data.trend.kind} title={data.trend.title} /></div></Panel>}{below}</div>
        <div className="grid min-w-0 gap-5"><figure className="relative h-44 overflow-hidden rounded-[10px]"><Photo name={photo} className="h-full w-full" /><figcaption className="absolute right-2 bottom-2 rounded bg-stone/85 px-2 py-0.5 text-kolam"><PhotoCredit name={photo} /></figcaption></figure><Panel title="Where things stand" flush><ul className="grid sm:grid-cols-2">{calm.map((k) => <li key={k.key} className="border-line [&:not(:last-child)]:border-b sm:odd:border-r">{wrap(k, <><span className="block text-[.9375rem] text-ink-2">{k.label}</span><span className="num block text-xl font-semibold">{show(k)}</span>{k.hint && <span className="block text-[.9063rem] text-ink-2">{sayDates(k.hint)}</span>}</>, 'block h-full px-5 py-3')}</li>)}</ul></Panel></div>
      </div>}</>
  );
}
