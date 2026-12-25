import { Button, Check, Code, Field, Loading, Notice, PhotoField, Picture, reasonOf, Screen, Stepper, useData, useWork } from '@aquaflow/mobile';
import { inr } from '@aquaflow/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Delivery, jarsOf } from '../../lib/delivery';

export default function Handover() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const { run, say, online } = useWork(); const { data } = useData<Delivery>(`/deliveries/${id}`);
  const [code, setCode] = useState(''); const [name, setName] = useState(''); const [cash, setCash] = useState(false); const [jars, setJars] = useState(0); const [photo, setPhoto] = useState<Picture | null>(null); const [error, setError] = useState<string | null>(null);
  const filled = useRef(false); useEffect(() => { if (data && !filled.current) { filled.current = true; setName(data.vendorOrder.order.shippingAddress.contactName ?? data.vendorOrder.order.customer.name); setJars(jarsOf(data)); } }, [data]);
  if (!data) return <Screen back title="Hand over"><Loading /></Screen>;
  const due = Number(data.codAmount) > 0; const full = jarsOf(data);
  const finish = async () => {
    const wrong = code.length !== 6 ? 'Enter the 6-digit code from the customer' : !name.trim() ? 'Enter who received the goods' : due && !cash ? `Collect ${inr(data.codAmount)} first` : null; setError(wrong); if (wrong) return;
    try {
      const r = await run({ label: `Hand over ${data.vendorOrder.vendorOrderNo}`, path: `/deliveries/${id}/complete`, body: { otp: code, receivedBy: name.trim(), codCollected: due ? data.codAmount : '0', jarsCollected: full ? jars : 0 }, attachment: photo ? { ...photo, purpose: 'DELIVERY_PROOF', field: 'photoFileId' } : undefined });
      if (r === 'done') say('good', 'Delivered', data.vendorOrder.vendorOrderNo); else say('info', 'Saved on this phone', 'The delivery counts once the server has checked the code.');
      router.dismissTo('/');
    } catch (e) { setError(reasonOf(e)); }
  };
  return (
    <Screen back title="Hand over" text={data.vendorOrder.order.customer.name} footer={<Button big title={online ? 'Finish delivery' : 'Save delivery'} onPress={finish} />}>
      {error && <Notice tone="bad" title={error} />}
      <Code label="Code from the customer" help="The customer finds it in their order. Ask for it after you handed over the goods." value={code} onChange={setCode} />
      {due && <Check label={`I received ${inr(data.codAmount)} in cash`} value={cash} onChange={setCash} />}
      {full > 0 && <Stepper label="Empty jars taken back" help={`You hand over ${full} full ${full === 1 ? 'jar' : 'jars'}. Count what you really take back.`} value={jars} onChange={setJars} />}
      <Field label="Received by" value={name} onChange={setName} autoCapitalize="words" />
      <PhotoField label="Photo of the goods" optional help="Helps when a customer says that something is missing." value={photo} onChange={setPhoto} />
    </Screen>
  );
}
