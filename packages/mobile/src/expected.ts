import type { SyncAction } from '@aquaflow/cache';

/**
 * What a record will look like once the server has accepted the steps that still wait on this phone. The screens use it to offer the
 * next step without a network. They always say that the step is not confirmed yet.
 */
export interface Expected<T> { status: string; waiting: boolean; problem?: SyncAction; extra: T }
export interface LocalAction extends SyncAction { /** Set when the server accepted the action but the screen has not been read again since. */ syncedAt?: number }
const rejected = (a: SyncAction): boolean => a.status === 'CONFLICT' || a.status === 'FAILED';

const DELIVERY: Record<string, string> = { accept: 'ACCEPTED', start: 'OUT_FOR_DELIVERY', complete: 'DELIVERED', fail: 'FAILED' };
export function expectedDelivery(d: { id: string; status: string }, actions: readonly LocalAction[]): Expected<null> {
  let status = d.status; let waiting = false; let problem: SyncAction | undefined;
  for (const a of actions) {
    const m = /^\/deliveries\/([^/]+)\/(\w+)$/.exec(a.path); if (!m || m[1] !== d.id || !DELIVERY[m[2]]) continue;
    if (rejected(a)) { problem ??= a; continue; }
    status = DELIVERY[m[2]]; if (!a.syncedAt) waiting = true;
  }
  return { status, waiting, problem, extra: null };
}

export interface JobExtra { visitId?: string; workId?: string; photos: { kind: string; uri: string }[]; parts: { variantId: string; quantity: number }[]; accepted: boolean }
interface Job { id: string; status: string; assignmentId?: string; assignmentStatus?: string; visitId?: string; workId?: string }
export function expectedJob(j: Job, actions: readonly LocalAction[]): Expected<JobExtra> {
  let status = j.status; let waiting = false; let problem: SyncAction | undefined;
  const extra: JobExtra = { visitId: j.visitId, workId: j.workId, photos: [], parts: [], accepted: j.assignmentStatus !== 'ASSIGNED' };
  for (const a of actions) {
    const body = (a.body ?? {}) as Record<string, any>; const p = a.path.split('/').slice(1); let step: (() => void) | undefined;
    if (p[0] === 'service-assignments' && p[1] === j.assignmentId && p[2] === 'accept') step = () => { extra.accepted = true; };
    else if (p[0] === 'service-visits' && !p[1] && body.assignmentId === j.assignmentId) step = () => { status = 'ON_SITE'; extra.accepted = true; extra.visitId = body.id; };
    else if (p[0] === 'service-visits' && p[1] && p[1] === extra.visitId) step = () => { status = 'DIAGNOSED'; };
    else if (p[0] === 'service-tickets' && p[1] === j.id && p[2] === 'photos') step = () => { if (a.attachment) extra.photos.push({ kind: body.kind, uri: a.attachment.uri }); };
    else if (p[0] === 'work-orders' && !p[1] && body.ticketId === j.id) step = () => { status = 'WORK_IN_PROGRESS'; extra.workId = body.id; };
    else if (p[0] === 'work-orders' && p[1] && p[1] === extra.workId) step = p[2] === 'parts' ? () => { extra.parts.push({ variantId: body.variantId, quantity: body.quantity }); } : () => { status = 'COMPLETED'; };
    if (!step) continue;
    if (rejected(a)) { problem ??= a; continue; }
    step(); if (!a.syncedAt) waiting = true;
  }
  return { status, waiting, problem, extra };
}
