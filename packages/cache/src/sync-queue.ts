import type { KeyValueStore } from './store';
import { CacheIdentity, namespaceOf } from './user-cache';

export type SyncStatus = 'PENDING' | 'SYNCING' | 'CONFLICT' | 'FAILED';
export interface SyncAction {
  id: string; label: string; method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'; path: string; body?: unknown; idempotencyKey: string;
  createdAt: number; attempts: number; nextAttemptAt: number; status: SyncStatus; lastError?: string;
  /** A picture that is uploaded first; the id of the stored file then goes into `body[field]`. */
  attachment?: SyncAttachment;
}
export interface SyncAttachment { uri: string; name: string; type: string; purpose: string; field: string }
export interface SyncResponse { status: number; message?: string; body?: unknown }
export type SyncSender = (action: SyncAction) => Promise<SyncResponse>;
export interface FlushResult { synced: SyncAction[]; conflicts: SyncAction[]; remaining: number }

/** Only these operations may be queued offline. Orders, payments and payouts always need a live server answer. */
export const OFFLINE_ALLOWED: RegExp[] = [
  /^\/carts\//, /^\/users\/me$/, /^\/customers\/me\/addresses/, /^\/customers\/me\/wishlist/, /^\/deliveries\/[^/]+\/(accept|start|complete|fail|tracking)$/,
  /^\/service-assignments\/[^/]+\/(accept|decline)$/, /^\/service-visits(\/[^/]+\/diagnosis)?$/, /^\/service-tickets\/[^/]+\/photos$/, /^\/work-orders(\/[^/]+\/(parts|complete))?$/, /^\/support\//, /^\/notifications\//,
];
export const isOfflineAllowed = (path: string): boolean => OFFLINE_ALLOWED.some((r) => r.test(path));

const uuid = (): string =>
  globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

/**
 * Durable, ordered outbox on the device. An action is "confirmed" only after the server accepts it; the idempotency key
 * makes replays after a lost response safe. Conflicts (4xx) stop there and wait for the user instead of being retried blindly.
 */
export class SyncQueue {
  private readonly ns: string;
  private flushing: Promise<FlushResult> | null = null;
  private lastSequence = 0;
  constructor(private readonly store: KeyValueStore, identity: CacheIdentity, private readonly now: () => number = Date.now, private readonly maxAttempts = 8) {
    this.ns = namespaceOf(identity) + 'q:';
  }

  async enqueue(input: Pick<SyncAction, 'label' | 'method' | 'path' | 'body' | 'attachment'> & { idempotencyKey?: string }): Promise<SyncAction> {
    if (!isOfflineAllowed(input.path)) throw new Error(`"${input.label}" needs an internet connection`);
    this.lastSequence = Math.max(this.now(), this.lastSequence + 1);
    const action: SyncAction = {
      id: `${String(this.lastSequence).padStart(15, '0')}-${uuid().slice(0, 8)}`, label: input.label, method: input.method, path: input.path, body: input.body, ...(input.attachment && { attachment: input.attachment }),
      idempotencyKey: input.idempotencyKey ?? uuid(), createdAt: this.now(), attempts: 0, nextAttemptAt: 0, status: 'PENDING',
    };
    await this.save(action);
    return action;
  }
  async list(): Promise<SyncAction[]> { return (await this.store.entries<SyncAction>(this.ns)).map(([, a]) => a); }
  discard(id: string): Promise<void> { return this.store.delete(this.ns + id); }
  async retry(id: string): Promise<void> {
    const action = await this.store.get<SyncAction>(this.ns + id);
    if (action) await this.save({ ...action, status: 'PENDING', attempts: 0, nextAttemptAt: 0, lastError: undefined });
  }
  /** Concurrent callers share one flush, so an action is never sent twice in parallel. `now` skips the waiting time, e.g. when the network just came back. */
  flush(send: SyncSender, options: { now?: boolean } = {}): Promise<FlushResult> { return (this.flushing ??= this.run(send, !!options.now).finally(() => { this.flushing = null; })); }

  private async run(send: SyncSender, now: boolean): Promise<FlushResult> {
    const synced: SyncAction[] = [];
    const conflicts: SyncAction[] = [];
    for (const action of await this.list()) {
      if (action.status === 'CONFLICT' || action.status === 'FAILED') continue;
      if (!now && action.nextAttemptAt > this.now()) break;
      await this.save({ ...action, status: 'SYNCING' });
      let response: SyncResponse;
      try { response = await send(action); } catch (error) { response = { status: 0, message: error instanceof Error ? error.message : 'Network unavailable' }; }
      if (response.status >= 200 && response.status < 300) { await this.discard(action.id); synced.push(action); continue; }
      // Having no network says nothing about the action. Only answers from the server count, so a day without signal loses nothing.
      const attempts = action.attempts + (response.status === 0 ? 0 : 1);
      const transient = response.status === 0 || response.status === 401 || response.status === 408 || response.status === 429 || response.status >= 500;
      if (!transient) {
        const conflict: SyncAction = { ...action, attempts, status: 'CONFLICT', lastError: response.message ?? `Rejected (${response.status})` };
        await this.save(conflict); conflicts.push(conflict); continue;
      }
      await this.save({ ...action, attempts, status: attempts >= this.maxAttempts ? 'FAILED' : 'PENDING', nextAttemptAt: this.now() + Math.min(300_000, 2_000 * 2 ** Math.max(0, attempts - 1)), lastError: response.message ?? 'Server unavailable' });
      break; // keep order: later actions may depend on this one
    }
    return { synced, conflicts, remaining: (await this.list()).length };
  }
  private save(action: SyncAction): Promise<void> { return this.store.set(this.ns + action.id, action); }
}
