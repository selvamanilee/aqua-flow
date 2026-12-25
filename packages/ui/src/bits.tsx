'use client';
import type { ApiError } from '@aquaflow/api-client';
import Link from 'next/link';
import { ButtonHTMLAttributes, ReactNode, useSyncExternalStore } from 'react';
import { ago, cx, label } from './format';
import { Kolam } from './kolam';

type Tone = 'primary' | 'secondary' | 'quiet' | 'danger' | 'danger-quiet';
const never = () => () => undefined;
/** False in the HTML from the server and until the page can react to a press. */
export const useLive = (): boolean => useSyncExternalStore(never, () => true, () => false);
/** Inactive until the page is live. Otherwise an early press is lost, or the browser submits a form by itself. */
export function Button({ tone = 'secondary', size, busy, icon, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; size?: 'sm' | 'lg'; busy?: boolean; icon?: string }) {
  const live = useLive();
  return <button type="button" {...rest} disabled={rest.disabled || busy || !live} data-waking={(!live && !rest.disabled) || undefined} aria-busy={busy || undefined} className={cx('btn', `btn-${tone}`, size && `btn-${size}`, className)}>{(busy || icon) && <i className={cx('pi', busy ? 'pi-spinner animate-spin' : icon)} aria-hidden />}{children}</button>;
}
export const LinkButton = ({ href, tone = 'secondary', size, icon, children, className }: { href: string; tone?: Tone; size?: 'sm' | 'lg'; icon?: string; children: ReactNode; className?: string }) => <Link href={href} className={cx('btn', `btn-${tone}`, size && `btn-${size}`, className)}>{icon && <i className={cx('pi', icon)} aria-hidden />}{children}</Link>;

