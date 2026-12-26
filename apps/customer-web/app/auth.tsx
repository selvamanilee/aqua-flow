'use client';
import { AuthFrame, ForgotForm, LoginForm, RegisterForm, useSession } from '@aquaflow/ui';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';

/** Only paths of this site are accepted, so a crafted link cannot send anyone elsewhere after sign-in. */
const inside = (v: string | null): string => (v && /^\/(?![/\\])/.test(v) ? v : '/');
function Pages({ kind }: { kind: 'login' | 'register' | 'forgot' }) {
  const { status } = useSession(); const router = useRouter(); const params = useSearchParams(); const next = inside(params.get('next')); const keep = params.get('next') ? `?next=${encodeURIComponent(next)}` : '';
  useEffect(() => { if (status === 'ready' && kind !== 'forgot') router.replace(next); }, [status, kind, next, router]);
  return <AuthFrame photo="glass" promise="Order water, follow your jars and keep your purifier in shape.">{kind === 'forgot' ? <ForgotForm back={`/login${keep}`} /> : kind === 'register' ? <RegisterForm login={`/login${keep}`} asCustomer onDone={() => router.replace(next)} /> : <LoginForm forgot="/forgot" onDone={() => router.replace(next)} register={<span>New here? <Link className="link" href={`/register${keep}`}>Create an account</Link></span>} />}</AuthFrame>;
}
export const AuthPages = (p: { kind: 'login' | 'register' | 'forgot' }) => <Suspense><Pages {...p} /></Suspense>;
