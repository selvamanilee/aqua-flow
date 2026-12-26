import { Empty, label, Photo, PhotoCredit } from '@aquaflow/ui';
import { publicList } from '@aquaflow/ui/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Stars } from '../parts';
import { Wide } from '../shell';

export const metadata: Metadata = { title: 'Sellers and service providers', alternates: { canonical: '/sellers' } };
export interface Seller { id: string; displayName: string; slug: string; businessType: string; ratingSum: number; ratingCount: number; vendorProfile: { description: string | null; minOrderAmount: string; deliveryFee: string; freeDeliveryAbove: string | null; leadTimeHours: number; acceptsCod: boolean } | null }
export default async function Sellers() {
  const { data } = await publicList<Seller>('/vendors?pageSize=100');
  return <Wide className="py-8"><header className="grid items-center gap-x-10 gap-y-6 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]"><div><h1 className="text-[2rem]">Sellers and service providers</h1><p className="mt-1.5 max-w-[65ch] text-ink-2">Every business here was checked by our team before it could sell.</p></div><figure className="grid gap-1.5"><Photo name="street" className="aspect-[2/1] w-full rounded-[10px]" /><figcaption className="text-ink-2"><PhotoCredit name="street" /></figcaption></figure></header>
    {data.length ? <ul className="mt-7 divide-y divide-line border-y border-line">{data.map((s) => <li key={s.id}><Link href={`/sellers/${s.slug}`} className="group grid gap-x-8 gap-y-1 py-4 no-underline sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]"><span><span className="block text-lg font-semibold group-hover:underline">{s.displayName}</span><span className="text-ink-2">{label(s.businessType)}</span></span><span className="text-ink-2">{s.vendorProfile?.description}</span><span>{s.ratingCount ? <Stars sum={s.ratingSum} count={s.ratingCount} /> : <span className="text-ink-2">New</span>}</span></Link></li>)}</ul> : <Empty title="No sellers yet">Businesses appear here as soon as they are approved.</Empty>}</Wide>;
}
