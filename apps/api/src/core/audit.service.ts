import { Injectable } from '@nestjs/common';
import { currentCtx } from './context';
import { Tx } from './db';

const HIDDEN = /password|token|secret|accountNumber|otp|hash/i;
const clean = (v: any): any => (v === undefined || v === null ? undefined : JSON.parse(JSON.stringify(v, (k, x) => (HIDDEN.test(k) ? undefined : x))));

@Injectable()
export class AuditService {
  /** Written in the caller's transaction, so an action and its audit record commit or roll back together. */
  async record(tx: Tx, action: string, entityType: string, entityId: string | null, change: { before?: unknown; after?: unknown; tenantId?: string | null } = {}): Promise<void> {
    const c = currentCtx();
    await tx.auditLog.create({ data: { action, entityType, entityId, before: clean(change.before), after: clean(change.after), actorId: c?.userId, tenantId: c?.mode === 'tenant' ? c.tenantId : (change.tenantId ?? c?.tenantId), ip: c?.ip, requestId: c?.requestId } });
  }
}
