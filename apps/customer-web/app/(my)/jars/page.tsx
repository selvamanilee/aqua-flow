'use client';
import { Empty, Failure, inr, label, LinkButton, Loader, PageHead, SavedNotice, shortDate, useApi } from '@aquaflow/ui';
import Link from 'next/link';
import { useState } from 'react';
import { Picture } from '../../parts';
import { Mine } from '../../shell';
const SAY: Record<string, string> = { ISSUE: 'Received', RETURN: 'Given back', LOST: 'Reported lost', DAMAGED: 'Reported damaged', ADJUSTMENT: 'Corrected', COLLECTED: 'Deposit paid', REFUNDED: 'Deposit returned', FORFEITED: 'Deposit kept for lost jars' };
function History({ id }: { id: string }) {
  const { data, loading } = useApi<any>(`/jars/${id}`); if (loading) return <Loader>Opening the history</Loader>; const rows = [...(data?.jarTransactions ?? []).map((t: any) => ({ id: t.id, at: t.createdAt, text: `${SAY[t.type] ?? label(t.type)}, ${Math.abs(t.quantity)} ${Math.abs(t.quantity) === 1 ? 'jar' : 'jars'}` })), ...(data?.jarDeposits ?? []).map((t: any) => ({ id: t.id, at: t.createdAt, text: `${SAY[t.type] ?? label(t.type)}, ${inr(t.amount)}` }))].sort((a, b) => b.at.localeCompare(a.at));
  return rows.length ? <ul className="mt-4 divide-y divide-line border-t border-line">{rows.map((r) => <li key={r.id} className="flex justify-between gap-4 py-2.5"><span>{r.text}</span><span className="text-ink-2">{shortDate(r.at)}</span></li>)}</ul> : <p className="mt-3 text-ink-2">No movements yet.</p>;
}
function Jars() {
  const { data, error, loading, savedAt, reload } = useApi<{ data: any[] }>('/jars', { pageSize: 50 }, { offline: true }); const [open, setOpen] = useState<string | null>(null);
  if (loading) return <Loader>Counting your jars</Loader>; if (error) return <Failure error={error} retry={reload} />; const list = data?.data ?? []; const jars = list.reduce((n, j) => n + j.outstanding, 0); const money = list.reduce((n, j) => n + Math.round(Number(j.depositHeld) * 100), 0) / 100;
  if (!list.length) return <div className="panel"><Empty title="You have no jars yet" action={<LinkButton href="/shop?category=water-jars" tone="primary">See 20 litre jars</LinkButton>}>After your first delivery you see the jars you hold and your deposit here.</Empty></div>;
  return <><SavedNotice at={savedAt} /><section className="mb-5 grid grid-cols-[5.5rem_1fr] items-center gap-5 rounded-[10px] bg-stone px-6 py-5 text-kolam"><Picture type="WATER_JAR" alt="" className="w-full" /><p className="text-xl">You have <span className="num font-semibold">{jars} {jars === 1 ? 'jar' : 'jars'}</span> at home, and <span className="num font-semibold">{inr(money.toFixed(2))}</span> of deposit belongs to you.</p></section>
    <ul className="grid gap-4">{list.map((j) => <li key={j.id} className="panel px-5 py-4"><div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1"><h2 className="text-[1.1875rem]">{j.tenant.name}</h2><p className="num">{j.outstanding} {j.outstanding === 1 ? 'jar' : 'jars'}, deposit {inr(j.depositHeld)}</p></div><p className="mt-1 text-ink-2">Received {j.issued}, given back {j.returned}{j.lostOrDamaged > 0 && `, lost or damaged ${j.lostOrDamaged}`}</p><button type="button" className="link mt-2" aria-expanded={open === j.id} onClick={() => setOpen(open === j.id ? null : j.id)}>{open === j.id ? 'Hide history' : 'Show history'}</button>{open === j.id && <History id={j.id} />}</li>)}</ul><p className="mt-5 max-w-[65ch] text-ink-2">Want to stop and get your deposit back? Give all jars to the rider with your next delivery, or <Link className="link" href="/support">ask our team</Link> for a pickup.</p></>;
}
export default function Page() { return <Mine><PageHead title="Jars and deposits" /><Jars /></Mine>; }
