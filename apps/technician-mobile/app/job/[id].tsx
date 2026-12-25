import { useSession } from '@aquaflow/auth';
import { addressText, Button, call, Facts, Loading, navigate, Notice, Panel, PhotoField, Picture, reasonOf, Refused, Row, Rows, Screen, Step, T, Tag, useColors, useData, useWork, whereAmI } from '@aquaflow/mobile';
import { date, inr, label, rupees, shortDate, slot } from '@aquaflow/shared';
import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { partName, statusText, Ticket, withSteps } from '../../lib/job';

export default function JobPage() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const c = useColors(); const { client } = useSession(); const { run, stepsSince, say, online, refresh } = useWork(); const { data, at, error, busy, reload } = useData<Ticket>(`/service-tickets/${id}`); const [wrong, setWrong] = useState<string | null>(null);
  if (!data) return <Screen back title="Job">{error ? <Notice tone="bad" title="This job could not be loaded" text={error.message}><Button kind="secondary" title="Try again" onPress={reload} style={{ marginTop: 8 }} /></Notice> : <Loading />}</Screen>;
  const j = withSteps(data, stepsSince(at)); const b = j.booking; const phone = b.address.phone ?? b.customer.phone; const quote = j.serviceQuotations?.find((q) => ['SENT', 'APPROVED', 'REJECTED'].includes(q.status)); const findings = j.serviceDiagnosises?.[0];
  const send = async (step: Step) => { setWrong(null); try { if ((await run(step)) === 'waiting') say('info', 'Saved on this phone', 'It is sent as soon as there is a connection.'); } catch (e) { setWrong(reasonOf(e)); void reload(); } };
  const accept = () => send({ label: `Accept ${j.ticketNo}`, path: `/service-assignments/${j.assignment?.id}/accept` });
  const arrive = async () => { const place = await whereAmI(); await send({ label: `Arrived for ${j.ticketNo}`, path: '/service-visits', body: { id: randomUUID(), assignmentId: j.assignment?.id, ...place } }); };
  const start = () => send({ label: `Start work on ${j.ticketNo}`, path: '/work-orders', body: { id: randomUUID(), ticketId: id } });
  const addPhoto = (kind: 'BEFORE' | 'AFTER') => (p: Picture | null) => { if (p) void send({ label: `${kind === 'BEFORE' ? 'Before' : 'After'} photo for ${j.ticketNo}`, path: `/service-tickets/${id}/photos`, body: { kind }, attachment: { ...p, purpose: 'SERVICE_PHOTO', field: 'fileId' } }); };
  const close = async (paid: boolean) => { setWrong(null); try { await client.post(`/service-tickets/${id}/close`, { paymentCollected: paid }); refresh(); say('good', 'Visit ended'); } catch (e) { setWrong(reasonOf(e)); } };
  const shots = (kind: string) => (j.servicePhotos ?? []).filter((p) => p.kind === kind).length + j.photos.filter((p) => p.kind === kind).length; const working = j.status === 'WORK_IN_PROGRESS'; const before = shots('BEFORE'); const after = shots('AFTER');
  const quoted = (quote?.status === 'APPROVED' ? quote.serviceQuotationItems : []).filter((i) => i.variantId); const used = [...(j.work?.servicePartUsages ?? []).map((u) => ({ variantId: u.variantId, quantity: u.quantity, name: partName(u.variant) })), ...j.parts.map((p) => ({ ...p, name: quoted.find((q) => q.variantId === p.variantId)?.description ?? 'Part from your list' }))];
  const missing = quoted.map((q) => ({ ...q, left: q.quantity - used.filter((u) => u.variantId === q.variantId).reduce((n, u) => n + u.quantity, 0) })).filter((q) => q.left > 0); const booked = j.covered ? 'Covered, nothing to pay' : `${inr(b.serviceProduct.basePrice)} plus GST`; const visitCharge = Number(b.serviceProduct.visitCharge) > 0 && !j.covered;
  const page = (path: string) => () => router.push(`/${path}/${id}` as never);
  const footer = j.status === 'ASSIGNED' ? (j.accepted ? <Button big icon="location" title="I have arrived" onPress={arrive} /> : <><Button big title="Accept this job" onPress={accept} /><Button kind="quiet" title="I cannot take it" onPress={page('decline')} /></>)
    : j.status === 'ON_SITE' ? <Button big icon="clipboard" title="Record what I found" onPress={page('findings')} />
      : j.status === 'DIAGNOSED' ? (j.covered || b.serviceProduct.serviceType === 'INSTALLATION' ? <><Button big icon="construct" title="Start the work" onPress={start} /><Button kind="quiet" title="Send another price first" onPress={page('quote')} /></> : <><Button big icon="pricetag" title="Send a price" onPress={page('quote')} /><Button kind="quiet" title={`Start at the booked price, ${booked}`} onPress={start} /></>)
        : j.status === 'QUOTED' ? <Button kind="secondary" title="Change the price" onPress={page('quote')} />
          : j.status === 'QUOTE_APPROVED' ? <Button big icon="construct" title="Start the work" onPress={start} />
            : j.status === 'QUOTE_REJECTED' ? <><Button big icon="pricetag" title="Send a new price" onPress={page('quote')} />{visitCharge ? <><Button kind="secondary" title="End visit, visit charge paid in cash" disabled={!online} onPress={() => close(true)} /><Button kind="quiet" title="End visit, customer pays online" disabled={!online} onPress={() => close(false)} /></> : <Button kind="secondary" title="End the visit" disabled={!online} onPress={() => close(false)} />}</>
              : working ? <Button big icon="checkmark" title="Finish the job" disabled={!after} onPress={page('finish')} /> : undefined;
  return (
    <Screen back title={b.serviceProduct.name} text={j.ticketNo} busy={busy} onRefresh={() => void reload()} footer={footer}>
      {wrong && <Notice tone="bad" title={wrong} />}<Refused problem={j.problem} />
      {j.status === 'COMPLETED' && (j.waiting ? <Notice tone="warn" title="Not confirmed yet" text="The finished job is saved on this phone. It counts once the server has checked the customer's code." /> : <Notice tone="good" title="Finished" text="The customer now confirms the work. Your share is added to your earnings." />)}
      {j.status === 'CLOSED' && <Notice tone="good" title="Closed" />}
      {j.status === 'QUOTED' && <Notice tone="warn" title="Waiting for the customer" text="The price is in the customer's app. This page changes on its own when they answer." />}
      {j.status === 'QUOTE_REJECTED' && <Notice tone="bad" title="The customer said no to the price" text={quote?.decisionNote} />}
      {working && !after && <Notice tone="info" title="Before you can finish" text="Take a photo of the finished work." />}

      {working && <Panel title="Photos">
        {before > 0 ? <T>{`${before} before the work`}</T> : <PhotoField label="Before the work" value={null} onChange={addPhoto('BEFORE')} />}
        {after > 0 && <T>{`${after} of the finished work`}</T>}<PhotoField label={after ? 'Another photo of the finished work' : 'The finished work'} value={null} onChange={addPhoto('AFTER')} />
      </Panel>}
      {working && <Panel title="Parts used">
        {used.length > 0 && <Facts rows={used.map((u, i) => [u.name, <T key={i} v="strong">{`${u.quantity} ×`}</T>] as const)} />}
        {missing.map((q) => <Button key={q.id} kind="secondary" icon="add" title={`Fit ${q.left} × ${q.description}`} onPress={() => send({ label: `${q.left} × ${q.description}`, path: `/work-orders/${j.workId}/parts`, body: { variantId: q.variantId, quantity: q.left } })} />)}
        {!quote && <Button kind="secondary" icon="search" title="Add a part" onPress={page('parts')} />}{!used.length && !missing.length && !!quote && <T color={c.ink2}>No parts were agreed for this job.</T>}
      </Panel>}
      {quote && <Panel title="Price" action={<Tag status={quote.status} text={{ SENT: 'Sent', APPROVED: 'Accepted', REJECTED: 'Declined' }[quote.status]} tone={quote.status === 'APPROVED' ? 'good' : quote.status === 'SENT' ? 'warn' : 'bad'} />}>
        <Facts rows={[...quote.serviceQuotationItems.map((i) => [`${i.quantity} × ${i.description}`, rupees(i.lineTotal)] as const), ['Total with GST', rupees(quote.total)], quote.status === 'SENT' && ['Valid until', date(quote.validUntil)]]} />
      </Panel>}

      <Panel>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}><T color={c.ink2} style={{ flexShrink: 1 }}>{`${shortDate(j.date)}, ${slot(j.slot)}`}</T><Tag status={j.status} text={statusText(j)} tone={j.waiting ? 'warn' : undefined} /></View>
        <T v="title" selectable>{b.address.line1}</T><T selectable>{addressText({ ...b.address, line1: b.address.line2 ?? '', line2: null }).replace(/^, /, '')}</T><T color={c.ink2}>{b.customer.name}</T>
        <View style={{ flexDirection: 'row', gap: 10 }}><Button kind="secondary" icon="navigate" title="Way there" onPress={() => navigate(b.address)} style={{ flex: 1 }} />{phone && <Button kind="secondary" icon="call" title="Call" onPress={() => call(phone)} style={{ flex: 1 }} />}</View>
        {b.notes && <Notice tone="info" title="Note from the customer" text={b.notes} />}
      </Panel>
      <Panel title="What was booked"><Facts rows={[['Kind of work', label(b.serviceProduct.serviceType)], ['Unit', [b.assetDetails?.brand, b.assetDetails?.model].filter(Boolean).join(' ')], b.assetDetails?.ageYears !== undefined && ['Age', `${b.assetDetails.ageYears} years`], ['Time planned', `${b.serviceProduct.durationMins} minutes`], ['Booked price', booked], visitCharge && ['Visit only', `${inr(b.serviceProduct.visitCharge)} plus GST`]]} /></Panel>
      {findings && <Panel title="What you found"><T>{findings.findings}</T><T color={c.ink2}>{findings.recommendation}</T><Facts rows={[['TDS before the filter', findings.inputTds], ['TDS after the filter', findings.outputTds], ['pH', findings.ph], ['Pressure, psi', findings.pressurePsi]]} /></Panel>}
      {!online && !working && j.status === 'DIAGNOSED' && !j.covered && <Rows>{[<Row key="o" icon="cloud-offline" title="Sending a price needs a connection" text="The customer has to see and accept it." />]}</Rows>}
    </Screen>
  );
}
