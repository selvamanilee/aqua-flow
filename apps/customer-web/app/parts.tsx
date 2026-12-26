'use client';
import { ART, artFor, Button, cx, imageSrc, inr, Overlay, useDesk } from '@aquaflow/ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, ReactNode, useState } from 'react';
import { priceOf, Product, stockOf, Variant } from './product';
import { useShop } from './state';

/** The photo of the product, or our drawing of its kind when the seller has not added one. */
export function Picture({ type, image, alt, className, photo }: { photo?: string; type: string; image?: { url?: string | null; fileId?: string | null } | string | null; alt: string; className?: string }) {
  const src = typeof image === 'string' ? image : imageSrc(image); const [broken, setBroken] = useState(false);
  return src && !broken ? <img src={src} alt={alt} width={400} height={400} loading="lazy" decoding="async" onError={() => setBroken(true)} className={photo ?? cx('object-contain', className)} /> : <svg viewBox="0 0 400 400" {...(alt ? { role: 'img', 'aria-label': alt } : { 'aria-hidden': true })} className={className} dangerouslySetInnerHTML={{ __html: ART[artFor(type)] }} />;
}
export function Stars({ sum, count, long }: { sum: number; count: number; long?: boolean }) {
  if (!count) return long ? <span className="text-ink-2">No reviews yet</span> : null; const v = sum / count;
  return <span className="inline-flex items-center gap-1 text-[.9375rem]"><i className="pi pi-star-fill text-[.8125rem] text-turmeric" aria-hidden /><span className="num font-medium">{v.toFixed(1)}</span><span className="sr-only"> of 5</span>{long && <span className="text-ink-2">from {count} {count === 1 ? 'review' : 'reviews'}</span>}</span>;
}
export function Stepper({ value, onChange, min = 1, max = 999, label, size }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string; size?: 'lg' }) {
  const set = (n: number) => onChange(Math.min(Math.max(n, min), max)); const b = cx('grid place-items-center text-lg hover:bg-sunk disabled:opacity-35', size === 'lg' ? 'w-12' : 'w-10');
  return <div role="group" aria-label={label} className={cx('inline-grid grid-cols-[auto_1fr_auto] overflow-hidden rounded-md border border-line-strong bg-panel text-ink', size === 'lg' ? 'h-12' : 'h-10')}><button type="button" className={b} aria-label="One less" disabled={value <= min} onClick={() => set(value - 1)}><i className="pi pi-minus text-xs" aria-hidden /></button><input className="num w-12 bg-transparent text-center font-semibold outline-none focus-visible:bg-water-wash" inputMode="numeric" aria-label={label} value={value} onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, '')); if (n) set(n); }} /><button type="button" className={b} aria-label="One more" disabled={value >= max} onClick={() => set(value + 1)}><i className="pi pi-plus text-xs" aria-hidden /></button></div>;
}
export const lineFor = (p: Product, x: Variant, quantity: number) => ({ variantId: x.id, quantity, name: p.name, variant: x.name, slug: p.slug, price: priceOf(x), seller: p.vendor.displayName, productType: p.productType, image: imageSrc(p.productImages[0]) });
export function AddButton({ product, variant, quantity = 1, size, children = 'Add to cart' }: { product: Product; variant: Variant; quantity?: number; size?: 'sm' | 'lg'; children?: ReactNode }) {
  const { add } = useShop(); const { toast } = useDesk(); const [busy, setBusy] = useState(false); const out = stockOf(variant) < 1;
  return <Button tone="primary" size={size} busy={busy} disabled={out} onClick={async () => { setBusy(true); try { await add(lineFor(product, variant, quantity)); } catch (e) { toast('Not added', 'bad', e instanceof Error ? e.message : undefined); } finally { setBusy(false); } }}>{out ? 'Sold out' : children}</Button>;
}
/** Products stand on a shelf: a drawing on one line, the facts below it. */
export function ProductTile({ product: p }: { product: Product }) {
  const x = p.productVariants[0]; if (!x) return null; const off = x.mrp && Number(x.mrp) > Number(priceOf(x));
  return (
    <li className="group relative flex flex-col">
      <div className="border-b-2 border-stone/70 dark:border-line-strong"><Picture type={p.productType} image={p.productImages[0]} alt="" photo="block aspect-[4/5] w-full rounded-t-lg object-cover" className="mx-auto block aspect-square w-full max-w-44 origin-bottom transition-transform duration-200 group-hover:scale-[1.03]" /></div>
      <div className="flex flex-1 flex-col gap-1 pt-3"><h3 className="text-[1.0625rem]"><Link href={`/products/${p.slug}`} className="no-underline after:absolute after:inset-0 group-hover:underline">{p.name}</Link></h3>
        <p className="flex flex-wrap items-center gap-x-2.5 text-[.9375rem] text-ink-2"><span>{p.vendor.displayName}</span><Stars sum={p.ratingSum} count={p.ratingCount} /></p>
        <div className="relative mt-auto flex items-end justify-between gap-2 pt-2"><p className="num text-lg leading-tight font-semibold">{p.productVariants.length > 1 && <span className="text-[.9375rem] font-normal text-ink-2">from </span>}{inr(p.fromPrice ?? priceOf(x))}{off && p.productVariants.length === 1 && <s className="ml-1.5 text-[.9375rem] font-normal text-ink-2">{inr(x.mrp)}</s>}</p>{p.productVariants.length > 1 ? <Link href={`/products/${p.slug}`} className="btn btn-secondary btn-sm z-10">Choose size</Link> : <span className="z-10"><AddButton product={p} variant={x} size="sm">Add</AddButton></span>}</div></div>
    </li>
  );
}
export const Shelf = ({ products }: { products: Product[] }) => <ul className="grid grid-cols-2 gap-x-5 gap-y-9 sm:gap-x-8 md:grid-cols-3 lg:grid-cols-4">{products.map((p) => <ProductTile key={p.id} product={p} />)}</ul>;

