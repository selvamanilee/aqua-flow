'use client';
import { useSession } from '@aquaflow/auth';
import { useEffect, useState } from 'react';
import { Shelf } from './parts';
import { Product } from './product';

const KEY = 'recent'; const KEPT = 8; const SHOWN = 4;

/** Notes on this device which products a signed-in customer looked at. The list never leaves the device and goes with sign-out. */
export function Remember({ slug }: { slug: string }) {
  const { cache } = useSession();
  useEffect(() => { if (cache) void cache.read<string[]>(KEY).then((seen) => cache.write(KEY, [slug, ...(seen?.value ?? []).filter((s) => s !== slug)].slice(0, KEPT), 90 * 86_400_000)); }, [cache, slug]);
  return null;
}
/** Only the names of the pages are kept; price and stock are read again. Products that are no longer sold drop out. */
export function Recent() {
  const { cache, client } = useSession(); const [products, setProducts] = useState<Product[]>([]);
  useEffect(() => {
    let on = true; setProducts([]);
    void cache?.read<string[]>(KEY).then(async (seen) => {
      const found = await Promise.all((seen?.value ?? []).slice(0, SHOWN).map((s) => client.get<Product>(`/products/by-slug/${encodeURIComponent(s)}`).catch(() => null)));
      if (on) setProducts(found.filter((p): p is Product => !!p));
    });
    return () => { on = false; };
  }, [cache, client]);
  return products.length ? <section aria-labelledby="recent"><h2 id="recent" className="mb-6 text-[1.75rem]">You looked at these</h2><Shelf products={products} /></section> : null;
}
