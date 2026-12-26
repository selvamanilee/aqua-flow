import { BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { backoffMs } from '@aquaflow/shared';
import { runWith } from './context';
import { BackgroundJob, Db, inTx, OutboxEvent, Prisma, Tx } from './db';
import { env } from './env';

export type JobHandler = (payload: any, signal: AbortSignal) => Promise<unknown>;
export type EventHandler = (event: { id: string; type: string; aggregateId: string; tenantId: string | null; payload: any }) => Promise<unknown>;
interface Recurring { type: string; everyMinutes: number; payload?: object }

@Injectable()
export class JobService {
  private readonly handlers = new Map<string, JobHandler>();
  private readonly subscribers = new Map<string, Map<string, EventHandler>>();
  readonly recurring: Recurring[] = [];

  register(type: string, handler: JobHandler): void { this.handlers.set(type, handler); }
  handler(type: string): JobHandler | undefined { return this.handlers.get(type); }
  every(minutes: number, type: string, handler: JobHandler, payload?: object): void { this.register(type, handler); this.recurring.push({ type, everyMinutes: minutes, payload }); }
  /** Each subscriber becomes its own job, so one failing subscriber never re-runs the others. */
  on(eventType: string, name: string, handler: EventHandler): void {
    if (!this.subscribers.has(eventType)) this.subscribers.set(eventType, new Map());
    this.subscribers.get(eventType)!.set(name, handler);
    this.register(`event:${eventType}:${name}`, (p) => handler(p));
  }
  subscriberJobs(eventType: string): string[] { return [...(this.subscribers.get(eventType)?.keys() ?? [])].map((n) => `event:${eventType}:${n}`); }

  /** Transactional enqueue. With an idempotency key, a duplicate enqueue is a no-op. */
  async enqueue(tx: Tx | Db, type: string, payload: object = {}, o: { runAt?: Date; key?: string; maxAttempts?: number; priority?: number; timeoutMs?: number } = {}): Promise<void> {
    await tx.backgroundJob.createMany({ data: [{ type, payload: payload as Prisma.InputJsonValue, runAt: o.runAt, idempotencyKey: o.key, maxAttempts: o.maxAttempts, priority: o.priority, timeoutMs: o.timeoutMs }], skipDuplicates: true });
  }
  /** Transactional outbox: the event exists if and only if the business change committed. */
  async emit(tx: Tx, type: string, aggregateType: string, aggregateId: string, payload: object = {}, tenantId?: string | null): Promise<void> {
    await tx.outboxEvent.create({ data: { type, aggregateType, aggregateId, payload: payload as Prisma.InputJsonValue, tenantId } });
  }
}

@Injectable()
export class WorkerService implements BeforeApplicationShutdown {
  private readonly log = new Logger('Worker');
  readonly id = `${hostname()}:${process.pid}:${randomUUID().slice(0, 6)}`;
  private running = false;
  private wake: (() => void) | null = null;
  private readonly sleeping = new Set<() => void>();
  private loops: Promise<void>[] = [];
  lastTickAt: Date | null = null;
  constructor(private readonly db: Db, private readonly jobs: JobService) {}

  start(concurrency = env().WORKER_CONCURRENCY): void {
    if (this.running) return;
    this.running = true;
    this.log.log(`Worker ${this.id} started with ${concurrency} slots and ${this.jobs.recurring.length} schedules`);
    for (let i = 0; i < concurrency; i++) this.loops.push(this.loop(i === 0));
  }
  /** Called when PostgreSQL announces new work. */
  poke(): void { this.wake?.(); }
  /** "Before": running jobs still need the database, which closes in onApplicationShutdown. */
  async beforeApplicationShutdown(): Promise<void> { this.running = false; for (const wake of this.sleeping) wake(); await Promise.allSettled(this.loops); }

  private async loop(leader: boolean): Promise<void> {
    while (this.running) {
      let worked = false;
      try {
        if (leader) { await this.schedule(); worked = (await this.relayOutbox()) > 0; this.lastTickAt = new Date(); }
        worked = (await this.runNext()) || worked;
      } catch (error) { this.log.error(`Worker loop: ${error}`); }
      if (!worked && this.running) await new Promise<void>((resolve) => {
        const wake = () => { clearTimeout(t); this.sleeping.delete(wake); resolve(); };
        const t = setTimeout(wake, env().WORKER_POLL_MS * (leader ? 1 : 1.3)); this.sleeping.add(wake); if (leader) this.wake = wake;
      });
    }
  }
  /** Safe with many workers: the time bucket is part of a unique idempotency key. */
  async schedule(now = new Date()): Promise<void> {
    for (const r of this.jobs.recurring) {
      const bucket = Math.floor(now.getTime() / (r.everyMinutes * 60_000));
      await this.jobs.enqueue(this.db, r.type, r.payload, { key: `cron:${r.type}:${bucket}`, maxAttempts: 3 });
    }
  }
  /** Turns committed events into one job per subscriber, atomically. */
  async relayOutbox(limit = 100): Promise<number> {
    return inTx(this.db, async (tx) => {
      const events = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM outbox_events WHERE status = 'PENDING' AND available_at <= now() ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
      if (!events.length) return 0;
      const rows: OutboxEvent[] = await tx.outboxEvent.findMany({ where: { id: { in: events.map((e) => e.id) } }, orderBy: { createdAt: 'asc' } });
      for (const e of rows) for (const type of this.jobs.subscriberJobs(e.type)) await this.jobs.enqueue(tx, type, { id: e.id, type: e.type, aggregateId: e.aggregateId, tenantId: e.tenantId, payload: e.payload }, { key: `${e.id}:${type}`, priority: 5 });
      await tx.outboxEvent.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: 'PROCESSED', processedAt: new Date() } });
      return rows.length;
    });
  }
  async runNext(): Promise<boolean> {
    const claimed = await this.db.$queryRaw<{ id: string }[]>`
      UPDATE background_jobs SET status = 'RUNNING', attempts = attempts + 1, locked_by = ${this.id}, locked_until = now() + (timeout_ms + 30000) * interval '1 millisecond', updated_at = now()
      WHERE id = (SELECT id FROM background_jobs WHERE (status = 'PENDING' AND run_at <= now()) OR (status = 'RUNNING' AND locked_until < now()) ORDER BY priority DESC, run_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id`;
    if (!claimed.length) return false;
    await this.execute(await this.db.backgroundJob.findUniqueOrThrow({ where: { id: claimed[0].id } }));
    return true;
  }
  private async execute(job: BackgroundJob): Promise<void> {
    const started = Date.now();
    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    let error: string | null = null;
    try {
      const handler = this.jobs.handler(job.type);
      if (!handler) throw new Error(`No handler for ${job.type}`);
      if (job.attempts > job.maxAttempts) throw new Error('The worker stopped repeatedly while running this job');
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => { abort.abort(); reject(new Error(`Timed out after ${job.timeoutMs} ms`)); }, job.timeoutMs); });
      await Promise.race([runWith({ mode: 'system', requestId: `job-${job.id}` }, () => handler(job.payload, abort.signal)), timeout]);
    } catch (e: any) { error = String(e?.message ?? e).slice(0, 2000); } finally { clearTimeout(timer); }
    const dead = error !== null && job.attempts >= job.maxAttempts;
    // Only the current lock holder may record the outcome.
    await this.db.$transaction([
      this.db.backgroundJob.updateMany({ where: { id: job.id, lockedBy: this.id, attempts: job.attempts }, data: { status: error === null ? 'SUCCEEDED' : dead ? 'DEAD' : 'PENDING', lastError: error, lockedBy: null, lockedUntil: null, completedAt: error === null || dead ? new Date() : null, ...(error !== null && !dead && { runAt: new Date(Date.now() + backoffMs(job.attempts)) }) } }),
      this.db.jobExecutionLog.create({ data: { jobId: job.id, attempt: job.attempts, workerId: this.id, succeeded: error === null, durationMs: Date.now() - started, error } }),
    ]);
    if (error) this.log[dead ? 'error' : 'warn'](`Job ${job.type} attempt ${job.attempts}/${job.maxAttempts} failed: ${error}`);
  }
  private catchingUp: Promise<void> | null = null;
  private again = false;
  /** Without a standing worker: called after requests. Calls that arrive while it runs share one more round. */
  catchUp(): Promise<void> {
    if (this.catchingUp) { this.again = true; return this.catchingUp; }
    return (this.catchingUp = (async () => {
      try {
        do {
          this.again = false;
          if (Date.now() - (this.lastTickAt?.getTime() ?? 0) > 60_000) { this.lastTickAt = new Date(); await this.schedule(); }
          await this.drain();
        } while (this.again);
      } catch (error) { this.log.error(`Catching up: ${error}`); } finally { this.catchingUp = null; }
    })());
  }
  /** Runs everything that is due now. Used by tests and by the admin "run now" action. */
  async drain(max = 500): Promise<number> {
    let n = 0;
    while (n < max) { const relayed = await this.relayOutbox(); const ran = await this.runNext(); if (!relayed && !ran) break; if (ran) n++; }
    return n;
  }
}
