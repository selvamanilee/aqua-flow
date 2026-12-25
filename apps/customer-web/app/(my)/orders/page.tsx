'use client';
import { Empty, inr, LinkButton, PageHead, shortDate, slot } from '@aquaflow/ui';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Records } from '../../list';
import { Mine } from '../../shell';

function Orders() {
  const status = useSearchParams().get('status') ?? undefined;
  return <><PageHead title="Orders" actions={<LinkButton href="/shop">Order something new</LinkButton>} /><Records path="/orders" query={{ filter_status: status }} noun="orders" empty={<Empty title="No orders yet" action={<LinkButton href="/shop" tone="primary">Go to the shop</LinkButton>}>Your orders and their deliveries appear here.</Empty>}
    row={(o) => ({ key: o.id, href: `/orders/${o.id}`, title: o.orderItems.map((i: any) => `${i.quantity} × ${i.productName}`).join(', '), text: `From ${o.vendorOrders.map((x: any) => x.vendor.displayName).join(' and ')}`, note: `${shortDate(o.createdAt)}, ${o.orderNo}${o.deliverySlot ? `, for ${slot(o.deliverySlot)}` : ''}`, status: o.status, amount: inr(o.grandTotal) })} /></>;
}
export default function Page() { return <Mine><Suspense><Orders /></Suspense></Mine>; }
