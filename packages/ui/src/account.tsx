'use client';
import { useSession } from '@aquaflow/auth';
import * as v from '@aquaflow/validation';
import { useState } from 'react';
import { Button, Facts, Notice, PageHead, Panel, Skeleton } from './bits';
import { invalidate, useAction, useApi } from './data';
import { SchemaForm } from './form';
import { ago, label } from './format';
import { useDesk } from './overlay';

const device = (ua: string | null): string => { if (!ua) return 'Unknown device'; const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : /okhttp|Expo/i.test(ua) ? 'AquaFlow app' : 'Another client'; const o = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''; return o ? `${b} on ${o}` : b; };
function Verify({ kind, value }: { kind: 'PHONE' | 'EMAIL'; value: string }) {
  const { client, reload } = useSession(); const { toast } = useDesk(); const [sent, setSent] = useState<{ devCode?: string } | null>(null); const purpose = `VERIFY_${kind}` as const;
  const ask = useAction(async () => setSent(await client.post('/auth/otp/request', { destination: value, purpose })));
  if (!sent) return <div className="grid gap-2"><p>{kind === 'PHONE' ? 'Your phone number' : 'Your email address'} is not verified yet.</p><div><Button size="sm" busy={ask.busy} onClick={() => void ask.run()}>Send a code to {value}</Button></div>{ask.error && <p className="text-bad">{ask.error.message}</p>}</div>;
  return <SchemaForm columns={1} schema={v.otpVerify} defaults={{ destination: value, purpose }} submit="Verify" intro={sent.devCode ? `Development code: ${sent.devCode}` : `We sent a code to ${value}.`} fields={[{ name: 'code', label: 'Six digit code', autoComplete: 'one-time-code' }]} onSubmit={async (x) => { await client.post('/auth/otp/verify', x); toast('Verified'); await reload(); }} />;
}
export function AccountPage() {
  const { session, client, roles, reload } = useSession(); const { toast, ask } = useDesk(); const list = useApi<{ id: string; userAgent: string | null; ip: string | null; lastUsedAt?: string; createdAt: string; current?: boolean }[]>('/auth/sessions'); const u = session!.user; const [v2, setV2] = useState(0);
  return <><PageHead title="Your account" /><div className="grid items-start gap-5 lg:grid-cols-2">
    <Panel title="Your details"><div className="grid gap-5"><Facts items={[{ label: 'Phone', value: u.phone }, { label: 'Email', value: u.email }, ...(roles.length ? [{ label: 'Role', value: roles.map(label).join(', ') }] : [])]} /><SchemaForm schema={v.profileUpdate} columns={1} defaults={{ fullName: u.fullName }} submit="Save name" fields={[{ name: 'fullName', label: 'Your name', autoComplete: 'name' }]} onSubmit={async (x) => { await client.patch('/users/me', x); toast('Name saved'); await reload(); }} />{u.phone && !u.phoneVerified && <Notice tone="warn"><Verify kind="PHONE" value={u.phone} /></Notice>}{u.email && !u.emailVerified && <Notice tone="warn"><Verify kind="EMAIL" value={u.email} /></Notice>}</div></Panel>
    <Panel title="Change your password"><SchemaForm key={v2} schema={v.passwordChange} columns={1} submit="Change password" fields={[{ name: 'currentPassword', label: 'Current password', type: 'password', autoComplete: 'current-password' }, { name: 'password', label: 'New password', type: 'password', autoComplete: 'new-password', help: 'At least 10 characters with letters and numbers. Other devices are signed out.' }]} onSubmit={async (x) => { await client.post('/auth/password/change', x); toast('Password changed'); setV2(v2 + 1); invalidate('/auth/sessions'); }} /></Panel>
    <Panel title="Where you are signed in" className="lg:col-span-2" flush>{list.loading ? <Skeleton rows={3} /> : <ul className="divide-y divide-line">{list.data?.map((s) => <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3"><span className="min-w-0 flex-1"><span className="block font-medium">{device(s.userAgent)}{s.current && <span className="badge badge-info ml-2">This device</span>}</span><span className="text-[.9375rem] text-ink-2">{ago(s.lastUsedAt ?? s.createdAt)}{s.ip ? `, from ${s.ip}` : ''}</span></span>{!s.current && <Button size="sm" tone="danger-quiet" onClick={async () => { if (await ask({ title: 'Sign out this device?', action: 'Sign out device', danger: true })) { await client.delete(`/auth/sessions/${s.id}`); invalidate('/auth/sessions'); toast('Device signed out'); } }}>Sign out device</Button>}</li>)}</ul>}</Panel>
  </div></>;
}
