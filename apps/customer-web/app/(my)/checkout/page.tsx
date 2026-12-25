'use client';
import { ApiError } from '@aquaflow/api-client';
import { Button, Empty, inr, invalidate, LinkButton, Loader, Notice, Panel, slot, useAction, useApi, useSession } from '@aquaflow/ui';
import { TIME_SLOTS } from '@aquaflow/types';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { AddressPick, Choice } from '../../address';
import { Money } from '../../parts';
import { Mine } from '../../shell';

type Method = 'ONLINE' | 'COD' | 'WALLET' | 'CREDIT';
function Checkout() {
  const { client, status } = useSession(); const router = useRouter(); const me = useApi<any>('/customers/me'); const [address, setAddress] = useState<any>(null); const [when, setWhen] = useState<(typeof TIME_SLOTS)[number]>('09:00-12:00'); const [method, setMethod] = useState<Method>('ONLINE'); const [notes, setNotes] = useState(''); const [quote, setQuote] = useState<any>(null); const [changed, setChanged] = useState(false); const [placed, setPlaced] = useState(false);
  const pin = address?.postalCode; const price = useAction(useCallback(async () => setQuote(await client.post<any>('/checkout/quote', { postalCode: pin })), [client, pin])); const { run } = price; useEffect(() => { void run(); }, [run, pin]);
  const place = useAction(async () => {
    try {
      const r = await client.post<any>('/checkout', { addressId: address.id, paymentMethod: method, deliverySlot: when, notes: notes.trim() || undefined, expectedTotal: quote.totals.total }); setPlaced(true); invalidate('/');
      router.replace(r.payment ? `/pay/${r.payment.paymentId}?to=/orders/${r.order.id}` : `/orders/${r.order.id}?new=1`);
    } catch (e) { if (e instanceof ApiError && ['PRICE_CHANGED', 'CART_ISSUES', 'OUT_OF_STOCK'].includes(e.code)) { setChanged(true); await run(); } throw e; }
  });
  if (placed) return <Loader>Placing your order</Loader>; if (!quote && !price.error) return <Loader>Preparing your order</Loader>; if (price.error && !quote) return <Notice tone="bad" title={price.error.message} action={<Button onClick={() => void run()}>Try again</Button>} />;
  if (!quote.lines.length) return <Empty title="Your cart is empty" action={<LinkButton href="/shop" tone="primary">Go to the shop</LinkButton>}>Add something first, then come back here.</Empty>;
  const t = quote.totals; const issues = quote.issues.filter((i: any) => i.code !== 'COUPON'); const wallet = Number(me.data?.wallet?.balance ?? 0); const corporate = me.data?.corporateAccount; const noCash = quote.vendors.filter((v: any) => !v.acceptsCod).map((v: any) => v.name);
  const options = [{ value: 'ONLINE' as const, label: 'Pay online', hint: 'UPI, card or net banking' }, { value: 'COD' as const, label: 'Pay on delivery', hint: noCash.length ? `${noCash.join(', ')} does not accept this` : 'Cash or UPI to the rider', off: noCash.length > 0 }, { value: 'WALLET' as const, label: 'AquaFlow wallet', hint: `${inr(me.data?.wallet?.balance ?? '0')} available`, off: wallet < Number(t.total) }, ...(corporate ? [{ value: 'CREDIT' as const, label: 'Company credit', hint: `${corporate.name}, due in ${corporate.paymentTermsDays} days` }] : [])];
  const chosen = options.find((o) => o.value === method)?.off ? null : method;
  return <><h1 className="mb-6 text-[2rem]">Checkout</h1><div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]"><div className="grid gap-9">
    <section><h2 className="mb-3 text-[1.375rem]">Where should it go?</h2><AddressPick value={address?.id ?? null} onChange={setAddress} /></section>
    <section><h2 className="mb-3 text-[1.375rem]">When suits you?</h2><Choice name="Delivery time" value={when} onChange={setWhen} options={TIME_SLOTS.map((s) => ({ value: s, label: slot(s) }))} /><p className="mt-2.5 text-ink-2">The seller delivers on the next day it can. Most need up to {Math.max(...quote.vendors.map((v: any) => v.leadTimeHours))} hours.</p></section>
    <section><h2 className="mb-3 text-[1.375rem]">How do you want to pay?</h2><Choice name="Payment" value={chosen} onChange={setMethod} options={options} />{wallet < Number(t.total) && wallet > 0 && <p className="mt-2.5 text-ink-2">Add money to your wallet to pay the full amount with it.</p>}</section>
    <section className="field max-w-xl"><label htmlFor="notes" className="font-medium">Note for the rider</label><textarea id="notes" className="input" maxLength={500} placeholder="Ring the bell twice, leave with the watchman" value={notes} onChange={(e) => setNotes(e.target.value)} /></section></div>
    <Panel title="Your order" className="lg:sticky lg:top-24"><ul className="mb-4 grid gap-2 border-b border-line pb-4">{quote.lines.map((l: any) => <li key={l.variantId} className="flex justify-between gap-4"><span>{l.quantity} × {l.productName}<span className="block text-[.9375rem] text-ink-2">{l.variantName}</span></span><span className="num">{inr(l.gross)}</span></li>)}</ul>
      <Money rows={[{ label: 'Products', value: t.subtotal, note: `GST of ${inr(t.tax)} included` }, { label: 'Coupon', value: `-${t.discount}`, hide: !Number(t.discount) }, { label: 'Delivery', value: t.delivery }, { label: 'Jar deposit', value: t.deposit, hide: !Number(t.deposit), note: 'You get this back' }]} total={{ label: 'Total', value: t.total }} />
      <div className="mt-4 grid gap-3">{issues.length > 0 && <Notice tone="warn" title="This order cannot be placed yet"><ul>{issues.map((i: any) => <li key={i.message}>{i.message}</li>)}</ul></Notice>}{changed && !place.error && <Notice tone="warn" title="The total changed. Please check it again." />}{place.error && <Notice tone="bad" title={place.error.message} />}
        <Button tone="primary" size="lg" busy={place.busy || price.busy} disabled={!address || !chosen || issues.length > 0 || status === 'offline'} onClick={() => void place.run()}>{method === 'ONLINE' ? `Pay ${inr(t.total)}` : `Place order, ${inr(t.total)}`}</Button>
        {!address && <p className="text-ink-2">Add an address to continue.</p>}{status === 'offline' && <p className="text-ink-2">You are offline. An order can only be placed with a connection.</p>}</div></Panel></div></>;
}
export default function Page() { return <Mine menu={false}><Checkout /></Mine>; }
