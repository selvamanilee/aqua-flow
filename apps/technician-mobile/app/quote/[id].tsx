import { useSession } from '@aquaflow/auth';
import { Button, Facts, Field, Loading, Notice, Panel, reasonOf, Screen, Stepper, T, useData, useWork } from '@aquaflow/mobile';
import { rupees } from '@aquaflow/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { DraftLine, Ticket, totalOf } from '../../lib/job';
import { PartPicker } from '../../lib/part-picker';

export default function Quote() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const { client } = useSession(); const { say, online, refresh } = useWork(); const { data } = useData<Ticket>(`/service-tickets/${id}`);
  const [lines, setLines] = useState<DraftLine[]>([]); const [picking, setPicking] = useState(false); const [error, setError] = useState<string | null>(null); const filled = useRef(false);
  useEffect(() => { if (!data || filled.current) return; filled.current = true; const p = data.booking.serviceProduct; const old = data.serviceQuotations?.[0]; setLines(old ? old.serviceQuotationItems.map((i) => ({ kind: i.kind, variantId: i.variantId ?? undefined, description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, gstRate: i.gstRate })) : [{ kind: 'LABOUR', description: p.name, quantity: 1, unitPrice: p.basePrice, gstRate: p.gstRate }]); }, [data]);
  if (!data) return <Screen back title="Send a price"><Loading /></Screen>;
  if (picking) return <Screen back title="Add a part" footer={<Button kind="secondary" title="Back to the price" onPress={() => setPicking(false)} />}><PartPicker ticketId={id} onPick={(p) => { setLines((l) => [...l, { kind: 'PART', variantId: p.id, description: p.productName, quantity: 1, unitPrice: p.unitPrice ?? '', gstRate: p.gstRate }]); setPicking(false); }} /></Screen>;
  const change = (i: number, part: Partial<DraftLine>) => setLines((l) => l.map((x, n) => (n === i ? { ...x, ...part } : x))); const sum = totalOf(lines);
  const send = async () => {
    const wrong = !lines.length ? 'Add at least one line' : lines.some((l) => !l.description.trim()) ? 'Every line needs a description' : lines.some((l) => !/^\d+(\.\d{1,2})?$/.test(l.unitPrice)) ? 'Enter every price in rupees, for example 350 or 350.50' : null; setError(wrong); if (wrong) return;
    try { await client.post('/service-quotations', { ticketId: id, items: lines.map((l) => ({ ...l, description: l.description.trim() })) }); refresh(); say('good', 'Price sent', 'The customer sees it now and can accept it.'); router.back(); } catch (e) { setError(reasonOf(e)); }
  };
  return (
    <Screen back title="Send a price" text={data.booking.customer.name} footer={<Button big title={`Send ${rupees(sum.total)} to the customer`} disabled={!online} onPress={send} />}>
      {!online && <Notice tone="warn" title="You need a connection for this" text="The customer has to see and accept the price before you start." />}{error && <Notice tone="bad" title={error} />}
      {lines.map((l, i) => (
        <Panel key={i}>
          {l.kind === 'PART' ? <T v="head">{l.description}</T> : <Field label={l.kind === 'LABOUR' ? 'Work' : 'Description'} value={l.description} onChange={(description) => change(i, { description })} maxLength={200} />}
          <Field label="Price each, before GST" value={l.unitPrice} onChange={(v) => change(i, { unitPrice: v.replace(',', '.').replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" inputMode="decimal" />
          {l.kind !== 'LABOUR' && <Stepper label="How many?" value={l.quantity} onChange={(quantity) => change(i, { quantity })} min={1} />}
          {lines.length > 1 && <Button kind="quiet" title="Remove this line" onPress={() => setLines((x) => x.filter((_, n) => n !== i))} />}
        </Panel>
      ))}
      <Button kind="secondary" icon="search" title="Add a part" onPress={() => setPicking(true)} /><Button kind="secondary" icon="add" title="Add something else" onPress={() => setLines((l) => [...l, { kind: 'OTHER', description: '', quantity: 1, unitPrice: '', gstRate: '18' }])} />
      <Panel title="The customer pays"><Facts rows={[['Before GST', rupees(sum.subtotal)], ['GST', rupees(sum.tax)], ['Total', rupees(sum.total)]]} /></Panel>
    </Screen>
  );
}