const TONES: Record<string, string[]> = {
  good: ['ACTIVE', 'APPROVED', 'VERIFIED', 'COMPLETED', 'DELIVERED', 'SUCCEEDED', 'PAID', 'CAPTURED', 'RELEASED', 'PASS', 'PASSED', 'RECEIVED', 'CLOSED', 'RESOLVED', 'PUBLISHED', 'AVAILABLE', 'QUOTE_APPROVED', 'MATCHED', 'VALID', 'CONFIRMED', 'RENEWED', 'GENERATED', 'LEGAL_REVIEWED'],
  bad: ['REJECTED', 'FAILED', 'CANCELLED', 'SUSPENDED', 'EXPIRED', 'DELIVERY_FAILED', 'PAYMENT_FAILED', 'OVERDUE', 'QUARANTINED', 'DEAD', 'MISMATCHED', 'NOT_FOUND', 'RECALLED', 'FAIL', 'QUOTE_REJECTED', 'VOIDED', 'MISSED', 'DECLINED', 'TERMINATED', 'LOST', 'DAMAGED'],
  warn: ['PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'PENDING_APPROVAL', 'PENDING_PAYMENT', 'PENDING_REVIEW', 'PENDING_VERIFICATION', 'CHANGES_REQUESTED', 'ON_HOLD', 'REQUESTED', 'QUOTED', 'QC_PENDING', 'OPEN', 'PAUSED', 'DUE', 'SENT', 'MISSING', 'WAITING_CUSTOMER', 'PENDING_LEGAL_REVIEW', 'PARTIALLY_PAID', 'HIGH', 'URGENT', 'PENDING_CONFIRMATION', 'EXPIRING', 'ISSUED', 'REMINDED'],
  info: ['PROCESSING', 'IN_PROGRESS', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ACCEPTED', 'PACKED', 'ASSIGNED', 'ON_SITE', 'DIAGNOSED', 'WORK_IN_PROGRESS', 'DISPATCHED', 'PARTIALLY_DISPATCHED', 'PARTIALLY_DELIVERED', 'BOOKED', 'IN_USE', 'PARTIALLY_REFUNDED'],
};
const TONE = new Map(Object.entries(TONES).flatMap(([t, list]) => list.map((s) => [s, t] as const)));
export function Status({ value, children }: { value: string | boolean | null | undefined; children?: ReactNode }) {
  const v = value === true ? 'ACTIVE' : value === false ? 'OFF' : value; if (!v) return <span className="text-ink-3">–</span>;
  return <span className={`badge badge-${TONE.get(v) ?? 'idle'}`}>{children ?? label(v)}</span>;
}
export const Loader = ({ children = 'Loading' }: { children?: ReactNode }) => <div role="status" className="grid place-items-center gap-3 py-16 text-ink-2"><Kolam size={2} loop stroke={0.22} className="h-14 w-14 text-water" /><span>{children}</span></div>;
export const Skeleton = ({ rows = 5 }: { rows?: number }) => <div aria-busy="true" aria-label="Loading" className="grid gap-3 p-4">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton h-6" style={{ width: `${96 - ((i * 17) % 38)}%` }} />)}</div>;
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="grid justify-items-center gap-2 px-4 py-12 text-center"><Kolam size={2} className="mb-2 h-16 w-16 text-line-strong" stroke={0.14} /><h3 className="text-lg">{title}</h3>{children && <p className="max-w-[46ch] text-ink-2">{children}</p>}{action && <div className="mt-3">{action}</div>}</div>;
}
export function Failure({ error, retry }: { error: ApiError; retry?: () => void }) {
  const title = error.offline ? 'You are offline' : error.status === 403 ? 'You do not have access to this' : error.status === 404 ? 'We could not find this' : 'This did not load';
  return <div role="alert" className="grid justify-items-start gap-2 p-6"><h3 className="text-lg">{title}</h3><p className="max-w-[60ch] text-ink-2">{error.message}{error.requestId && error.status >= 500 ? ` Reference ${error.requestId.slice(0, 8)}.` : ''}</p>{retry && error.status !== 403 && error.status !== 404 && <Button icon="pi-refresh" className="mt-2" onClick={retry}>Try again</Button>}</div>;
}
export const Notice = ({ tone = 'info', title, children, action }: { tone?: 'info' | 'good' | 'warn' | 'bad'; title?: ReactNode; children?: ReactNode; action?: ReactNode }) => {
  const icon = { info: 'pi-info-circle', good: 'pi-check-circle', warn: 'pi-exclamation-triangle', bad: 'pi-times-circle' }[tone];
  return <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg px-4 py-3', { info: 'bg-water-wash', good: 'bg-good-wash', warn: 'bg-warn-wash', bad: 'bg-bad-wash' }[tone])}><i className={cx('pi mt-1', icon, { info: 'text-water', good: 'text-good', warn: 'text-warn', bad: 'text-bad' }[tone])} aria-hidden /><div className="min-w-0 flex-1 basis-64">{title && <p className="font-semibold">{title}</p>}{children && <div className="text-ink-2">{children}</div>}</div>{action}</div>;
};
export const SavedNotice = ({ at }: { at: number | null }) => (at ? <div className="mb-4"><Notice tone="warn" title="You are seeing a saved copy">{`From this device, ${ago(new Date(at).toISOString())}. It updates when you are back online.`}</Notice></div> : null);
export function PageHead({ title, intro, actions, back, status }: { title: ReactNode; intro?: ReactNode; actions?: ReactNode; back?: { href: string; label: string }; status?: ReactNode }) {
  return <header className="mb-6 grid gap-2">{back && <Link href={back.href} className="link justify-self-start text-[.9375rem]"><i className="pi pi-arrow-left mr-1.5 text-xs" aria-hidden />{back.label}</Link>}<div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3"><div className="grid min-w-0 gap-1.5"><h1 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[1.625rem] sm:text-[1.875rem]">{title}{status}</h1>{intro && <p className="max-w-[70ch] text-ink-2">{intro}</p>}</div>{actions && <div className="no-print flex flex-wrap gap-2">{actions}</div>}</div></header>;
}
export const Panel = ({ title, action, children, className, flush }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) => <section className={cx('panel min-w-0', className)}>{(title || action) && <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3.5 pb-1.5 sm:px-5">{title && <h2 className="text-[1.125rem]">{title}</h2>}{action}</div>}<div className={flush ? 'pb-1' : 'px-4 pt-1.5 pb-4 sm:px-5'}>{children}</div></section>;
export const Facts = ({ items, cols = 2 }: { items: { label: string; value: ReactNode }[]; cols?: 1 | 2 | 3 }) => <dl className={cx('grid gap-x-6 gap-y-3.5', cols > 1 && 'sm:grid-cols-2', cols === 3 && 'xl:grid-cols-3')}>{items.map((i) => <div key={i.label} className="min-w-0"><dt className="text-[.9063rem] text-ink-2">{i.label}</dt><dd className="font-medium break-words">{i.value ?? '–'}</dd></div>)}</dl>;
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  return <ol className="flex flex-wrap gap-y-2">{steps.map((s, i) => <li key={s} aria-current={i === current ? 'step' : undefined} className="flex items-center"><span className={cx('grid h-7 w-7 place-items-center rounded-full border text-sm font-semibold', i < current ? 'border-good bg-good-wash text-good' : i === current ? 'border-water bg-water text-on-water' : 'border-line-strong text-ink-2')}>{i < current ? <i className="pi pi-check text-xs" aria-label="Done" /> : i + 1}</span><span className={cx('ml-2 text-[.9375rem]', i === current ? 'font-semibold' : 'text-ink-2')}>{s}</span>{i < steps.length - 1 && <span aria-hidden className="mx-3 h-px w-6 bg-line-strong" />}</li>)}</ol>;
}
