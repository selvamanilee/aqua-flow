import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Permission } from '@aquaflow/types';
import { isIP } from 'node:net';
import { safeEqual } from './crypto';
import { env } from './env';
import { DomainError } from './errors';

/**
 * anonymous / customer / tenant / platform come from the authenticated request. `system` is used by workers and by
 * the few audited code paths where one tenant legitimately affects another (for example a bulk order).
 */
export type CtxMode = 'anonymous' | 'customer' | 'tenant' | 'platform' | 'system';
export interface Ctx { requestId: string; mode: CtxMode; ip?: string; webServer?: boolean; userAgent?: string; userId?: string; sessionId?: string; tenantId?: string; customerId?: string; permissions: Set<string>; roles: string[] }

const storage = new AsyncLocalStorage<Ctx>();
export const currentCtx = (): Ctx | undefined => storage.getStore();
export function ctx(): Ctx {
  const c = storage.getStore();
  if (!c) throw new Error('No request context');
  return c;
}
export const runWith = <T>(c: Partial<Ctx> & { mode: CtxMode }, fn: () => T): T => storage.run({ requestId: randomUUID(), permissions: new Set(), roles: [], ...c }, fn);
/** Keeps the acting user for the audit trail but lifts tenant scoping for exactly the enclosed work. */
export const asSystem = <T>(fn: () => T): T => { const c = currentCtx(); return runWith({ ...c, mode: 'system' }, fn); };
export const can = (permission: Permission): boolean => ctx().permissions.has(permission);

/**
 * People who use a web app reach the API through that app's own address, so the connection shows a server of the web host.
 * The web app therefore passes the address on and proves with WEB_PROXY_KEY that it is the web app. Nobody else is believed.
 * Without this, all visitors would share one rate limit. A wrong key is refused loudly, because it is a mistake in the settings.
 */
function client(req: Request): Pick<Ctx, 'ip' | 'webServer'> {
  const key = req.header('x-web-key'); const keys = env().WEB_PROXY_KEY;
  if (!key || !keys.length) return { ip: req.ip };
  if (!keys.some((k) => safeEqual(k, key))) throw new DomainError(403, 'WEB_KEY_WRONG', 'WEB_PROXY_KEY of the web app and of the API are different');
  const address = req.header('x-web-client');
  if (address === undefined) return { ip: req.ip, webServer: req.method === 'GET' }; // a page that is rendered on the web server
  return { ip: isIP(address) ? address : req.ip };
}
export function contextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', requestId);
  runWith({ requestId, mode: 'anonymous', ...client(req), userAgent: req.header('user-agent')?.slice(0, 300) }, () => next());
}
