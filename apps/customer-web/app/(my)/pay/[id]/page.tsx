'use client';
import { Button, inr, invalidate, Kolam, LinkButton, Loader, Notice, useAction, useSession } from '@aquaflow/ui';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { Mine } from '../../../shell';

interface Session { paymentId: string; amount: string; provider: string; checkout: { sandbox?: boolean; providerOrderId: string; keyId?: string } }
const script = (src: string): Promise<void> => new Promise((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) { ok(); return; } const s = document.createElement('script'); s.src = src; s.onload = () => ok(); s.onerror = () => no(new Error('The payment page did not load. Check your connection.')); document.head.append(s); });

/** Money is only ever reported as paid after the API has verified the payment with the provider. */
function Pay() {
  const { id } = useParams<{ id: string }>(); const query = useSearchParams(); const to = /^\/(?![/\\])/.test(query.get('to') ?? '') ? query.get('to')! : '/orders'; const { client, session } = useSession(); const router = useRouter(); const [s, setS] = useState<Session | null>(null); const [failed, setFailed] = useState(false);
  const done = useCallback(() => { invalidate('/'); router.replace(`${to}${to.includes('?') ? '&' : '?'}paid=1`); }, [router, to]);
  const start = useAction(useCallback(async () => setS(await client.post<Session>(`/payments/${id}/session`)), [client, id])); const { run } = start; useEffect(() => { void run(); }, [run]);
  const simulate = useAction(async (outcome: 'success' | 'failure') => { setFailed(false); const r = await client.post<{ status: string }>(`/payments/${id}/sandbox`, { outcome }); if (r.status === 'CAPTURED') done(); else setFailed(true); });
  const provider = useAction(async () => {
    setFailed(false); await script('https://checkout.razorpay.com/v1/checkout.js');
    await new Promise<void>((ok) => { const x = new (window as any).Razorpay({ key: s!.checkout.keyId, order_id: s!.checkout.providerOrderId, name: 'AquaFlow', prefill: { name: session?.user.fullName, email: session?.user.email ?? undefined, contact: session?.user.phone ?? undefined }, theme: { color: '#0b6c9c' }, modal: { ondismiss: () => ok() },
      handler: (r: any) => void client.post<{ status: string }>(`/payments/${id}/confirm`, { providerOrderId: r.razorpay_order_id, providerPaymentId: r.razorpay_payment_id, signature: r.razorpay_signature }).then((v) => { if (v.status === 'CAPTURED') done(); else setFailed(true); }).catch(() => setFailed(true)).finally(ok) }); x.on('payment.failed', () => setFailed(true)); x.open(); });
  });
  if (start.error) return <div className="mx-auto grid max-w-lg gap-4 py-10"><Notice tone={start.error.code === 'PAYMENT_CLOSED' ? 'info' : 'bad'} title={start.error.message} /><div className="flex gap-2.5"><LinkButton href={to} tone="primary">Go on</LinkButton>{start.error.code !== 'PAYMENT_CLOSED' && <Button onClick={() => void run()}>Try again</Button>}</div></div>;
  if (!s) return <Loader>Opening the payment</Loader>;
  return <div className="mx-auto grid max-w-lg justify-items-center gap-6 py-10 text-center"><Kolam size={3} className="h-24 w-24 text-water" stroke={0.14} /><div><h1 className="text-[2rem]">Pay {inr(s.amount)}</h1><p className="mt-2 text-ink-2">Your order is saved. The seller starts as soon as the payment is confirmed.</p></div>
    {failed && <Notice tone="bad" title="The payment did not go through">No money was taken. You can try again.</Notice>}{(simulate.error ?? provider.error) && <Notice tone="bad" title={(simulate.error ?? provider.error)!.message} />}
    {s.checkout.sandbox ? <div className="grid w-full gap-4 rounded-[10px] border border-dashed border-line-strong p-5"><Notice tone="warn" title="This is a payment simulator">The server has no payment provider yet. No real money moves.</Notice><div className="flex flex-wrap justify-center gap-2.5"><Button tone="primary" size="lg" busy={simulate.busy} onClick={() => void simulate.run('success')}>Simulate a payment</Button><Button size="lg" disabled={simulate.busy} onClick={() => void simulate.run('failure')}>Simulate a refusal</Button></div></div>
      : <Button tone="primary" size="lg" busy={provider.busy} onClick={() => void provider.run()}>Choose how to pay</Button>}
    <LinkButton href={to} tone="quiet">Pay later</LinkButton></div>;
}
export default function Page() { return <Mine menu={false}><Suspense><Pay /></Suspense></Mine>; }