/** Delivery depends on the PIN code. It is kept on this device and used on every list. */
export function PinField({ onDone, compact, autoFocus }: { onDone?: (pin: string) => void; compact?: boolean; autoFocus?: boolean }) {
  const { pin, setPin } = useShop(); const [v, setV] = useState<string | null>(null); const [bad, setBad] = useState(false); const value = v ?? pin;
  const save = (e: FormEvent) => { e.preventDefault(); if (!/^[1-9]\d{5}$/.test(value)) { setBad(true); return; } setPin(value); setV(null); onDone?.(value); };
  return <form onSubmit={save} noValidate className="grid gap-1.5"><label htmlFor={compact ? 'pin-c' : 'pin-f'} className="font-medium">PIN code</label><div className="flex gap-2"><input id={compact ? 'pin-c' : 'pin-f'} className="input num !w-36" inputMode="numeric" autoComplete="postal-code" maxLength={6} autoFocus={autoFocus} value={value} aria-invalid={bad} aria-describedby={bad ? 'pin-bad' : undefined} onChange={(e) => { setBad(false); setV(e.target.value.replace(/\D/g, '')); }} /><Button type="submit" tone={compact ? 'secondary' : 'primary'}>Check</Button></div>{bad && <p id="pin-bad" className="error">Enter the six digits of your PIN code</p>}</form>;
}
export function PinButton({ className }: { className?: string }) {
  const { pin } = useShop(); const [open, setOpen] = useState(false); const router = useRouter(); const path = usePathname(); const params = useSearchParams();
  return <><button type="button" onClick={() => setOpen(true)} className={cx('inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-[.9688rem] font-medium hover:bg-sunk', className)}><i className="pi pi-map-marker text-water" aria-hidden />{pin ? <span className="num">{pin}</span> : 'Set PIN code'}</button>
    <Overlay open={open} onClose={() => setOpen(false)} title="Where do you want your water?"><div className="grid gap-4"><p className="text-ink-2">We then show only what sellers deliver to your street.</p><PinField autoFocus onDone={(v) => { setOpen(false); if (path === '/shop') { const q = new URLSearchParams(params.toString()); q.set('pin', v); q.delete('page'); router.push(`/shop?${q}`); } }} /></div></Overlay></>;
}
export const Money = ({ rows, total }: { rows: { label: string; value: string | number; hide?: boolean; note?: string }[]; total: { label: string; value: string } }) => <dl className="grid gap-2">{rows.filter((r) => !r.hide).map((r) => <div key={r.label} className="flex justify-between gap-4"><dt className="text-ink-2">{r.label}{r.note && <span className="block text-[.875rem]">{r.note}</span>}</dt><dd className="num">{typeof r.value === 'string' && r.value.startsWith('-') ? `−${inr(r.value.slice(1))}` : inr(r.value)}</dd></div>)}<div className="mt-1 flex justify-between gap-4 border-t border-line-strong pt-3 text-lg font-semibold"><dt>{total.label}</dt><dd className="num">{inr(total.value)}</dd></div></dl>;
