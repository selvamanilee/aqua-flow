'use client';
import { Empty, label, LinkButton, PageHead, shortDate, slot } from '@aquaflow/ui';
import { Records } from '../../list';
import { Mine } from '../../shell';
import { often } from './often';
export default function Page() {
  const add = <LinkButton href="/subscriptions/new" tone="primary" icon="pi-plus">New subscription</LinkButton>;
  return <Mine><PageHead title="Subscriptions" actions={add} /><Records path="/subscriptions" noun="subscriptions" empty={<Empty title="No subscription yet" action={add}>Choose the days and the number of jars once. We order for you.</Empty>}
    row={(s) => ({ key: s.id, href: `/subscriptions/${s.id}`, title: s.subscriptionItems.map((i: any) => `${i.quantity} × ${i.name}`).join(', '), text: `${often(s)}, ${slot(s.slot)}, from ${s.vendor.displayName}`, note: s.status === 'ACTIVE' && s.nextDeliveryDate ? `Next delivery ${shortDate(s.nextDeliveryDate)}` : s.pausedUntil ? `Paused until ${shortDate(s.pausedUntil)}` : s.subscriptionNo, status: s.status, statusText: label(s.status) })} /></Mine>;
}
