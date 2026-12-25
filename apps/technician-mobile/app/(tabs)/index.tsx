import { Bead, Button, Empty, Loading, Notice, Row, Rows, Screen, Strand, T, Tag, useColors, useData, usePrime, useWork } from '@aquaflow/mobile';
import { ago, shortDate, slot, todayIn } from '@aquaflow/shared';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, View } from 'react-native';
import { inOrder, Job, OPEN_QUERY, OVER, statusText, Ticket, withSteps } from '../../lib/job';

export default function Jobs() {
  const router = useRouter(); const c = useColors(); const { stepsSince, online } = useWork(); const today = todayIn();
  const open = useData<{ data: Ticket[] }>('/service-tickets', OPEN_QUERY); const past = useData<{ data: Ticket[] }>('/service-tickets', { pageSize: 30, filter_status: OVER.join(',') });
  usePrime('/service-tickets', open.data?.data);
  const all = useMemo(() => (open.data?.data ?? []).map((t) => withSteps(t, stepsSince(open.at))), [open.data, open.at, stepsSince]);
  const todo = all.filter((j) => !OVER.includes(j.status)).sort(inOrder); const finished = [...all.filter((j) => OVER.includes(j.status)), ...(past.data?.data ?? []).filter((t) => !all.some((j) => j.id === t.id)).map((t) => withSteps(t, []))];
  const isNow = (j: Job) => j.date <= today || j.status !== 'ASSIGNED'; const now = todo.filter(isNow); const later = todo.filter((j) => !isNow(j)); const doneToday = finished.filter((j) => j.date === today).length;
  const beads: Bead[] = [...Array.from({ length: doneToday }, (): Bead => 'done'), ...now.map((_, i): Bead => (i ? 'next' : 'now'))]; const go = (j: Job) => () => router.push(`/job/${j.id}`);
  return (
    <Screen title={now.length ? `${now.length} ${now.length === 1 ? 'job' : 'jobs'} today` : 'Your jobs'} text={!online && open.at ? `As of ${ago(new Date(open.at).toISOString())}` : shortDate(today)} tabs busy={open.busy} onRefresh={() => { void open.reload(); void past.reload(); }} hero={beads.length ? <Strand beads={beads} label={`${doneToday} of ${beads.length} jobs of today are done`} /> : undefined}>
      {!open.data ? (open.error ? <Notice tone="bad" title="Your jobs could not be loaded" text={open.error.message}><Button kind="secondary" title="Try again" onPress={open.reload} style={{ marginTop: 8 }} /></Notice> : <Loading />) : (
        <>
          {!todo.length && <Empty icon="construct-outline" title="No open jobs" text="New jobs appear here as soon as your company assigns them to you." />}
          {now.map((j, i) => <Card key={j.id} job={j} first={!i} open={go(j)} />)}
          {later.length > 0 && <View style={{ gap: 12 }}><T v="head" accessibilityRole="header" style={{ marginTop: now.length ? 8 : 0 }}>Coming up</T>{later.map((j) => <Card key={j.id} job={j} open={go(j)} />)}</View>}
          {finished.length > 0 && <View style={{ gap: 8 }}><T v="head" accessibilityRole="header" style={{ marginTop: 8 }}>Finished</T><Rows>{finished.map((j) => <Row key={j.id} title={j.booking.serviceProduct.name} text={`${j.booking.customer.name}, ${shortDate(j.date)}`} right={<Tag status={j.status} text={statusText(j)} tone={j.waiting ? 'warn' : undefined} />} onPress={go(j)} />)}</Rows></View>}
          {!online && <T v="small" color={c.ink2}>You see the jobs as they were when this phone last had a connection.</T>}
        </>
      )}
    </Screen>
  );
}
function Card({ job, first, open }: { job: Job; first?: boolean; open: () => void }) {
  const c = useColors(); const b = job.booking;
  return (
    <Pressable accessibilityRole="button" onPress={open} style={({ pressed }) => ({ backgroundColor: c.panel, borderWidth: 1, borderColor: first ? c.water : c.line, borderLeftWidth: first ? 6 : 1, borderRadius: 10, padding: 16, gap: 6, opacity: pressed ? 0.75 : 1 })}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}><T v="small" color={c.ink2} style={{ flexShrink: 1 }}>{`${job.date === todayIn() ? 'Today' : shortDate(job.date)}, ${slot(job.slot)}`}</T><Tag status={job.status} text={statusText(job)} tone={job.waiting ? 'warn' : undefined} /></View>
      <T v={first ? 'title' : 'head'}>{b.serviceProduct.name}</T><T>{`${b.address.line1}, ${b.address.city} ${b.address.postalCode}`}</T><T color={c.ink2}>{b.customer.name}</T>
      {(job.covered || ['HIGH', 'URGENT'].includes(job.priority)) && <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>{job.covered && <Tag tone="good" text={b.warrantyId ? 'Under warranty' : 'Yearly plan'} />}{['HIGH', 'URGENT'].includes(job.priority) && <Tag status={job.priority} text={job.priority === 'URGENT' ? 'Urgent' : 'High priority'} />}</View>}
      {job.problem && <T v="smallStrong" color={c.bad}>{job.problem.lastError ?? 'A step was not accepted'}</T>}
    </Pressable>
  );
}
