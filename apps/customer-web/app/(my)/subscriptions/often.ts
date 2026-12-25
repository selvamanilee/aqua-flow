export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TEXT: Record<string, string> = { DAILY: 'Every day', ALTERNATE_DAY: 'Every second day', WEEKLY: 'Every week', MONTHLY: 'Every month' };
/** How often water comes, the way people say it. */
export const often = (s: { frequency: string; weekdays?: number[] }): string => (s.frequency === 'CUSTOM' && s.weekdays?.length ? [...s.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAYS[d]).join(', ') : TEXT[s.frequency] ?? s.frequency);
export const dayAfter = (n = 1): string => new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
