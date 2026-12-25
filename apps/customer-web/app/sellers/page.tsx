import { Empty, label } from '@aquaflow/ui';
import { publicList } from '@aquaflow/ui/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Stars } from '../parts';
import { Wide } from '../shell';

export const revalidate = 60;
export const metadata: Metadata = { title: 'Sellers and service providers', alternates: { canonical: '/sellers' } };
export interface Seller { id: string; displayName: string; slug: string; businessType: string; ratingSum: number; ratingCount: number; vendorProfile: { description: string | null; minOrderAmount: string; deliveryFee: string; freeDeliveryAbove: string | null; leadTimeHours: number; acceptsCod: boolean } | null }
export default async function Sellers() {
  const { data } = await publicList<Seller>('/vendors?pageSize=100');
  return <Wide className="py-8"><h1 className="text-[2rem]">Sellers and service providers</h1><p className="mt-1.5 max-w-[65ch] text-ink-2">Every business here was checked by our team before it could sell.</p>
    {data.length ? <ul className="mt-7 divide-y divide-line border-y border-line">{data.map((s) => <li key={s.id}><Link href={`/sellers/${s.slug}`} className="group grid gap-x-8 gap-y-1 py-4 no-underline sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]"><span><span className="block text-lg font-semibold group-hover:underline">{s.displayName}</span><span className="text-ink-2">{label(s.businessType)}</span></span><span className="text-ink-2">{s.vendorProfile?.description}</span><span>{s.ratingCount ? <Stars sum={s.ratingSum} count={s.ratingCount} /> : <span className="text-ink-2">New</span>}</span></Link></li>)}</ul> : <Empty title="No sellers yet">Businesses appear here as soon as they are approved.</Empty>}</Wide>;
}
