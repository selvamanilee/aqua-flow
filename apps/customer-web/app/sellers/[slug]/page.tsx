import { Empty, inr, label } from '@aquaflow/ui';
import { publicGet, publicList } from '@aquaflow/ui/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Shelf, Stars } from '../../parts';
import { Product } from '../../product';
import { Wide } from '../../shell';
import type { Seller } from '../page';

type Props = { params: Promise<{ slug: string }> };
const load = (slug: string) => publicGet<Seller>(`/vendors/by-slug/${encodeURIComponent(slug)}`);
export async function generateMetadata({ params }: Props): Promise<Metadata> { const s = await load((await params).slug); return { title: s?.displayName ?? 'Seller not found', description: s?.vendorProfile?.description ?? undefined }; }
export default async function SellerPage({ params }: Props) {
  const s = await load((await params).slug); if (!s) notFound(); const care = s.businessType === 'RO_SERVICE_PROVIDER'; const p = s.vendorProfile;
  const [goods, services] = await Promise.all([publicList<Product>(`/search?vendor=${s.slug}&pageSize=48`), care ? publicList<any>('/service-catalog?pageSize=100') : null]); const offers = services?.data.filter((x) => x.vendor.id === s.id && x.serviceType !== 'AMC_VISIT') ?? [];
  return <Wide className="py-8"><header className="grid gap-2 border-b-2 border-stone pb-6 dark:border-line-strong"><h1 className="text-[2.25rem]">{s.displayName}</h1><p className="flex flex-wrap gap-x-4 text-ink-2"><span>{label(s.businessType)}</span><Stars sum={s.ratingSum} count={s.ratingCount} long /></p>{p?.description && <p className="max-w-[68ch] text-lg">{p.description}</p>}
    {p && !care && <p className="text-ink-2">{Number(p.deliveryFee) ? `Delivery ${inr(p.deliveryFee)}` : 'Free delivery'}{p.freeDeliveryAbove && Number(p.deliveryFee) > 0 && `, free from ${inr(p.freeDeliveryAbove)}`}. {Number(p.minOrderAmount) > 0 && `Smallest order ${inr(p.minOrderAmount)}. `}Usually within {p.leadTimeHours} hours.</p>}</header>
    {offers.length > 0 && <section className="mt-9"><h2 className="mb-3 text-[1.5rem]">Services</h2><ul className="divide-y divide-line border-y border-line">{offers.map((o) => <li key={o.id}><Link href={`/services/${o.slug}`} className="group flex flex-wrap justify-between gap-x-6 py-3.5 no-underline"><span className="font-semibold group-hover:underline">{o.name}</span><span className="num">{Number(o.visitCharge) ? `Visit ${inr(o.visitCharge)}` : 'Free visit'}</span></Link></li>)}</ul></section>}
    {goods.data.length > 0 ? <section className="mt-9"><h2 className="mb-5 text-[1.5rem]">Products</h2><Shelf products={goods.data} /></section> : !offers.length && <Empty title="Nothing on sale right now">Come back later or look at other sellers.</Empty>}</Wide>;
}
