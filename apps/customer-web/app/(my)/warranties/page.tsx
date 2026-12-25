'use client';
import { date, Empty, LinkButton, PageHead } from '@aquaflow/ui';
import { Records } from '../../list';
import { Mine } from '../../shell';
export default function Page() {
  return <Mine><PageHead title="Warranties" intro="They start by themselves when a job is done." /><Records path="/warranties" noun="warranties" empty={<Empty title="No warranties yet" action={<LinkButton href="/services">See purifier care</LinkButton>}>After a service visit you see here what is covered and until when.</Empty>}
    row={(w) => ({ key: w.id, title: w.description, text: `${w.tenant.name}, until ${date(w.endDate)}`, note: `${w.warrantyNo}${w.serialNo ? `, serial number ${w.serialNo}` : ''}${w.voidReason ? `. ${w.voidReason}` : ''}`, status: w.status, action: w.status === 'ACTIVE' && w.claimService ? <LinkButton size="sm" href={`/services/book?service=${w.claimService}&warranty=${w.id}`}>Use warranty</LinkButton> : undefined })} /></Mine>;
}
