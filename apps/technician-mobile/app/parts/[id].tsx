import { Button, Loading, Notice, reasonOf, Screen, Stepper, T, useColors, useData, useWork } from '@aquaflow/mobile';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Part, Ticket, withSteps } from '../../lib/job';
import { PartPicker } from '../../lib/part-picker';

/** Takes a part from the company's stock for this job. */
export default function Parts() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const c = useColors(); const { run, stepsSince, say } = useWork(); const { data, at } = useData<Ticket>(`/service-tickets/${id}`); const [part, setPart] = useState<Part | null>(null); const [count, setCount] = useState(1); const [error, setError] = useState<string | null>(null);
  if (!data) return <Screen back title="Add a part"><Loading /></Screen>; const work = withSteps(data, stepsSince(at)).workId;
  const add = async () => { if (!part) return; setError(null); try { const r = await run({ label: `${count} × ${part.productName}`, path: `/work-orders/${work}/parts`, body: { variantId: part.id, quantity: count } }); if (r === 'waiting') say('info', 'Saved on this phone', 'It is sent as soon as there is a connection.'); router.back(); } catch (e) { setError(reasonOf(e)); } };
  return (
    <Screen back title="Add a part" footer={part ? <Button big title={`Use ${count} × ${part.productName}`} onPress={add} /> : undefined}>
      {error && <Notice tone="bad" title={error} />}
      {part ? <><T v="head">{part.productName}</T><T color={c.ink2}>{`${part.name}, ${part.available} in stock`}</T><Stepper label="How many?" value={count} onChange={setCount} min={1} max={Math.max(1, part.available)} /><Button kind="quiet" title="Choose another part" onPress={() => setPart(null)} /></> : <PartPicker ticketId={id} onPick={setPart} />}
    </Screen>
  );
}
