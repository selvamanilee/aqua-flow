import { Button, Field, Loading, Notice, reasonOf, Screen, useData, useWork } from '@aquaflow/mobile';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Ticket, withSteps } from '../../lib/job';

export default function Findings() {
  const { id } = useLocalSearchParams<{ id: string }>(); const router = useRouter(); const { run, stepsSince, say } = useWork(); const { data, at } = useData<Ticket>(`/service-tickets/${id}`);
  const [v, setV] = useState({ inputTds: '', outputTds: '', ph: '', pressurePsi: '', findings: '', recommendation: '' }); const [error, setError] = useState<string | null>(null); const set = (k: keyof typeof v) => (x: string) => setV((o) => ({ ...o, [k]: x })); const num = (k: keyof typeof v) => (x: string) => set(k)(x.replace(',', '.').replace(/[^\d.]/g, ''));
  if (!data) return <Screen back title="What you found"><Loading /></Screen>; const visit = withSteps(data, stepsSince(at)).visitId;
  const save = async () => {
    const wrong = !v.findings.trim() ? 'Describe what you found' : !v.recommendation.trim() ? 'Say what has to be done' : v.ph && Number(v.ph) > 14 ? 'pH goes from 0 to 14' : !visit ? 'Record your arrival first' : null; setError(wrong); if (wrong) return;
    const body = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim()]).filter(([, x]) => x));
    try { const r = await run({ label: `Findings for ${data.ticketNo}`, path: `/service-visits/${visit}/diagnosis`, body }); if (r === 'waiting') say('info', 'Saved on this phone', 'It is sent as soon as there is a connection.'); router.back(); } catch (e) { setError(reasonOf(e)); }
  };
  return (
    <Screen back title="What you found" text={data.booking.serviceProduct.name} footer={<Button big title="Save findings" onPress={save} />}>
      {error && <Notice tone="bad" title={error} />}
      <Field label="What did you find?" value={v.findings} onChange={set('findings')} multiline maxLength={3000} /><Field label="What has to be done?" help="The customer reads this together with your price." value={v.recommendation} onChange={set('recommendation')} multiline maxLength={3000} />
      <View style={{ flexDirection: 'row', gap: 12 }}><View style={{ flex: 1 }}><Field label="TDS before" optional value={v.inputTds} onChange={num('inputTds')} keyboardType="decimal-pad" inputMode="decimal" /></View><View style={{ flex: 1 }}><Field label="TDS after" optional value={v.outputTds} onChange={num('outputTds')} keyboardType="decimal-pad" inputMode="decimal" /></View></View>
      <View style={{ flexDirection: 'row', gap: 12 }}><View style={{ flex: 1 }}><Field label="pH" optional value={v.ph} onChange={num('ph')} keyboardType="decimal-pad" inputMode="decimal" /></View><View style={{ flex: 1 }}><Field label="Pressure, psi" optional value={v.pressurePsi} onChange={num('pressurePsi')} keyboardType="decimal-pad" inputMode="decimal" /></View></View>
    </Screen>
  );
}
