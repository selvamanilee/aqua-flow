'use client';
import { Resource, ResourceDetail } from '@aquaflow/ui';
import { finance } from '@aquaflow/ui/screens';
import { useParams, useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { Mine } from '../../../shell';
export default function Page() {
  const { id } = useParams<{ id: string }>(); const router = useRouter();
  const mine = useMemo<Resource>(() => ({ ...finance.invoices, path: '/invoices', can: [], tabs: undefined, detail: { ...finance.invoices.detail!, sections: finance.invoices.detail!.sections.map((x) => (x.title === 'Lines' ? { ...x, columns: x.columns!.filter((c) => !['taxable', 'gstRate'].includes(c.key)) } : x)) }, actions: [{ key: 'pay', label: 'Pay now', tone: 'primary', when: (r) => ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'].includes(r.status) && r.type !== 'DISTRIBUTION', run: async (r, c) => { const p = await c.client.post<{ paymentId: string }>(`/payments/invoices/${r.id}`); router.push(`/pay/${p.paymentId}?to=/invoices/${r.id}`); }, touches: [] }, ...finance.invoices.actions!.filter((a) => a.key === 'print')] }), [router]);
  return <Mine><ResourceDetail resource={mine} id={id} /></Mine>;
}
