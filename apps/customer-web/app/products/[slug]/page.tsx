import { date } from '@aquaflow/ui';
import { publicGet, publicList } from '@aquaflow/ui/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Shelf, Stars } from '../../parts';
import { priceOf, Product, stockOf } from '../../product';
import { Remember } from '../../recent';
import { Wide } from '../../shell';
import { Buy } from './buy';

interface Review { id: string; rating: number; title: string | null; body: string | null; createdAt: string; customer: { name: string } }
type Props = { params: Promise<{ slug: string }> };
const load = (slug: string) => publicGet<Product>(`/products/by-slug/${encodeURIComponent(slug)}`);
export async function generateMetadata({ params }: Props): Promise<Metadata> { const p = await load((await params).slug); return p ? { title: `${p.name} from ${p.vendor.displayName}`, description: p.description?.slice(0, 155) ?? undefined, alternates: { canonical: `/products/${p.slug}` } } : { title: 'Product not found' }; }

export default async function ProductPage({ params }: Props) {
  const p = await load((await params).slug); if (!p) notFound();
  const [reviews, more] = await Promise.all([publicList<Review>(`/products/${p.id}/reviews?pageSize=10`), publicList<Product>(`/search?vendor=${p.vendor.slug}&pageSize=5`)]); const others = more.data.filter((x) => x.id !== p.id).slice(0, 4);
  const facts = [...Object.entries(p.attributes ?? {}), ...(p.brand ? [['Brand', p.brand]] : []), ['GST', `${Number(p.gstRate)}%, included in the price`]];
  const json = { '@context': 'https://schema.org', '@type': 'Product', name: p.name, description: p.description, brand: p.brand ?? undefined, offers: p.productVariants.map((x) => ({ '@type': 'Offer', sku: x.sku, price: priceOf(x), priceCurrency: 'INR', availability: `https://schema.org/${stockOf(x) > 0 ? 'InStock' : 'OutOfStock'}`, seller: { '@type': 'Organization', name: p.vendor.displayName } })), ...(p.ratingCount && { aggregateRating: { '@type': 'AggregateRating', ratingValue: (p.ratingSum / p.ratingCount).toFixed(1), reviewCount: p.ratingCount } }) };
  return <Wide className="py-6"><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(json).replace(/</g, '\\u003c') }} />
    <nav aria-label="Where you are" className="mb-5 text-[.9688rem] text-ink-2"><Link className="link" href="/shop">Shop</Link><span className="mx-2" aria-hidden>/</span><Link className="link" href={`/shop?category=${p.category.slug}`}>{p.category.name}</Link></nav>
    <Remember slug={p.slug} /><Buy product={p} />
    <div className="mt-14 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <div className="grid content-start gap-10">{p.description && <section><h2 className="mb-2 text-[1.375rem]">About this product</h2><p className="max-w-[68ch] whitespace-pre-line">{p.description}</p></section>}
        <section aria-labelledby="reviews"><h2 id="reviews" className="mb-1 text-[1.375rem]">What buyers say</h2><Stars sum={p.ratingSum} count={p.ratingCount} long />{reviews.data.length > 0 && <ul className="mt-4 divide-y divide-line border-y border-line">{reviews.data.map((r) => <li key={r.id} className="py-4"><p className="flex flex-wrap items-baseline gap-x-3"><Stars sum={r.rating} count={1} />{r.title && <span className="font-semibold">{r.title}</span>}</p>{r.body && <p className="mt-1 max-w-[68ch]">{r.body}</p>}<p className="mt-1 text-[.9375rem] text-ink-2">{r.customer.name}, {date(r.createdAt)}</p></li>)}</ul>}</section></div>
      <aside className="grid content-start gap-8"><section><h2 className="mb-2 text-[1.375rem]">Details</h2><dl className="divide-y divide-line border-y border-line">{facts.map(([k, v]) => <div key={k} className="grid grid-cols-[9rem_1fr] gap-3 py-2.5"><dt className="text-ink-2">{k}</dt><dd>{v}</dd></div>)}</dl></section>
        {!!p.productQualityDocuments?.length && <section><h2 className="mb-2 text-[1.375rem]">Tested water</h2><ul className="grid gap-2">{p.productQualityDocuments.map((d) => <li key={d.id} className="flex gap-3"><i className="pi pi-verified mt-1 text-good" aria-hidden /><span><span className="block font-medium">{d.title}</span>{d.certificate && <span className="text-ink-2">Tested on {date(d.certificate.issuedAt)}</span>}</span></li>)}</ul></section>}</aside></div>
    {others.length > 0 && <section aria-labelledby="more" className="mt-14"><h2 id="more" className="mb-5 text-[1.375rem]">More from {p.vendor.displayName}</h2><Shelf products={others} /></section>}</Wide>;
}
