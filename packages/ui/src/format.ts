import type { ReactNode } from 'react';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const int = new Intl.NumberFormat('en-IN');
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const stamp = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/** Amounts arrive as decimal strings. They are only formatted here, never calculated with. */
export const inr = (v: unknown): string => (v === null || v === undefined || v === '' ? '–' : Number.isInteger(Number(v)) ? whole.format(Number(v)) : money.format(Number(v)));
/** Two decimals always, so that amounts in one column line up. */
export const rupees = (v: unknown): string => (v === null || v === undefined || v === '' ? '–' : money.format(Number(v)));
export const number = (v: unknown): string => (v === null || v === undefined || v === '' ? '–' : int.format(Number(v)));
export const date = (v: unknown): string => (v ? day.format(new Date(String(v).length === 10 ? `${v}T00:00:00+05:30` : String(v))) : '–');
/** Turns ISO days inside a sentence from the API into days people read. */
export const sayDates = (text: string): string => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => date(d));
export const shortDate = (v: unknown): string => (v ? weekday.format(new Date(String(v).length === 10 ? `${v}T00:00:00+05:30` : String(v))) : '–');
export const dateTime = (v: unknown): string => (v ? stamp.format(new Date(String(v))) : '–');
export function ago(v: unknown): string {
  if (!v) return '–';
  const s = (Date.now() - new Date(String(v)).getTime()) / 1000;
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : s < 604800 ? `${Math.floor(s / 86400)} d ago` : date(v);
}
/** "OUT_FOR_DELIVERY" → "Out for delivery". Abbreviations keep their capitals. */
const KEEP = new Set(['GST', 'PAN', 'RO', 'AMC', 'OTP', 'COD', 'UPI', 'SMS', 'KYC', 'QC', 'TDS', 'SKU', 'ID', 'BIS', 'FSSAI', 'UV']);
const SPECIAL: Record<string, string> = { COD: 'Pay on delivery', DEAD: 'Failed' };
export function label(v: unknown): string {
  if (v === null || v === undefined || v === '') return '–';
  if (SPECIAL[String(v)]) return SPECIAL[String(v)];
  const words = String(v).replace(/([a-z])([A-Z])/g, '$1_$2').split(/[_\s]+/).filter(Boolean);
  return words.map((w, i) => (KEEP.has(w.toUpperCase()) ? w.toUpperCase() : i ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join(' ');
}
export function slot(v: unknown): string {
  if (!v) return 'Any time';
  const m = /^(?:(\d{4}-\d{2}-\d{2}) )?(\d\d:\d\d)-(\d\d:\d\d)$/.exec(String(v));
  return m ? `${m[1] ? `${shortDate(m[1])}, ` : ''}${m[2]} to ${m[3]}` : String(v);
}
export const get = (row: any, path: string): any => path.split('.').reduce((o, k) => (o === null || o === undefined ? o : o[k]), row);
export const setPath = (obj: any, path: string, value: unknown): any => { const [head, ...rest] = path.split('.'); const base = Array.isArray(obj) ? [...obj] : { ...(obj ?? {}) }; (base as any)[head] = rest.length ? setPath((base as any)[head], rest.join('.'), value) : value; return base; };
export const join = (...parts: ReactNode[]): string => parts.filter((p) => p !== null && p !== undefined && p !== '' && p !== false).join(', ');
/** Public pictures come from the CDN address when there is one, otherwise through the API. */
export const imageSrc = (i: { url?: string | null; fileId?: string | null } | null | undefined): string | null => (i ? i.url ?? (i.fileId ? `/api/v1/files/${i.fileId}/public` : null) : null);
export const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');
