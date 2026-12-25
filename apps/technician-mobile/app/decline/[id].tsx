import { useSession } from '@aquaflow/auth';
import { Button, Field, Notice, Options, reasonOf, Screen, useData, useWork } from '@aquaflow/mobile';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import type { Ticket } from '../../lib/job';

const REASONS = ['I am not working at that time', 'I do not have the skill for this work', 'The place is too far away', 'Something else'];
export default function Decline() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const { client } = useSession(); const { say, online, refresh } = useWork(); const { data } = useData<Ticket>(`/service-tickets/${id}`); const [reason, setReason] = useState<string | null>(null); const [note, setNote] = useState(''); const [error, setError] = useState<string | null>(null); const other = reason === 'Something else';
  const send = async () => {
    const wrong = !reason ? 'Choose a reason' : other && note.trim().length < 3 ? 'Say why' : null; setError(wrong); if (wrong) return;
    try { await client.post(`/service-assignments/${data?.serviceAssignments[0]?.id}/decline`, { reason: other ? note.trim() : [reason, note.trim()].filter(Boolean).join('. ') }); refresh(); say('good', 'Job declined', 'Your company finds someone else.'); router.dismissTo('/'); } catch (e) { setError(reasonOf(e)); }
  };
  return (
    <Screen back title="Decline this job" text={data?.booking.serviceProduct.name} footer={<Button big title="Decline job" disabled={!online || !data} onPress={send} />}>
      {!online && <Notice tone="warn" title="You need a connection for this" text="Someone else has to take the job, so your company must know at once." />}{error && <Notice tone="bad" title={error} />}
      <Options label="Why?" value={reason} onChange={setReason} options={REASONS.map((v) => ({ value: v, label: v }))} /><Field label={other ? 'Tell us more' : 'Note'} optional={!other} value={note} onChange={setNote} multiline maxLength={200} />
    </Screen>
  );
}
