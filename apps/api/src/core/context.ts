import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Permission } from '@aquaflow/types';

/**
 * anonymous / customer / tenant / platform come from the authenticated request. `system` is used by workers and by
 * the few audited code paths where one tenant legitimately affects another (for example a bulk order).
 */
export type CtxMode = 'anonymous' | 'customer' | 'tenant' | 'platform' | 'system';
export interface Ctx { requestId: string; mode: CtxMode; ip?: string; userAgent?: string; userId?: string; sessionId?: string; tenantId?: string; customerId?: string; permissions: Set<string>; roles: string[] }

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

export function contextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', requestId);
  runWith({ requestId, mode: 'anonymous', ip: req.ip, userAgent: req.header('user-agent')?.slice(0, 300) }, () => next());
}
