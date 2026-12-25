import { useSession } from '@aquaflow/auth';
import { Check, Loading, Notice, reasonOf, Screen, T, useColors, useData, useWork } from '@aquaflow/mobile';
import { addDays, shortDate, slot, todayIn } from '@aquaflow/shared';
import { TIME_SLOTS } from '@aquaflow/types';
import { useState } from 'react';
import { View } from 'react-native';

interface Me { technicianAvailabilities: { date: string; slot: string; available: boolean }[] }
export default function Availability() {
  const { client } = useSession(); const { online, refresh } = useWork(); const c = useColors(); const { data, error } = useData<Me>('/technicians/me'); const [wrong, setWrong] = useState<string | null>(null); const [sending, setSending] = useState<Record<string, boolean>>({});
  const days = Array.from({ length: 7 }, (_, i) => addDays(todayIn(), i));
  const set = async (day: string, s: string, available: boolean) => { const key = `${day} ${s}`; setWrong(null); setSending((o) => ({ ...o, [key]: available })); try { await client.post('/technicians/me/availability', { date: day, slots: [s], available }); refresh(); } catch (e) { setWrong(`${shortDate(day)}, ${slot(s)}: ${reasonOf(e)}`); setSending((o) => { const { [key]: _, ...rest } = o; return rest; }); } };
  return (
    <Screen back title="When I can work" text="Your company plans jobs only into hours that are ticked">
      {!online && <Notice tone="warn" title="You need a connection to change this" />}{wrong && <Notice tone="bad" title={wrong} />}
      {!data ? (error ? <Notice tone="bad" title="Your hours could not be loaded" text={error.message} /> : <Loading />) : days.map((d) => (
        <View key={d} style={{ gap: 8 }}><T v="head" accessibilityRole="header">{d === todayIn() ? `Today, ${shortDate(d)}` : shortDate(d)}</T>
          {TIME_SLOTS.map((s) => { const known = data.technicianAvailabilities.find((a) => a.date.slice(0, 10) === d && a.slot === s); const on = sending[`${d} ${s}`] ?? known?.available ?? true; return <Check key={s} label={slot(s)} value={on} onChange={(v) => { if (online) void set(d, s, v); }} />; })}
        </View>
      ))}
      <T v="small" color={c.ink2}>A slot with a job in it stays yours until you decline the job.</T>
    </Screen>
  );
}
