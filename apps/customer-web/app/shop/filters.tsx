'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useShop } from '../state';

/** Every filter lives in the address, so a result can be shared and the back button works. */
export function Filters({ at }: { at: Record<string, string | number> }) {
  const router = useRouter(); const { pin, setPin } = useShop();
  const go = (c: Record<string, string>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries({ ...at, page: '', ...c })) if (v) p.set(k, String(v)); router.push(`/shop${p.size ? `?${p}` : ''}`, { scroll: false }); };
  useEffect(() => { if (at.pin && at.pin !== pin) setPin(String(at.pin)); }, [at.pin]);  // A shared link sets the PIN code once.
  return <div className="mt-5 mb-8 flex flex-wrap items-center gap-x-5 gap-y-3 border-y border-line py-3">
    <label className="flex items-center gap-2"><span className="text-ink-2">Sort by</span><select className="input !w-auto" value={String(at.order) || 'relevance'} onChange={(e) => go({ order: e.target.value === 'relevance' ? '' : e.target.value })}><option value="relevance">Best match</option><option value="price_asc">Lowest price</option><option value="price_desc">Highest price</option><option value="rating">Best rated</option><option value="newest">Newest</option></select></label>
    <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5 accent-[var(--water)]" checked={at.stock === '1'} onChange={(e) => go({ stock: e.target.checked ? '1' : '' })} />In stock only</label>
    {(at.pin || pin) && <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5 accent-[var(--water)]" checked={!!at.pin} onChange={(e) => go({ pin: e.target.checked ? pin : '' })} />Delivered to <span className="num">{at.pin || pin}</span></label>}
    {at.seller && <button type="button" className="link" onClick={() => go({ seller: '' })}>Show all sellers</button>}</div>;
}
