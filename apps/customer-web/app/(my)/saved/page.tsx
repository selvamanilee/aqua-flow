'use client';
import { Empty, Failure, LinkButton, Loader, PageHead, useApi } from '@aquaflow/ui';
import Link from 'next/link';
import { Picture } from '../../parts';
import { Mine } from '../../shell';
function Saved() {
  const { data, error, loading, reload } = useApi<any[]>('/customers/me/wishlist', undefined, { offline: true }); if (loading) return <Loader>Opening your saved products</Loader>; if (error) return <Failure error={error} retry={reload} />;
  if (!data?.length) return <div className="panel"><Empty title="Nothing saved yet" action={<LinkButton href="/shop" tone="primary">Go to the shop</LinkButton>}>Use the heart on a product page to keep it here.</Empty></div>;
  return <ul className="grid gap-x-5 gap-y-8 sm:grid-cols-3">{data.map(({ product: p }) => <li key={p.id} className="relative"><span className="block rounded-lg bg-sunk px-6 pt-6"><Picture type={p.productType} image={p.productImages?.[0]} alt="" className="mx-auto block aspect-square w-full max-w-44" /></span><h2 className="mt-3 text-[1.0625rem]"><Link href={`/products/${p.slug}`} className="no-underline after:absolute after:inset-0 hover:underline">{p.name}</Link></h2><p className="text-ink-2">{p.vendor.displayName}</p></li>)}</ul>;
}
export default function Page() { return <Mine><PageHead title="Saved products" /><Saved /></Mine>; }
