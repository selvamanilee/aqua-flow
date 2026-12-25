'use client';
import { date, Empty, LinkButton, PageHead } from '@aquaflow/ui';
import { Records } from '../../list';
import { Mine } from '../../shell';
export default function Page() {
  const add = <LinkButton href="/services#plans" tone="primary">Compare yearly plans</LinkButton>;
  return <Mine><PageHead title="Yearly care" actions={add} /><Records path="/amc-contracts" noun="contracts" empty={<Empty title="No yearly plan yet" action={add}>Planned visits for your purifier at one price.</Empty>}
    row={(c) => ({ key: c.id, href: `/amc/${c.id}`, title: c.plan.name, text: `${c.vendor.displayName}, ${date(c.startDate)} to ${date(c.endDate)}`, note: `${c.visitsUsed} of ${c.plan.visits} visits used`, status: c.status })} /></Mine>;
}
