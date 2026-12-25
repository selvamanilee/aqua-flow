import { inr, label, LinkButton } from '@aquaflow/ui';
import { publicGet } from '@aquaflow/ui/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Stars } from '../../parts';
import { Wide } from '../../shell';
import { BookingPage } from './booking';

/** /services/<name> is an offer anyone can read. /services/<id> is a job of the signed-in person, as linked from messages. */
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i; type Props = { params: Promise<{ id: string }> };
const load = (slug: string) => publicGet<any>(`/service-catalog/by-slug/${encodeURIComponent(slug)}`);
export async function generateMetadata({ params }: Props): Promise<Metadata> { const { id } = await params; if (UUID.test(id)) return { title: 'Your service visit', robots: { index: false } }; const s = await load(id); return s ? { title: `${s.name} by ${s.vendor.displayName}`, description: s.description, alternates: { canonical: `/services/${s.slug}` } } : { title: 'Service not found' }; }
export default async function ServicePage({ params }: Props) {
  const { id } = await params; if (UUID.test(id)) return <BookingPage id={id} />; const s = await load(id); if (!s) notFound(); const plan = s.serviceType === 'AMC_VISIT';
  return <Wide className="py-6"><nav aria-label="Where you are" className="mb-5 text-ink-2"><Link className="link" href="/services">Purifier care</Link><span className="mx-2" aria-hidden>/</span>{s.category.name}</nav>
    <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_22rem]"><div className="grid gap-8"><header><h1 className="text-[2.375rem]">{s.name}</h1><p className="mt-2 flex flex-wrap gap-x-4"><Link className="link" href={`/sellers/${s.vendor.slug}`}>{s.vendor.displayName}</Link><Stars sum={s.vendor.ratingSum} count={s.vendor.ratingCount} long /></p><p className="mt-4 max-w-[65ch] text-lg">{s.description}</p></header>
      {!plan && <section><h2 className="mb-3 text-[1.375rem]">What happens</h2><ol className="grid gap-0">{[['You choose a day and time', 'The service provider confirms and sends a technician. You see the name and phone number.'], ['The technician checks', 'You get the water readings and what was found, in writing.'], ['You agree to the price', 'If parts or more work are needed, you get a price first. Say no and you pay only for the visit.'], ['You confirm the work', 'Give the code when everything works. Your warranty starts the same day.']].map(([t, d], i, all) => <li key={t} className="grid grid-cols-[2rem_1fr] gap-x-4"><span className="flex flex-col items-center"><span className="num grid h-8 w-8 place-items-center rounded-full bg-stone font-semibold text-kolam">{i + 1}</span>{i < all.length - 1 && <span className="w-0.5 flex-1 bg-line-strong" />}</span><div className="pt-0.5 pb-5"><h3 className="text-lg">{t}</h3><p className="max-w-[60ch] text-ink-2">{d}</p></div></li>)}</ol></section>}</div>
      <aside className="panel px-5 py-5"><p className="num text-[1.75rem] leading-tight font-semibold">{Number(s.visitCharge) ? `Visit ${inr(s.visitCharge)}` : 'Free visit'}</p><p className="text-ink-2">{Number(s.basePrice) > 0 && `Work from ${inr(s.basePrice)}. `}GST of {Number(s.gstRate)}% is added.</p><dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 border-y border-line py-4"><dt className="text-ink-2">Usually takes</dt><dd>{s.durationMins} minutes</dd><dt className="text-ink-2">Warranty on the work</dt><dd>{s.warrantyDays ? `${s.warrantyDays} days` : 'None'}</dd><dt className="text-ink-2">Kind</dt><dd>{label(s.serviceType)}</dd></dl>
        {plan ? <LinkButton href={s.amcPlans?.[0] ? `/amc/new?plan=${s.amcPlans[0].id}` : '/services'} tone="primary" size="lg" className="mt-5 w-full">Choose a yearly plan</LinkButton> : <LinkButton href={`/services/book?service=${s.slug}`} tone="primary" size="lg" className="mt-5 w-full">Choose a time</LinkButton>}</aside></div></Wide>;
}
