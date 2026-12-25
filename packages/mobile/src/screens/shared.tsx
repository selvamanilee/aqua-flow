import { useSession } from '@aquaflow/auth';
import { dateTime, date, inr, rupees } from '@aquaflow/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { Button, Empty, Facts, Field, Icon, Loading, Notice, Options, Panel, Row, Rows, Screen, T, Tag } from '../bits';
import { useData } from '../data';
import { ThemeChoice, usePreferences } from '../preferences';
import { useApp } from '../root';
import { useColors } from '../theme';
import { useWork } from '../work';
import { passwordProblem, reasonOf } from './sign-in';

/** Asks before something that cannot be undone. */
export const confirm = (title: string, text: string, yes: string, go: () => void): void => {
  if (Platform.OS === 'web') { if (window.confirm(`${title}\n\n${text}`)) go(); return; }
  Alert.alert(title, text, [{ text: 'Cancel', style: 'cancel' }, { text: yes, style: 'destructive', onPress: go }]);
};

interface Entry { id: string; description: string; amount: string; direction: 'CREDIT' | 'DEBIT'; createdAt: string; availableAt: string }
interface Payout { id: string; statementNo: string; netAmount: string; status: string; statusReason?: string | null; createdAt: string; paidAt?: string | null }
interface Earned { id: string; balance: string; minPayout: string; bankLast4?: string | null; bankVerified: boolean; entries: Entry[]; payouts: Payout[]; deliveriesCompleted?: number; jobsCompleted?: number; rating?: string | null }
export function EarningsScreen() {
  const app = useApp(); const c = useColors(); const router = useRouter(); const { data, error, busy, reload } = useData<Earned>(app.earnings);
  return (
    <Screen title="Earnings" tabs busy={busy} onRefresh={() => void reload()} hero={data && <View><T v="figure" color={c.kolam}>{rupees(data.balance)}</T><T color="#c4d8da">Your balance. Your company pays it out once it reaches {inr(data.minPayout)}.</T></View>}>
      {!data ? (error ? <Notice tone="bad" title="Your earnings could not be loaded" text={error.message}><Button kind="secondary" title="Try again" onPress={reload} style={{ marginTop: 8 }} /></Notice> : <Loading />) : (
        <>
          {!data.bankLast4 ? <Notice tone="warn" title="Add your bank account" text="Without it your company cannot pay you."><Button title="Add bank account" onPress={() => router.push('/bank')} style={{ marginTop: 8 }} /></Notice>
            : <Rows>{[<Row key="b" icon="card" title={`Account ending ${data.bankLast4}`} text={data.bankVerified ? 'Checked. Payouts go here.' : 'Being checked. You are paid once this is done.'} onPress={() => router.push('/bank')} />]}</Rows>}
          <Panel title="Work done"><Facts rows={[data.deliveriesCompleted !== undefined && ['Deliveries', String(data.deliveriesCompleted)], data.jobsCompleted !== undefined && ['Jobs', String(data.jobsCompleted)], data.rating && ['Rating', `${data.rating} of 5`]]} /></Panel>
          {data.payouts.length > 0 && <View style={{ gap: 8 }}><T v="head" accessibilityRole="header">Payouts</T><Rows>{data.payouts.map((p) => <Row key={p.id} title={rupees(p.netAmount)} text={`${p.statementNo}, ${date(p.paidAt ?? p.createdAt)}${p.statusReason ? `. ${p.statusReason}` : ''}`} right={<Tag status={p.status} />} />)}</Rows></View>}
          <View style={{ gap: 8 }}><T v="head" accessibilityRole="header">Every amount</T>
            {data.entries.length ? <Rows>{data.entries.map((e) => <Row key={e.id} title={e.description} text={dateTime(e.createdAt)} right={<T v="strong" color={e.direction === 'CREDIT' ? c.good : c.ink}>{`${e.direction === 'CREDIT' ? '+' : '−'}${rupees(e.amount)}`}</T>} />)}</Rows> : <Empty icon="wallet" title="Nothing earned yet" text="Each finished job appears here at once." />}</View>
        </>
      )}
    </Screen>
  );
}

