'use client';
import { cx, Failure, Pager, SavedNotice, Skeleton, Status, useApi } from '@aquaflow/ui';
import type { Page } from '@aquaflow/types';
import Link from 'next/link';
import { ReactNode, useState } from 'react';

export interface Row { key: string; href?: string; title: ReactNode; text?: ReactNode; note?: ReactNode; amount?: ReactNode; status?: string | null; statusText?: string; action?: ReactNode }
/** The person's own records as readable lines. The last answer stays on this device for reading offline. */
export function Records({ path, query, noun, row, empty }: { path: string; query?: Record<string, string | number | undefined>; noun: string; row: (x: any) => Row; empty: ReactNode }) {
  const [page, setPage] = useState(1); const { data, error, loading, savedAt, reload } = useApi<Page<any>>(path, { page, pageSize: 15, ...query }, { offline: true });
  if (loading) return <div className="panel"><Skeleton rows={6} /></div>; if (error) return <div className="panel"><Failure error={error} retry={reload} /></div>; if (!data?.data.length) return <div className="panel">{empty}</div>;
  return <><SavedNotice at={savedAt} /><div className="panel"><ul className="divide-y divide-line">{data.data.map((x) => { const r = row(x); return <li key={r.key} className={cx('relative flex flex-wrap items-start gap-x-6 gap-y-2 px-5 py-4', r.href && 'hover:bg-water-wash')}><div className="min-w-0 flex-1 basis-64"><p className="font-semibold">{r.href ? <Link href={r.href} className="no-underline after:absolute after:inset-0">{r.title}</Link> : r.title}</p>{r.text && <p className="text-ink-2">{r.text}</p>}{r.note && <p className="text-[.9375rem] text-ink-2">{r.note}</p>}</div>{r.status && <Status value={r.status}>{r.statusText}</Status>}{r.amount && <p className="num min-w-20 text-right font-semibold">{r.amount}</p>}{r.action && <div className="relative z-10">{r.action}</div>}</li>; })}</ul>{data.meta.totalPages > 1 && <Pager meta={data.meta} onPage={setPage} noun={noun} />}</div></>;
}
/** Where something is on its way, as a line of stations. */
export function Track({ steps, at, stopped }: { steps: string[]; at: number; stopped?: string }) {
  return <div><ol className="grid gap-0 sm:grid-flow-col sm:auto-cols-fr">{steps.map((s, i) => { const done = i <= at; return <li key={s} aria-current={i === at && !stopped ? 'step' : undefined} className="grid grid-cols-[1.5rem_1fr] gap-x-2 sm:grid-cols-1 sm:gap-y-2"><span className="flex flex-col items-center sm:flex-row"><span className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 text-xs', done ? 'border-water bg-water text-on-water' : 'border-line-strong bg-panel')}>{done && <i className="pi pi-check" aria-hidden />}</span>{i < steps.length - 1 && <span className={cx('min-h-5 w-0.5 flex-1 sm:h-0.5 sm:min-h-0 sm:w-auto', i < at ? 'bg-water' : 'bg-line-strong')} />}</span><span className={cx('pb-3 sm:pr-3 sm:pb-0', done ? 'font-medium' : 'text-ink-2')}>{s}</span></li>; })}</ol>{stopped && <p className="mt-3 font-medium text-bad">{stopped}</p>}</div>;
}
/** The six digits that prove a handover. Shown large, because it is read out at the door. */
export const Code = ({ code, children }: { code: string; children: ReactNode }) => <div className="grid gap-1 rounded-[10px] bg-stone px-5 py-4 text-kolam"><p>{children}</p><p className="num text-[2.25rem] leading-tight font-semibold tracking-[.18em]" aria-label={code.split('').join(' ')}>{code}</p></div>;
