import type { Page } from '@aquaflow/types';
import { connection } from 'next/server';
export { themeScript } from './theme';

/** Reads for server components: public data only, cached by Next and revalidated in the background. */
/* Pages are rendered on request, never at build time: a build without a reachable API would otherwise publish empty lists. */
const origin = (): string => (process.env.API_ORIGIN ?? 'http://localhost:4000').replace(/\/$/, '');
export async function publicGet<T>(path: string, revalidate = 60): Promise<T | null> {
  await connection();
  try {
    const res = await fetch(`${origin()}/api/v1${path}`, { headers: process.env.WEB_PROXY_KEY ? { 'x-web-key': process.env.WEB_PROXY_KEY } : undefined, next: { revalidate }, signal: AbortSignal.timeout(8_000) } as RequestInit);
    return res.ok ? ((await res.json()) as T) : null;
  } catch { return null; }
}
export const publicList = async <T>(path: string, revalidate = 60): Promise<Page<T>> => (await publicGet<Page<T>>(path, revalidate)) ?? { data: [], meta: { page: 1, pageSize: 0, total: 0, totalPages: 1 } };