export function BankScreen() {
  const app = useApp(); const { client } = useSession(); const { refresh, say, online } = useWork(); const router = useRouter(); const { data } = useData<Earned>(app.earnings);
  const [holder, setHolder] = useState(''); const [number, setNumber] = useState(''); const [again, setAgain] = useState(''); const [ifsc, setIfsc] = useState(''); const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const wrong = holder.trim().length < 2 ? 'Enter the name on the account' : !/^\d{9,18}$/.test(number) ? 'An account number has 9 to 18 digits' : number !== again ? 'The two account numbers are different' : !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc) ? 'Enter a valid 11-character IFSC' : null;
    setError(wrong); if (wrong || !data) return;
    try { await client.post(app.bank(data.id), { accountHolder: holder.trim(), accountNumber: number, ifsc }); refresh(); say('good', 'Bank account saved', 'Your company checks it before the first payout.'); router.back(); } catch (e) { setError(reasonOf(e)); }
  };
  return (
    <Screen back title="Bank account" footer={<Button big title="Save account" disabled={!online || !data} onPress={save} />}>
      {!online && <Notice tone="warn" title="You need a connection for this" />}{error && <Notice tone="bad" title={error} />}
      {data?.bankLast4 && <Notice title={`Now: account ending ${data.bankLast4}`} text="A new account replaces it and is checked again before you are paid." />}
      <Field label="Name on the account" value={holder} onChange={setHolder} autoComplete="name" autoCapitalize="words" />
      <Field label="Account number" value={number} onChange={(v) => setNumber(v.replace(/\D/g, ''))} keyboardType="number-pad" inputMode="numeric" autoComplete="off" maxLength={18} />
      <Field label="Account number again" value={again} onChange={(v) => setAgain(v.replace(/\D/g, ''))} keyboardType="number-pad" inputMode="numeric" autoComplete="off" maxLength={18} />
      <Field label="IFSC" help="Printed on your cheque book, for example HDFC0001234." value={ifsc} onChange={(v) => setIfsc(v.toUpperCase().replace(/[^A-Z0-9]/g, ''))} autoCapitalize="characters" autoComplete="off" maxLength={11} />
    </Screen>
  );
}

export function AccountScreen({ extra }: { extra?: { title: string; text: string; icon: 'calendar'; to: string }[] }) {
  const { session, tenant, logout } = useSession(); const { waiting } = useWork(); const router = useRouter(); const { theme, setTheme } = usePreferences(); const unread = useData<{ count: number }>('/notifications/unread-count').data?.count ?? 0;
  const leave = () => (waiting.length ? confirm('Sign out and lose work?', `${waiting.length} ${waiting.length === 1 ? 'step was' : 'steps were'} not sent yet. Signing out deletes ${waiting.length === 1 ? 'it' : 'them'} from this phone.`, 'Sign out', () => void logout()) : void logout());
  return (
    <Screen title="Account" tabs>
      <Panel><T v="head" accessibilityRole="header">{session?.user.fullName ?? ''}</T><Facts rows={[['Phone', session?.user.phone], ['Email', session?.user.email], ['Company', tenant?.name]]} /></Panel>
      <Rows>{[
        ...(extra ?? []).map((x) => <Row key={x.to} icon={x.icon} title={x.title} text={x.text} onPress={() => router.push(x.to as never)} />),
        <Row key="n" icon="notifications" title="Notifications" text={unread ? `${unread} new` : 'Nothing new'} onPress={() => router.push('/notices')} />,
        <Row key="o" icon="cloud-upload" title="Waiting to be sent" text={waiting.length ? `${waiting.length} ${waiting.length === 1 ? 'step' : 'steps'}` : 'Everything is sent'} onPress={() => router.push('/outbox')} />,
        <Row key="p" icon="key" title="Change password" onPress={() => router.push('/password')} />,
      ]}</Rows>
      <Options<ThemeChoice> label="Colours" value={theme} onChange={setTheme} options={[{ value: 'system', label: 'Same as the phone' }, { value: 'light', label: 'Light', hint: 'Easiest to read in the sun' }, { value: 'dark', label: 'Dark' }]} />
      <Button kind="secondary" title="Sign out" onPress={leave} />
    </Screen>
  );
}

