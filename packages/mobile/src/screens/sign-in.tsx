import { ApiError } from '@aquaflow/api-client';
import { useSession } from '@aquaflow/auth';
import { password as passwordRule } from '@aquaflow/validation';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Code, Field, Notice, T } from '../bits';
import { useApp } from '../root';
import { Strand } from '../strand';
import { useColors } from '../theme';

export const reasonOf = (e: unknown): string => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Try again.');
export const passwordProblem = (v: string): string | null => { const r = passwordRule.safeParse(v); return r.success ? null : r.error.issues[0].message; };

export function SignIn() {
  const c = useColors(); const edge = useSafeAreaInsets(); const { product, welcome } = useApp(); const [reset, setReset] = useState(false);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.page }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ backgroundColor: c.stone, paddingTop: edge.top + 48, paddingBottom: 28, paddingHorizontal: 20 }}>
          <View style={{ width: '100%', maxWidth: 480, alignSelf: 'center', gap: 14 }}><Strand beads={['done', 'done', 'now', 'next', 'next']} label="AquaFlow" /><T v="title" color={c.kolam} accessibilityRole="header">{`AquaFlow ${product}`}</T><T color="#c4d8da">{welcome}</T></View>
        </View>
        <View style={{ width: '100%', maxWidth: 520, alignSelf: 'center', padding: 20, paddingBottom: edge.bottom + 24, gap: 18 }}>{reset ? <Reset back={() => setReset(false)} /> : <Login forgot={() => setReset(true)} />}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
function Login({ forgot }: { forgot: () => void }) {
  const { login } = useSession(); const [identifier, setIdentifier] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState<string | null>(null);
  const go = async () => { if (!identifier.trim() || !password) { setError('Enter your phone number and your password'); return; } setError(null); try { await login({ identifier: identifier.trim(), password }); } catch (e) { setError(reasonOf(e)); } };
  return (
    <>
      {error && <Notice tone="bad" title={error} />}
      <Field label="Phone or email" value={identifier} onChange={setIdentifier} autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" keyboardType="email-address" returnKeyType="next" />
      <Field label="Password" value={password} onChange={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" returnKeyType="go" onSubmitEditing={() => void go()} />
      <Button big title="Sign in" onPress={go} />
      <Button kind="quiet" title="First time here, or forgot your password?" onPress={forgot} />
    </>
  );
}
function Reset({ back }: { back: () => void }) {
  const { client, login } = useSession(); const [identifier, setIdentifier] = useState(''); const [sent, setSent] = useState<{ devCode?: string } | null>(null); const [code, setCode] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState<string | null>(null);
  const ask = async () => { if (!identifier.trim()) { setError('Enter your phone number or email'); return; } setError(null); try { setSent(await client.post('/auth/password/forgot', { identifier: identifier.trim() }, { anonymous: true })); } catch (e) { setError(reasonOf(e)); } };
  const save = async () => {
    const weak = code.length === 6 ? passwordProblem(password) : 'Enter the 6-digit code'; if (weak) { setError(weak); return; } setError(null);
    try { await client.post('/auth/password/reset', { identifier: identifier.trim(), code, password }, { anonymous: true }); await login({ identifier: identifier.trim(), password }); } catch (e) { setError(reasonOf(e)); }
  };
  return (
    <>
      <T v="head" accessibilityRole="header">{sent ? 'Choose your password' : 'Get a code'}</T>
      {error && <Notice tone="bad" title={error} />}
      {!sent ? <><Field label="Phone or email" help="Your company added you with this phone number." value={identifier} onChange={setIdentifier} autoCapitalize="none" autoCorrect={false} autoComplete="username" keyboardType="email-address" /><Button big title="Send the code" onPress={ask} /></>
        : <><T>{`If ${identifier.trim()} has an account, a code is on its way. It works for ten minutes.`}</T>{sent.devCode && <Notice title={`Development code: ${sent.devCode}`} />}<Code label="Code" value={code} onChange={setCode} /><Field label="New password" help="At least 10 characters, with a letter and a number." value={password} onChange={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" /><Button big title="Save and sign in" onPress={save} /></>}
      <Button kind="quiet" title="Back to sign in" onPress={back} />
    </>
  );
}
