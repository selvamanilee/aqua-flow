import { addressText, askForLocation, Button, call, Facts, Loading, navigate, Notice, Panel, reasonOf, Refused, Screen, T, Tag, useColors, useData, useWork } from '@aquaflow/mobile';
import { dateTime, inr, shortDate, slot } from '@aquaflow/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Delivery, statusText, withSteps } from '../../lib/delivery';

export default function StopPage() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const c = useColors(); const { run, stepsSince, say } = useWork(); const { data, at, error, busy, reload } = useData<Delivery>(`/deliveries/${id}`); const [wrong, setWrong] = useState<string | null>(null);
  if (!data) return <Screen back title="Stop">{error ? <Notice tone="bad" title="This stop could not be loaded" text={error.message}><Button kind="secondary" title="Try again" onPress={reload} style={{ marginTop: 8 }} /></Notice> : <Loading />}</Screen>;
  const s = withSteps(data, stepsSince(at)); const o = s.vendorOrder.order; const a = o.shippingAddress; const cash = Number(s.codAmount) > 0; const pickup = s.deliveryStops.find((x) => x.kind === 'PICKUP')?.address; const phone = a.phone ?? o.customer.phone;
  const step = (path: string, text: string) => async () => { setWrong(null); try { if ((await run({ label: `${text} ${s.vendorOrder.vendorOrderNo}`, path: `/deliveries/${id}/${path}` })) === 'waiting') say('info', 'Saved on this phone', 'It is sent as soon as there is a connection.'); } catch (e) { setWrong(reasonOf(e)); void reload(); } };
  const start = async () => { await askForLocation(); await step('start', 'Start')(); };
  const footer = s.status === 'ASSIGNED' ? <><Button big title="Accept this stop" onPress={step('accept', 'Accept')} /><Button kind="quiet" title="I cannot take it" onPress={() => router.push({ pathname: '/reason/[id]', params: { id, kind: 'decline' } })} /></>
    : s.status === 'ACCEPTED' ? <Button big icon="navigate" title="Goods loaded, start" onPress={start} />
      : s.status === 'OUT_FOR_DELIVERY' ? <><Button big icon="checkmark" title="Hand over" onPress={() => router.push(`/handover/${id}`)} /><Button kind="quiet" title="Could not deliver" onPress={() => router.push({ pathname: '/reason/[id]', params: { id, kind: 'fail' } })} /></> : undefined;
  return (
    <Screen back title={o.customer.name} text={s.vendorOrder.vendorOrderNo} busy={busy} onRefresh={() => void reload()} footer={footer}>
      {wrong && <Notice tone="bad" title={wrong} />}<Refused problem={s.problem} />
      {s.waiting && s.status === 'DELIVERED' && <Notice tone="warn" title="Not confirmed yet" text="The handover is saved on this phone. It counts once the server has checked the customer's code." />}
      {s.status === 'DELIVERED' && !s.waiting && <Notice tone="good" title="Delivered" text={dateTime(s.completedAt)} />}
      {s.status === 'FAILED' && !s.waiting && <Notice tone="warn" title="Bring the goods back to the warehouse" text={s.failureReason} />}
      {s.status === 'ACCEPTED' && pickup && <Panel title="Pick up"><T>{pickup.name ?? s.vendorOrder.warehouse?.name}</T><T color={c.ink2}>{addressText(pickup)}</T><Button kind="secondary" icon="navigate" title="Way to the warehouse" onPress={() => navigate(pickup)} /></Panel>}
      <Panel>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}><T color={c.ink2}>{`${shortDate(s.scheduledDate)}, ${slot(s.slot)}`}</T><Tag status={s.waiting ? undefined : s.status} text={statusText(s)} tone={s.waiting ? 'warn' : undefined} /></View>
        <T v="title" selectable>{a.line1}</T><T selectable>{addressText({ ...a, line1: a.line2 ?? '', line2: null }).replace(/^, /, '')}</T>
        <View style={{ flexDirection: 'row', gap: 10 }}><Button kind="secondary" icon="navigate" title="Way there" onPress={() => navigate(a)} style={{ flex: 1 }} />{phone && <Button kind="secondary" icon="call" title="Call" onPress={() => call(phone)} style={{ flex: 1 }} />}</View>
        {o.notes && <Notice tone="info" title="Note from the customer" text={o.notes} />}
      </Panel>
      <Panel title="Hand over">
        <Facts rows={[...s.vendorOrder.orderItems.map((i) => [`${i.productName}`, `${i.quantity} × ${i.variantName}`] as const), ['Cash to collect', cash ? inr(s.codAmount) : 'None, already paid']]} />
      </Panel>
    </Screen>
  );
}
