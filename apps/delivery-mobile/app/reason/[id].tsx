import { Button, Field, Notice, Options, PhotoField, Picture, reasonOf, Screen, useData, useWork } from '@aquaflow/mobile';
import { useSession } from '@aquaflow/auth';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import type { Delivery } from '../../lib/delivery';

const FAIL = ['Nobody was at home', 'The customer did not answer the phone', 'The address could not be found', 'The customer refused the goods', 'My vehicle broke down', 'Something else'];
const DECLINE = ['I am not working at that time', 'My vehicle is not available', 'The stop is too far from my route', 'Something else'];
/** Both ways to say no to a stop: before it starts, and at the door. */
export default function Reason() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind: 'fail' | 'decline' }>(); const router = useRouter(); const { client } = useSession(); const { run, say, online, refresh } = useWork(); const { data } = useData<Delivery>(`/deliveries/${id}`); const failing = kind === 'fail';
  const [reason, setReason] = useState<string | null>(null); const [note, setNote] = useState(''); const [photo, setPhoto] = useState<Picture | null>(null); const [error, setError] = useState<string | null>(null); const other = reason === 'Something else';
  const send = async () => {
    const wrong = !reason ? 'Choose a reason' : other && note.trim().length < 3 ? 'Say what happened' : null; setError(wrong); if (wrong) return; const text = other ? note.trim() : [reason, note.trim()].filter(Boolean).join('. ');
    try {
      if (failing) { const r = await run({ label: `Not delivered: ${data?.vendorOrder.vendorOrderNo ?? 'stop'}`, path: `/deliveries/${id}/fail`, body: { reason: text }, attachment: photo ? { ...photo, purpose: 'DELIVERY_PROOF', field: 'photoFileId' } : undefined }); say(r === 'done' ? 'good' : 'info', r === 'done' ? 'Your company was told' : 'Saved on this phone', 'Bring the goods back to the warehouse.'); }
      else { await client.post(`/deliveries/${id}/decline`, { reason: text }); refresh(); say('good', 'Stop declined', 'Your company finds someone else.'); }
      router.dismissTo('/');
    } catch (e) { setError(reasonOf(e)); }
  };
  return (
    <Screen back title={failing ? 'Could not deliver' : 'Decline this stop'} text={data?.vendorOrder.order.customer.name} footer={<Button big kind={failing ? 'danger' : 'primary'} title={failing ? 'Record as not delivered' : 'Decline stop'} disabled={!failing && !online} onPress={send} />}>
      {!failing && !online && <Notice tone="warn" title="You need a connection for this" text="Someone else has to take the stop, so your company must know at once." />}{error && <Notice tone="bad" title={error} />}
      <Options label="What happened?" value={reason} onChange={setReason} options={(failing ? FAIL : DECLINE).map((v) => ({ value: v, label: v }))} />
      <Field label={other ? 'Tell us more' : 'Note'} optional={!other} value={note} onChange={setNote} multiline maxLength={200} />
      {failing && <PhotoField label="Photo" optional help="For example of the closed door." value={photo} onChange={setPhoto} />}
    </Screen>
  );
}
