import type { ReactNode } from 'react';

export { inr, rupees, number, date, sayDates, shortDate, dateTime, ago, label, slot } from '@aquaflow/shared';
export const get = (row: any, path: string): any => path.split('.').reduce((o, k) => (o === null || o === undefined ? o : o[k]), row);
export const setPath = (obj: any, path: string, value: unknown): any => { const [head, ...rest] = path.split('.'); const base = Array.isArray(obj) ? [...obj] : { ...(obj ?? {}) }; (base as any)[head] = rest.length ? setPath((base as any)[head], rest.join('.'), value) : value; return base; };
export const join = (...parts: ReactNode[]): string => parts.filter((p) => p !== null && p !== undefined && p !== '' && p !== false).join(', ');
/** Public pictures come from the CDN address when there is one, otherwise through the API. */
export const imageSrc = (i: { url?: string | null; fileId?: string | null } | null | undefined): string | null => (i ? i.url ?? (i.fileId ? `/api/v1/files/${i.fileId}/public` : null) : null);
export const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');
