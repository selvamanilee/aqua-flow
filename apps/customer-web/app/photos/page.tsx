import { PHOTOS, PRODUCT_PHOTOS } from '@aquaflow/ui';
import type { Metadata } from 'next';
import { Wide } from '../shell';

export const metadata: Metadata = { title: 'Photo credits', alternates: { canonical: '/photos' } };
export default function PhotoCredits() {
  const rows = [...Object.values(PHOTOS).map((p) => ({ use: p.alt, by: p.by, licence: p.licence, source: p.source })), ...PRODUCT_PHOTOS];
  return <Wide className="py-8"><h1 className="text-[2rem]">Photo credits</h1><p className="mt-1.5 max-w-[65ch] text-ink-2">These photographers share their work on Wikimedia Commons. We made the photos smaller and cropped some of them. Photos that sellers add belong to the sellers.</p>
    <ul className="mt-7 divide-y divide-line border-y border-line">{rows.map((r) => <li key={r.use} className="grid gap-x-8 gap-y-1 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]"><a className="link justify-self-start" href={r.source}>{r.use}</a><span>{r.by}</span><span className="text-ink-2">{r.licence}</span></li>)}</ul></Wide>;
}
