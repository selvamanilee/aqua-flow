import { Bead, Empty, Loading, Notice, Button, Row, Rows, Screen, Strand, T, Tag, useColors, useData, usePrime, useWork } from '@aquaflow/mobile';
import { ago, inr, shortDate, slot, todayIn } from '@aquaflow/shared';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, View } from 'react-native';
import { Delivery, inOrder, itemsOf, OPEN_QUERY, OVER, statusText, Stop, withSteps } from '../../lib/delivery';

export default function Stops() {
  const router = useRouter(); const c = useColors(); const { stepsSince, online } = useWork(); const today = todayIn();
  const open = useData<{ data: Delivery[] }>('/deliveries/mine', OPEN_QUERY); const done = useData<{ data: Delivery[] }>('/deliveries/mine', { pageSize: 50, filter_status: 'DELIVERED,FAILED,RETURNED', from: today, to: today });
  usePrime('/deliveries', open.data?.data);
  const all = useMemo(() => (open.data?.data ?? []).map((d) => withSteps(d, stepsSince(open.at))), [open.data, open.at, stepsSince]);
  const todo = all.filter((s) => !OVER.includes(s.status)).sort(inOrder); const ids = new Set(todo.map((s) => s.id));
  const finished = [...all.filter((s) => OVER.includes(s.status)), ...(done.data?.data ?? []).filter((d) => !all.some((s) => s.id === d.id)).map((d) => withSteps(d, []))].filter((s) => !ids.has(s.id));
  const now = todo.filter((s) => s.scheduledDate.slice(0, 10) <= today); const later = todo.filter((s) => s.scheduledDate.slice(0, 10) > today);
  const beads: Bead[] = [...finished.map((): Bead => 'done'), ...now.map((_, i): Bead => (i === 0 ? 'now' : 'next'))];
  const refresh = () => { void open.reload(); void done.reload(); };
  return (
    <Screen title={now.length ? `${now.length} ${now.length === 1 ? 'stop' : 'stops'} to go` : 'Your stops'} text={!online && open.at ? `As of ${ago(new Date(open.at).toISOString())}` : shortDate(today)} tabs busy={open.busy} onRefresh={refresh} hero={beads.length ? <Strand beads={beads} label={`${finished.length} of ${beads.length} stops of today are done`} /> : undefined}>
      {!open.data ? (open.error ? <Notice tone="bad" title="Your stops could not be loaded" text={open.error.message}><Button kind="secondary" title="Try again" onPress={open.reload} style={{ marginTop: 8 }} /></Notice> : <Loading />) : (
        <>
          {!todo.length && <Empty icon="water-outline" title={finished.length ? 'All done for today' : 'No stops yet'} text="New stops appear here as soon as your company assigns them to you." />}
          {now.map((s, i) => <Card key={s.id} stop={s} first={i === 0} open={() => router.push(`/stop/${s.id}`)} />)}
          {later.length > 0 && <View style={{ gap: 12 }}><T v="head" accessibilityRole="header" style={{ marginTop: 8 }}>Coming up</T>{later.map((s) => <Card key={s.id} stop={s} open={() => router.push(`/stop/${s.id}`)} />)}</View>}
          {finished.length > 0 && <View style={{ gap: 8 }}><T v="head" accessibilityRole="header" style={{ marginTop: 8 }}>Done today</T><Rows>{finished.map((s) => <Row key={s.id} title={s.vendorOrder.order.customer.name} text={s.vendorOrder.order.shippingAddress.line1} right={<Tag status={s.waiting ? undefined : s.status} text={statusText(s)} tone={s.waiting ? 'warn' : undefined} />} onPress={() => router.push(`/stop/${s.id}`)} />)}</Rows></View>}
          <Row icon="file-tray-full" title="Earlier deliveries" onPress={() => router.push('/history')} />
        </>
      )}
      {open.data && !online && <T v="small" color={c.ink2}>You see the stops as they were when this phone last had a connection.</T>}
    </Screen>
  );
}
function Card({ stop, first, open }: { stop: Stop; first?: boolean; open: () => void }) {
  const c = useColors(); const a = stop.vendorOrder.order.shippingAddress; const today = stop.scheduledDate.slice(0, 10) === todayIn();
  return (
    <Pressable accessibilityRole="button" onPress={open} style={({ pressed }) => ({ backgroundColor: c.panel, borderWidth: 1, borderColor: first ? c.water : c.line, borderLeftWidth: first ? 6 : 1, borderRadius: 10, padding: 16, gap: 6, opacity: pressed ? 0.75 : 1 })}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}><T v="small" color={c.ink2}>{`${today ? '' : `${shortDate(stop.scheduledDate)}, `}${slot(stop.slot)}`}</T><Tag status={stop.waiting ? undefined : stop.status} text={statusText(stop)} tone={stop.waiting ? 'warn' : undefined} /></View>
      <T v={first ? 'title' : 'head'}>{a.line1}</T><T color={c.ink2}>{`${a.city} ${a.postalCode}`}</T>
      <T style={{ marginTop: 4 }}>{itemsOf(stop)}</T><T color={c.ink2}>{stop.vendorOrder.order.customer.name}</T>
      {Number(stop.codAmount) > 0 && <View style={{ marginTop: 4 }}><Tag tone="warn" text={`Collect ${inr(stop.codAmount)} in cash`} /></View>}
      {stop.problem && <T v="smallStrong" color={c.bad}>{stop.problem.lastError ?? 'A step was not accepted'}</T>}
    </Pressable>
  );
}
