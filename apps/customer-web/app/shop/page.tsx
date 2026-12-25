import { cx, Empty, LinkButton } from '@aquaflow/ui';
import { publicGet, publicList } from '@aquaflow/ui/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Down } from '../hero';
import { Shelf } from '../parts';
import { Product } from '../product';
import { Wide } from '../shell';
import { Filters } from './filters';

type Query = Record<string, string | string[] | undefined>;
interface Category { id: string; name: string; slug: string; kind: string }
const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? '';
export async function generateMetadata({ searchParams }: { searchParams: Promise<Query> }): Promise<Metadata> { const q = await searchParams; return { title: one(q.q) ? `Results for ${one(q.q)}` : 'Water, purifiers and parts', alternates: { canonical: '/shop' } }; }

export default async function Shop({ searchParams }: { searchParams: Promise<Query> }) {
  const s = await searchParams; const at = { q: one(s.q).slice(0, 80), category: one(s.category), pin: /^[1-9]\d{5}$/.test(one(s.pin)) ? one(s.pin) : '', order: one(s.order), stock: one(s.stock), seller: one(s.seller), page: Math.max(1, Number(one(s.page)) || 1) };
  const api = new URLSearchParams({ pageSize: '24', page: String(at.page), ...(at.q && { q: at.q }), ...(at.category && { category: at.category }), ...(at.pin && { postalCode: at.pin }), ...(['price_asc', 'price_desc', 'rating', 'newest'].includes(at.order) && { order: at.order }), ...(at.stock === '1' && { inStock: 'true' }), ...(at.seller && { vendor: at.seller }) });
  const [categories, found] = await Promise.all([publicGet<Category[]>('/categories', 300), publicList<Product>(`/search?${api}`)]); const list = found.data; const { total, totalPages } = found.meta;
  const href = (c: Partial<Record<keyof typeof at, string | number>>): string => { const p = new URLSearchParams(); for (const [k, v] of Object.entries({ ...at, page: 1, ...c })) if (v && !(k === 'page' && v === 1)) p.set(k, String(v)); return `/shop${p.size ? `?${p}` : ''}`; };
  const current = categories?.find((c) => c.slug === at.category); const tab = 'rounded-full border px-4 py-1.5 font-medium whitespace-nowrap no-underline'; const chip = (on: boolean) => cx(tab, on ? 'border-water bg-water text-on-water' : 'border-line-strong hover:bg-sunk');
  return <Wide className="py-8"><h1 className="text-[2rem]">{at.q ? `Results for “${at.q}”` : current?.name ?? 'Water, purifiers and parts'}</h1><p className="mt-1.5 text-ink-2">{total} {total === 1 ? 'product' : 'products'}{at.pin && ` delivered to ${at.pin}`}</p>
    <nav aria-label="Categories" className="-mx-4 mt-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0"><Link href={href({ category: '' })} aria-current={!at.category ? 'page' : undefined} className={chip(!at.category)}>Everything</Link>{categories?.map((c) => <Link key={c.id} href={href({ category: c.slug })} aria-current={at.category === c.slug ? 'page' : undefined} className={chip(at.category === c.slug)}>{c.name}</Link>)}</nav>
    <Filters key={JSON.stringify(at)} at={at} />
    {list.length ? <Shelf products={list} /> : !categories ? <Down /> : <Empty title={at.pin ? `Nothing here is delivered to ${at.pin}` : 'Nothing matches'} action={<LinkButton href={at.pin ? href({ pin: '' }) : '/shop'}>{at.pin ? 'Show products for all PIN codes' : 'Clear search and filters'}</LinkButton>}>{at.pin ? 'Sellers add new areas often. You can look at products from other places meanwhile.' : 'Try a shorter word or another category.'}</Empty>}
    {totalPages > 1 && <nav aria-label="Pages" className="mt-10 flex items-center justify-center gap-4">{at.page > 1 && <LinkButton href={href({ page: at.page - 1 })}>Previous</LinkButton>}<span className="num text-ink-2">Page {at.page} of {totalPages}</span>{at.page < totalPages && <LinkButton href={href({ page: at.page + 1 })}>Next</LinkButton>}</nav>}</Wide>;
}
