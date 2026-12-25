'use client';
import { Empty, LinkButton, PageHead, shortDate, slot } from '@aquaflow/ui';
import { Records } from '../../../list';
import { Mine } from '../../../shell';
export default function Page() {
  return <Mine><PageHead title="Purifier visits" actions={<LinkButton href="/services" tone="primary" icon="pi-plus">Book a visit</LinkButton>} /><Records path="/service-bookings" noun="visits" empty={<Empty title="No visits yet" action={<LinkButton href="/services" tone="primary">See purifier care</LinkButton>}>Book an installation, a repair or a filter change.</Empty>}
    row={(b) => ({ key: b.id, href: `/services/${b.id}`, title: b.serviceProduct.name, text: `${shortDate(b.scheduledDate)}, ${slot(b.slot)}`, note: `${b.vendor.displayName}${b.serviceTicket?.serviceAssignments[0] ? `, with ${b.serviceTicket.serviceAssignments[0].technician.fullName}` : ''}`, status: b.status })} /></Mine>;
}
