'use client';
import { cx, inr, LinkButton, useApi, useDesk, useSession } from '@aquaflow/ui';
import Link from 'next/link';
import { useState } from 'react';
import { AddButton, Picture, PinField, Stars, Stepper } from '../../parts';
import { priceOf, Product, stockOf } from '../../product';
import { useShop } from '../../state';

export function Buy({ product: p }: { product: Product }) {
  const [id, setId] = useState((p.productVariants.find((x) => stockOf(x) > 0) ?? p.productVariants[0])?.id); const [n, setN] = useState(1); const [change, setChange] = useState(false); const { pin, send } = useShop(); const { status, session } = useSession(); const { toast } = useDesk();
  const near = useApi<{ meta: { total: number } }>(pin ? '/search' : null, { vendor: p.vendor.slug, postalCode: pin, pageSize: 1 }); const saved = useApi<any[]>(status === 'ready' && session?.customer ? '/customers/me/wishlist' : null);
  const x = p.productVariants.find((v) => v.id === id); const kept = !!saved.data?.some((w) => (w.productId ?? w.product?.id) === p.id); const v = p.vendor.vendorProfile; const water = p.productType === 'WATER_JAR' || p.productType === 'WATER_BOTTLE';
  if (!x) return <h1 className="text-[2rem]">{p.name}</h1>;
  const price = priceOf(x); const left = stockOf(x);
  return (
    <div className="grid gap-8 md:grid-cols-2 lg:gap-14">
      <div className="grid place-items-end rounded-[10px] bg-sunk px-8 pt-8 md:min-h-[27rem]"><Picture type={p.productType} image={p.productImages[0]} alt={p.productImages[0]?.altText ?? p.name} className="mx-auto block aspect-square w-full max-w-96" /></div>
      <div className="grid content-start gap-5"><div><h1 className="text-[2rem] sm:text-[2.375rem]">{p.name}</h1><p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1"><span className="text-ink-2">Sold by <Link className="link" href={`/sellers/${p.vendor.slug}`}>{p.vendor.displayName}</Link></span><Stars sum={p.ratingSum} count={p.ratingCount} long /></p></div>
        {p.productVariants.length > 1 && <fieldset><legend className="mb-2 font-medium">Size</legend><div className="flex flex-wrap gap-2.5">{p.productVariants.map((o) => <label key={o.id} className={cx('cursor-pointer rounded-md border px-4 py-2 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[var(--focus)]', o.id === id ? 'border-water bg-water-wash' : 'border-line-strong hover:bg-sunk')}><input type="radio" name="size" className="sr-only" checked={o.id === id} onChange={() => { setId(o.id); setN(1); }} /><span className="block font-semibold">{o.name}</span><span className="num text-ink-2">{stockOf(o) > 0 ? inr(priceOf(o)) : 'Sold out'}</span></label>)}</div></fieldset>}
        <div><p className="num text-[2rem] leading-tight font-semibold">{inr(price)}{x.mrp && Number(x.mrp) > Number(price) && <s className="ml-3 text-xl font-normal text-ink-2">{inr(x.mrp)}</s>}</p><p className="text-ink-2">With GST{p.isReturnableJar && Number(p.jarDeposit) > 0 ? `. Deposit ${inr(p.jarDeposit)} for each jar you do not have yet, returned when you give it back.` : ''}</p></div>
        <div className="flex flex-wrap items-center gap-3"><Stepper size="lg" label="Quantity" value={n} max={Math.max(1, left)} onChange={setN} /><AddButton product={p} variant={x} quantity={n} size="lg" />
          <button type="button" className="icon-btn !h-12 !w-12 border border-line-strong" aria-pressed={kept} aria-label={kept ? 'Remove from saved products' : 'Save this product'} onClick={async () => { if (status !== 'ready') { toast('Sign in to save products', 'info'); return; } try { if ((await send(kept ? `Remove ${p.name} from saved products` : `Save ${p.name}`, kept ? 'DELETE' : 'POST', `/customers/me/wishlist/${p.id}`)) === 'sent') { saved.reload(); toast(kept ? 'Removed from saved products' : 'Saved'); } } catch (e) { toast('Not saved', 'bad', (e as Error).message); } }}><i className={cx('pi text-lg', kept ? 'pi-heart-fill text-bad' : 'pi-heart')} aria-hidden /></button></div>
        {left > 0 && left <= 10 && <p className="font-medium text-warn">Only {left} left</p>}
        <div className="grid gap-3 border-t border-line pt-5">{pin && !change ? <p className="flex flex-wrap items-baseline gap-x-2" aria-live="polite"><i className={cx('pi', near.loading ? 'pi-spinner animate-spin text-ink-2' : near.data?.meta.total ? 'pi-check-circle text-good' : 'pi-times-circle text-bad')} aria-hidden /><span>{near.loading ? `Checking ${pin}` : near.data?.meta.total ? `Delivered to ${pin}${v ? `, usually within ${v.leadTimeHours} hours` : ''}` : `${p.vendor.displayName} does not deliver to ${pin} yet`}</span><button type="button" className="link" onClick={() => setChange(true)}>Change</button></p> : <PinField compact onDone={() => setChange(false)} />}
          {v && <p className="text-ink-2">{Number(v.deliveryFee) ? `Delivery ${inr(v.deliveryFee)}${v.freeDeliveryAbove ? `, free from ${inr(v.freeDeliveryAbove)}` : ''}.` : 'Free delivery.'}{Number(v.minOrderAmount) > 0 && ` Smallest order ${inr(v.minOrderAmount)}.`} {v.acceptsCod ? 'Pay online or on delivery.' : 'Pay online.'}</p>}
          {water && left > 0 && <p><LinkButton href={`/subscriptions/new?product=${p.slug}&size=${x.id}`} icon="pi-sync">Get this on fixed days</LinkButton></p>}</div></div></div>
  );
}