export function OutboxScreen() {
  const { waiting, online, retry, discard } = useWork(); const c = useColors();
  return (
    <Screen back title="Waiting to be sent">
      {!waiting.length ? <Empty icon="checkmark-circle" title="Everything is sent" text="Steps you take without a connection wait here until the server has them." /> : (
        <>
          <Notice tone="warn" title="None of this is confirmed yet" text={online ? 'Steps are sent in order, oldest first.' : 'They are sent on their own as soon as there is a connection.'} />
          {waiting.map((a) => { const stuck = a.status === 'CONFLICT' || a.status === 'FAILED'; return (
            <Panel key={a.id}>
              <View style={{ flexDirection: 'row', gap: 12 }}><Icon name={stuck ? 'alert-circle' : 'time'} color={stuck ? c.bad : c.warn} size={26} /><View style={{ flex: 1 }}><T v="strong">{a.label}</T><T v="small" color={c.ink2}>{dateTime(new Date(a.createdAt).toISOString())}</T></View></View>
              {stuck && <T color={c.bad}>{a.lastError ?? 'The server did not accept this step.'}</T>}
              {stuck && <View style={{ flexDirection: 'row', gap: 10 }}><Button kind="secondary" title="Try again" onPress={() => retry(a.id)} style={{ flex: 1 }} /><Button kind="secondary" title="Remove" onPress={() => confirm('Remove this step?', 'It is deleted from this phone and never reaches your company.', 'Remove', () => void discard(a))} style={{ flex: 1 }} /></View>}
            </Panel>
          ); })}
        </>
      )}
    </Screen>
  );
}

interface NoticeRow { id: string; title: string; body: string; createdAt: string; readAt?: string | null }
export function NoticesScreen() {
  const { client } = useSession(); const { refresh, say } = useWork(); const { data, error, busy, reload } = useData<{ data: NoticeRow[] }>('/notifications', { pageSize: 50 }); const c = useColors();
  const readAll = async () => { try { await client.post('/notifications/read-all'); refresh(); } catch (e) { say('bad', reasonOf(e)); } };
  return (
    <Screen back title="Notifications" busy={busy} onRefresh={() => void reload()}>
      {!data ? (error ? <Notice tone="bad" title="Notifications could not be loaded" text={error.message} /> : <Loading />) : !data.data.length ? <Empty icon="notifications-off" title="Nothing yet" text="New work and answers from customers appear here." /> : (
        <>{data.data.some((n) => !n.readAt) && <Button kind="secondary" title="Mark all as read" onPress={readAll} />}
          <Rows>{data.data.map((n) => <View key={n.id} style={{ paddingVertical: 12, gap: 2, flexDirection: 'row' }}><View style={{ width: 16, paddingTop: 8 }}>{!n.readAt && <View accessibilityRole="image" accessibilityLabel="New" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.turmeric }} />}</View><View style={{ flex: 1 }}><T v="strong">{n.title}</T><T color={c.ink2}>{n.body}</T><T v="small" color={c.ink3}>{dateTime(n.createdAt)}</T></View></View>)}</Rows></>
      )}
    </Screen>
  );
}

export function PasswordScreen() {
  const { client } = useSession(); const { say, online } = useWork(); const router = useRouter(); const [old, setOld] = useState(''); const [next, setNext] = useState(''); const [error, setError] = useState<string | null>(null);
  const save = async () => { const weak = old ? passwordProblem(next) : 'Enter your current password'; setError(weak); if (weak) return; try { await client.post('/auth/password/change', { currentPassword: old, password: next }); say('good', 'Password changed'); router.back(); } catch (e) { setError(reasonOf(e)); } };
  return (
    <Screen back title="Change password" footer={<Button big title="Change password" disabled={!online} onPress={save} />}>
      {!online && <Notice tone="warn" title="You need a connection for this" />}{error && <Notice tone="bad" title={error} />}
      <Field label="Current password" value={old} onChange={setOld} secureTextEntry autoComplete="current-password" /><Field label="New password" help="At least 10 characters, with a letter and a number." value={next} onChange={setNext} secureTextEntry autoComplete="new-password" />
    </Screen>
  );
}
/** "Refused" belongs to the record itself, so it is shown there and not only in the list of waiting steps. */
export function Refused({ problem }: { problem?: { id: string; label: string; lastError?: string } }) {
  const { waiting, retry, discard } = useWork(); const a = problem && waiting.find((x) => x.id === problem.id); if (!a) return null;
  return <Notice tone="bad" title={`${a.label}: not accepted`} text={a.lastError}><View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}><Button kind="secondary" title="Try again" onPress={() => retry(a.id)} /><Button kind="quiet" title="Remove" onPress={() => discard(a)} /></View></Notice>;
}
