'use client';
import { useSession } from '@aquaflow/auth';
import * as v from '@aquaflow/validation';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ReactNode, useState } from 'react';
import { Notice } from './bits';
import { SchemaForm } from './form';
import { Wordmark } from './kolam';
import { Photo, PhotoCredit, PhotoName } from './photo';

export function AuthFrame({ product, promise, photo, children }: { product?: string; promise: string; photo: PhotoName; children: ReactNode }) {
  return <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]"><aside className="relative hidden overflow-hidden bg-stone p-10 text-kolam lg:flex lg:flex-col lg:justify-between"><Photo name={photo} eager className="absolute inset-0 h-full w-full" /><div className="photo-shade absolute inset-0" /><div className="relative"><Wordmark product={product} /></div><div className="relative grid gap-4"><p className="max-w-[26ch] text-[1.625rem] leading-tight font-medium" style={{ fontStretch: '112%' }}>{promise}</p><PhotoCredit name={photo} className="text-kolam/85" /></div></aside><main className="flex flex-col justify-center px-5 py-10 sm:px-12"><div className="mx-auto w-full max-w-md"><div className="mb-10 text-stone dark:text-kolam lg:hidden"><Wordmark product={product} /></div>{children}</div></main></div>;
}
export function LoginForm({ onDone, register, forgot }: { onDone?: () => void; register?: ReactNode; forgot: string }) {
  const { login } = useSession();
  return <><h1 className="mb-6 text-[1.875rem]">Sign in</h1><SchemaForm columns={1} schema={v.login} submit="Sign in" fields={[{ name: 'identifier', label: 'Email or phone', autoComplete: 'username' }, { name: 'password', type: 'password', autoComplete: 'current-password' }]} onSubmit={async (x) => { await login(x); onDone?.(); }} /><div className="mt-5 grid gap-1.5 text-ink-2"><Link className="link justify-self-start" href={forgot}>Forgot your password?</Link>{register}</div></>;
}
export function ForgotForm({ back }: { back: string }) {
  const { client } = useSession(); const [sent, setSent] = useState<{ identifier: string; devCode?: string } | null>(null); const [done, setDone] = useState(false);
  if (done) return <div className="grid gap-5"><Notice tone="good" title="Your password is changed">Sign in with the new password. All other devices are signed out.</Notice><Link className="btn btn-primary" href={back}>Sign in</Link></div>;
  if (!sent) return <><h1 className="mb-2 text-[1.875rem]">Reset your password</h1><p className="mb-6 text-ink-2">We send a six digit code to your phone or email. Use this too if someone added you to their team.</p><SchemaForm columns={1} schema={v.passwordForgot} submit="Send the code" fields={[{ name: 'identifier', label: 'Email or phone', autoComplete: 'username' }]} onSubmit={async (x) => { const r = await client.post<any>('/auth/password/forgot', x, { anonymous: true }); setSent({ identifier: x.identifier, devCode: r.devCode }); }} /><Link className="link mt-5 inline-block" href={back}>Back to sign in</Link></>;
  return <><h1 className="mb-2 text-[1.875rem]">Enter the code</h1><p className="mb-6 text-ink-2">If {sent.identifier} has an account, a code is on its way. It works for ten minutes.</p>{sent.devCode && <div className="mb-5"><Notice tone="warn" title={`Development code: ${sent.devCode}`}>Shown because this server has no message provider.</Notice></div>}
    <SchemaForm columns={1} schema={v.passwordReset} defaults={{ identifier: sent.identifier }} submit="Change password" fields={[{ name: 'code', label: 'Six digit code', autoComplete: 'one-time-code' }, { name: 'password', label: 'New password', type: 'password', autoComplete: 'new-password', help: 'At least 10 characters with letters and numbers.' }]} onSubmit={async (x) => { await client.post('/auth/password/reset', x, { anonymous: true }); setDone(true); }} /><button className="link mt-5" onClick={() => setSent(null)}>Send a new code</button></>;
}
export function RegisterForm({ asCustomer, login, onDone, title = 'Create your account' }: { asCustomer?: boolean; login: string; onDone?: () => void; title?: string }) {
  const { register } = useSession(); const router = useRouter();
  return <><h1 className="mb-6 text-[1.875rem]">{title}</h1><SchemaForm columns={1} schema={v.register} defaults={{ asCustomer }} submit="Create account" fields={[{ name: 'fullName', label: 'Your name', autoComplete: 'name' }, { name: 'email', type: 'email', autoComplete: 'email' }, { name: 'phone', type: 'tel', autoComplete: 'tel', help: 'For delivery updates and codes. Give an email, a phone or both.' }, { name: 'password', type: 'password', autoComplete: 'new-password', help: 'At least 10 characters with letters and numbers.' }]} onSubmit={async (x) => { await register(x); if (onDone) onDone(); else router.push('/'); }} /><p className="mt-5 text-ink-2">Already registered? <Link className="link" href={login}>Sign in</Link></p></>;
}
