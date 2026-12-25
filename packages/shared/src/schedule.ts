import type { SubscriptionFrequency } from '@aquaflow/types';

/** Calendar dates are `YYYY-MM-DD` strings; arithmetic is done in UTC so that DST can never shift a delivery. */
export type IsoDate = string;
const DAY = 86_400_000;
export const isoDate = (d: Date): IsoDate => d.toISOString().slice(0, 10);
export const parseDate = (d: IsoDate): Date => new Date(`${d}T00:00:00.000Z`);
export const addDays = (d: IsoDate, days: number): IsoDate => isoDate(new Date(parseDate(d).getTime() + days * DAY));
export const diffDays = (a: IsoDate, b: IsoDate): number => Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / DAY);
export function addMonths(d: IsoDate, months: number): IsoDate {
  const base = parseDate(d);
  const target = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(base.getUTCDate(), lastDay));
  return isoDate(target);
}
/** Today's calendar date in a business time zone. */
export const todayIn = (timeZone = 'Asia/Kolkata', now = new Date()): IsoDate => new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);

export interface ScheduleRule { frequency: SubscriptionFrequency; startDate: IsoDate; endDate?: IsoDate | null; weekdays?: number[] }

export function isDeliveryDay(rule: ScheduleRule, date: IsoDate): boolean {
  if (date < rule.startDate || (rule.endDate && date > rule.endDate)) return false;
  switch (rule.frequency) {
    case 'DAILY': return true;
    case 'ALTERNATE_DAY': return diffDays(rule.startDate, date) % 2 === 0;
    case 'WEEKLY': return diffDays(rule.startDate, date) % 7 === 0;
    case 'MONTHLY': {
      const months = (Number(date.slice(0, 4)) - Number(rule.startDate.slice(0, 4))) * 12 + Number(date.slice(5, 7)) - Number(rule.startDate.slice(5, 7));
      return addMonths(rule.startDate, months) === date;
    }
    case 'CUSTOM': return (rule.weekdays ?? []).includes(parseDate(date).getUTCDay());
  }
}

/** Upcoming delivery dates with pause window, holidays and skipped dates removed. */
export function upcomingDeliveries(
  rule: ScheduleRule, from: IsoDate, count: number,
  exclude: { holidays?: Set<IsoDate>; skips?: Set<IsoDate>; pausedFrom?: IsoDate | null; pausedUntil?: IsoDate | null } = {},
): IsoDate[] {
  const out: IsoDate[] = [];
  for (let d = from, i = 0; i < 800 && out.length < count; i++, d = addDays(d, 1)) {
    if (rule.endDate && d > rule.endDate) break;
    if (!isDeliveryDay(rule, d) || exclude.holidays?.has(d) || exclude.skips?.has(d)) continue;
    if (exclude.pausedFrom && d >= exclude.pausedFrom && (!exclude.pausedUntil || d <= exclude.pausedUntil)) continue;
    out.push(d);
  }
  return out;
}

/** Evenly spread AMC visits across the contract, the last one inside the term. */
export function amcVisitDates(startDate: IsoDate, endDate: IsoDate, visits: number): IsoDate[] {
  const span = diffDays(startDate, endDate);
  return Array.from({ length: visits }, (_, i) => addDays(startDate, Math.floor((span * (i + 1)) / (visits + 1))));
}

/** Exponential backoff with a ceiling; jitter is injected so that tests are deterministic. */
export const backoffMs = (attempt: number, baseMs = 5_000, maxMs = 3_600_000, jitter = Math.random()): number =>
  Math.round(Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1)) * (0.8 + jitter * 0.4));
