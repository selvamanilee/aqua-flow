'use client';
import { Button, Empty, invalidate, label, Overlay, PageHead, SchemaForm, shortDate, useDesk, useSession } from '@aquaflow/ui';
import * as v from '@aquaflow/validation';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Records } from '../../list';
import { Mine } from '../../shell';
function Support() {
  const q = useSearchParams(); const order = q.get('order') ?? undefined; const booking = q.get('booking') ?? undefined; const { client } = useSession(); const { toast } = useDesk(); const router = useRouter(); const [open, setOpen] = useState(!!order || !!booking);
  return <><PageHead title="Help" intro="Write to our team. We answer here and send you a message." actions={<Button tone="primary" onClick={() => setOpen(true)}>Ask for help</Button>} />
    <Records path="/support/tickets" noun="requests" empty={<Empty title="No requests" action={<Button tone="primary" onClick={() => setOpen(true)}>Ask for help</Button>}>If something is wrong with an order you received, open the order and tell us there. Then we can get your money back faster.</Empty>} row={(t) => ({ key: t.id, href: `/support/${t.id}`, title: t.subject, text: `${label(t.category)}, ${shortDate(t.updatedAt)}`, note: t.ticketNo, status: t.status })} />
    <h2 className="mt-9 mb-3 text-[1.375rem]">Problems with orders</h2><Records path="/support/disputes" noun="cases" empty={<Empty title="No open problems">To report one, open the <Link className="link" href="/orders">order</Link> after it was delivered.</Empty>} row={(d) => ({ key: d.id, href: `/disputes/${d.id}`, title: `${label(d.reason)}, ${d.vendorOrder.vendor.displayName}`, text: d.description, note: `${d.disputeNo}, ${shortDate(d.createdAt)}`, status: d.status })} />
    <Overlay open={open} onClose={() => setOpen(false)} title="Ask for help"><SchemaForm columns={1} schema={v.supportTicket} defaults={{ orderId: order, bookingId: booking, category: order ? 'ORDER' : booking ? 'SERVICE' : undefined }} submit="Send to our team" onCancel={() => setOpen(false)} fields={[{ name: 'category', label: 'What is it about?' }, { name: 'subject', label: 'In a few words' }, { name: 'message', label: 'What happened?', type: 'textarea' }]} onSubmit={async (x) => { const t = await client.post<any>('/support/tickets', x); invalidate('/support'); toast('Sent to our team'); router.push(`/support/${t.id}`); }} /></Overlay></>;
}
export default function Page() { return <Mine><Suspense><Support /></Suspense></Mine>; }
