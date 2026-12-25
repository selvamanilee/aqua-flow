'use client';
import { ART, inr, Kolam, Notice, useApi } from '@aquaflow/ui';
import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { AddButton, Stepper } from './parts';
import { priceOf, Product, stockOf } from './product';
import { useShop } from './state';

/** A ring of dots around the doorstep, open in the middle where the jar stands. */
const RING = Array.from({ length: 11 }, (_, y) => Array.from({ length: 11 }, (_x, x) => [x, y] as const)).flat().filter(([x, y]) => { const d = Math.abs(x - 5) + Math.abs(y - 5); return d <= 5 && d >= 3; });

export function Hero({ first }: { first: Product | null }) {
  const { pin, setPin } = useShop(); const [draft, setDraft] = useState<string | null>(null); const [bad, setBad] = useState(false); const [n, setN] = useState(2);
  const near = useApi<{ data: Product[] }>(pin ? '/search' : null, { postalCode: pin, productType: 'WATER_JAR', order: 'price_asc', inStock: 'true', pageSize: 1 });
  const jar = pin ? near.data?.data[0] ?? null : first; const size = jar?.productVariants[0]; const value = draft ?? pin; const none = pin && !near.loading && !near.error && !jar;
  const check = (e: FormEvent) => { e.preventDefault(); if (/^[1-9]\d{5}$/.test(value)) { setPin(value); setDraft(null); setBad(false); } else setBad(true); };
  return (
    <section className="bg-stone text-kolam"><div className="mx-auto grid max-w-[80rem] items-center gap-x-10 px-4 pt-10 pb-12 sm:px-6 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:pt-8 md:pb-10">
      <div className="grid gap-5"><h1 className="text-[2.25rem] leading-[1.06] sm:text-[2.875rem] lg:text-[3.375rem]"><span className="block">Full jars to your door.</span> <span className="block">Empty ones taken back.</span></h1>
        <p className="max-w-[46ch] text-lg text-kolam/80">Order from water businesses near you, once or on fixed days, and always know how many jars and how much deposit you have.</p>
        <div className="mt-1 rounded-[10px] bg-panel p-4 text-ink sm:p-5"><div className="flex flex-wrap items-end gap-x-5 gap-y-4">
          <form noValidate onSubmit={check} className="grid gap-1.5"><label htmlFor="hero-pin" className="font-medium">Your PIN code</label><div className="flex gap-2"><input id="hero-pin" className="input num !h-12 !w-32 text-lg" inputMode="numeric" autoComplete="postal-code" maxLength={6} value={value} aria-invalid={bad} onChange={(e) => { setBad(false); setDraft(e.target.value.replace(/\D/g, '')); }} /><button className="btn btn-secondary btn-lg" type="submit">Check</button></div></form>
          <div className="grid gap-1.5"><span className="font-medium" aria-hidden>20 litre jars</span><Stepper size="lg" label="Number of 20 litre jars" value={n} max={Math.max(1, Math.min(50, size ? stockOf(size) : 50))} onChange={setN} /></div>
          {jar && size && <AddButton product={jar} variant={size} quantity={n} size="lg">Add {n} {n === 1 ? 'jar' : 'jars'}, {inr((Number(priceOf(size)) * n).toFixed(2))}</AddButton>}</div>
          <div className="mt-3 min-h-6 text-ink-2" aria-live="polite">{bad ? <p className="error">Enter the six digits of your PIN code.</p> : none ? <p>No seller delivers jars to {pin} yet. <Link className="link" href="/shop">See everything on sale</Link></p> : near.error ? <p>{near.error.message}</p> : jar && size ? <p>{jar.name} from <Link className="link" href={`/sellers/${jar.vendor.slug}`}>{jar.vendor.displayName}</Link>, {inr(priceOf(size))} a jar with GST.{jar.isReturnableJar && Number(jar.jarDeposit) > 0 && ` New jars need a deposit of ${inr(jar.jarDeposit)} each, which you get back.`}</p> : pin && near.loading ? <p>Looking for sellers near {pin}</p> : null}</div></div>
      </div>
      <div className="relative mx-auto hidden aspect-square w-full max-w-[31rem] md:block" aria-hidden><Kolam cells={RING} animate stroke={0.13} dot={0.17} className="h-full w-full text-kolam" /><svg viewBox="0 0 400 400" className="absolute top-1/2 left-1/2 h-[43%] w-[43%] -translate-x-1/2 -translate-y-1/2" dangerouslySetInnerHTML={{ __html: ART.jar }} /></div>
    </div></section>
  );
}
export const Down = () => <Notice tone="warn" title="The shop is not answering right now">Try again in a minute. Your cart is safe on this device.</Notice>;
