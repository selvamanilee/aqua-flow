import { inr, LinkButton, Photo, PhotoCredit } from '@aquaflow/ui';
import { publicGet, publicList } from '@aquaflow/ui/server';
import Link from 'next/link';
import { Down, Hero } from './hero';
import { Shelf } from './parts';
import { Product } from './product';
import { Recent } from './recent';
import { Wide } from './shell';

interface Service { id: string; name: string; slug: string; description: string; serviceType: string; visitCharge: string; vendor: { displayName: string } }

export default async function Home() {
  const [jars, all, services] = await Promise.all([publicList<Product>('/search?productType=WATER_JAR&order=price_asc&inStock=true&pageSize=1'), publicList<Product>('/search?pageSize=8'), publicList<Service>('/service-catalog?pageSize=100')]);
  // One service of each kind.
  const offers = [...new Map(services.data.filter((s) => s.serviceType !== 'AMC_VISIT').map((s) => [s.serviceType, s] as const)).values()].slice(0, 5); const plan = await publicGet<{ data: { name: string; price: string; visits: number }[] }>('/amc-plans?pageSize=1');
  return <>
    <Hero first={jars.data[0] ?? null} />
    <Wide className="grid gap-16 pt-14">
      <section aria-labelledby="popular"><div className="mb-6 flex flex-wrap items-end justify-between gap-3"><h2 id="popular" className="text-[1.75rem]">On the shelf today</h2><LinkButton href="/shop">See all water and parts</LinkButton></div>{all.data.length ? <Shelf products={all.data} /> : <Down />}</section>
      <Recent />
      <section aria-labelledby="round" className="grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"><h2 id="round" className="text-[1.75rem]">How a jar goes round</h2>
        <ol className="grid gap-6 sm:grid-cols-3">{[['You pay a deposit once', 'Only for jars you do not have yet. When you swap an empty jar for a full one, you pay for the water alone.'], ['The rider swaps the jars', 'Give the code from your order when the rider hands over full jars and takes the empty ones.'], ['You always see the count', 'Your page shows how many jars you hold from each seller and the deposit that belongs to you.']].map(([t, d], i) => <li key={t} className="border-t-2 border-stone pt-3 dark:border-line-strong"><h3 className="text-lg"><span className="num mr-2 text-ink-2">{i + 1}</span>{t}</h3><p className="mt-1.5 text-ink-2">{d}</p></li>)}</ol></section>
      <section aria-labelledby="days" className="grid items-center gap-6 overflow-hidden rounded-[10px] bg-sunk p-6 sm:p-9 md:grid-cols-[14rem_minmax(0,1fr)_auto]"><figure className="grid gap-1.5"><Photo name="glass" className="aspect-square w-full rounded-lg max-md:aspect-[2/1]" /><figcaption className="text-ink-2"><PhotoCredit name="glass" /></figcaption></figure><div><h2 id="days" className="text-[1.75rem]">Water on your fixed days</h2><p className="mt-2 max-w-[60ch] text-ink-2">Choose the days and the number of jars. Skip a day or pause while you travel, up to the evening before.</p></div><LinkButton href="/subscriptions/new" tone="primary" size="lg">Set up a subscription</LinkButton></section>
      {offers.length > 0 && <section aria-labelledby="care" className="grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"><div><h2 id="care" className="text-[1.75rem]">Someone to look after your purifier</h2><p className="mt-2 text-ink-2">A verified technician checks the water, shows you a price, and starts only when you agree.{plan?.data[0] && ` Or take ${plan.data[0].name.toLowerCase()} for ${inr(plan.data[0].price)} and GST.`}</p><p className="mt-4 mb-6"><LinkButton href="/services">See all purifier care</LinkButton></p><figure className="grid gap-1.5"><Photo name="care" className="aspect-[3/2] w-full rounded-[10px]" /><figcaption className="text-ink-2"><PhotoCredit name="care" /></figcaption></figure></div>
        <ul className="divide-y divide-line self-start border-y border-line">{offers.map((s) => <li key={s.id}><Link href={`/services/${s.slug}`} className="group flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3.5 no-underline"><span className="min-w-0"><span className="block text-lg font-semibold group-hover:underline">{s.name}</span><span className="text-ink-2">{s.vendor.displayName}</span></span><span className="num font-medium">{Number(s.visitCharge) ? `Visit ${inr(s.visitCharge)}` : 'Free visit'}</span></Link></li>)}</ul></section>}
    </Wide></>;
}
