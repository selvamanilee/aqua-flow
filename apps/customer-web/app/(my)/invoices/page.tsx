'use client';
import { date, Empty, inr, PageHead } from '@aquaflow/ui';
import { Records } from '../../list';
import { Mine } from '../../shell';
const FOR: Record<string, string> = { ORDER: 'Order', SERVICE: 'Purifier visit', AMC: 'Yearly care' };
export default function Page() { return <Mine><PageHead title="Invoices" /><Records path="/finance/invoices" noun="invoices" empty={<Empty title="No invoices yet">You get one after each delivery, visit and yearly plan.</Empty>} row={(i) => ({ key: i.id, href: `/invoices/${i.id}`, title: i.tenant.name, text: `${FOR[i.type] ?? 'Invoice'}, ${date(i.issueDate)}`, note: i.invoiceNo, status: i.status, amount: inr(i.total) })} /></Mine>; }
