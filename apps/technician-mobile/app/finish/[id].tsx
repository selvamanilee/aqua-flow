import { Button, Check, Code, Field, Loading, Notice, reasonOf, Screen, useData, useWork } from '@aquaflow/mobile';
import { fromMinor, rupees, toMinor } from '@aquaflow/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Ticket, withSteps } from '../../lib/job';

export default function Finish() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const { run, stepsSince, say, online } = useWork(); const { data, at } = useData<Ticket>(`/service-tickets/${id}`);
  const [code, setCode] = useState(''); const [name, setName] = useState(''); const [notes, setNotes] = useState(''); const [paid, setPaid] = useState(false); const [error, setError] = useState<string | null>(null); const filled = useRef(false);
  useEffect(() => { if (data && !filled.current) { filled.current = true; setName(data.booking.address.contactName ?? data.booking.customer.name); } }, [data]);
  if (!data) return <Screen back title="Finish the job"><Loading /></Screen>;
  const j = withSteps(data, stepsSince(at)); const due = j.work ? Math.max(0, toMinor(j.work.total) - toMinor(j.booking.amountPaid)) : null; const pays = j.covered ? false : due === null || due > 0;
  const finish = async () => {
    const wrong = code.length !== 6 ? 'Enter the 6-digit code from the customer' : !name.trim() ? 'Enter who approved the work' : !notes.trim() ? 'Describe what you did' : null; setError(wrong); if (wrong) return;
    try { const r = await run({ label: `Finish ${j.ticketNo}`, path: `/work-orders/${j.workId}/complete`, body: { otp: code, signedByName: name.trim(), completionNotes: notes.trim(), paymentCollected: pays && paid } }); if (r === 'done') say('good', 'Job finished', j.ticketNo); else say('info', 'Saved on this phone', 'The job counts once the server has checked the code.'); router.dismissTo('/'); } catch (e) { setError(reasonOf(e)); }
  };
  return (
    <Screen back title="Finish the job" text={j.booking.customer.name} footer={<Button big title={online ? 'Finish the job' : 'Save the finished job'} onPress={finish} />}>
      {error && <Notice tone="bad" title={error} />}
      <Code label="Code from the customer" help="The customer finds it in their booking. Show them the work first, then ask for it." value={code} onChange={setCode} />
      <Field label="What did you do?" help="The customer sees this in their service history." value={notes} onChange={setNotes} multiline maxLength={2000} /><Field label="Approved by" value={name} onChange={setName} autoCapitalize="words" />
      {pays && <Check label={due ? `The customer paid me ${rupees(fromMinor(due))} in cash` : 'The customer paid me in cash'} hint="Leave this empty when they pay online. They get a request in their app." value={paid} onChange={setPaid} />}
    </Screen>
  );
}
