import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Controller, Get, Header, Injectable, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { CacheService } from '../core/cache.service';
import { asSystem, ctx } from '../core/context';
import { crudController } from '../core/crud';
import { safeEqual } from '../core/crypto';
import { Db, inTx } from '../core/db';
import { env } from '../core/env';
import { conflict, DomainError, found, notFound } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { requestMetrics } from '../core/interceptors';
import { JobService, WorkerService } from '../core/jobs';
import { paginate } from '../core/list';
import { PaymentService } from './payments';
import { SettlementService } from './settlements';

/** The migrations this build was made with. */
const MIGRATIONS = readdirSync(join(__dirname, '../../prisma/migrations'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);

@Injectable()
export class PlatformService {
  constructor(private readonly db: Db, readonly jobs: JobService, private readonly worker: WorkerService, private readonly cache: CacheService) {
    jobs.every(1440, 'platform.cleanup', () => this.cleanup());
  }
  /** Keeps operational tables small. Business records, ledgers and the audit log are never deleted here. */
  private async cleanup(): Promise<Record<string, number>> {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
    const [keys, sessions, jobs, outbox, tracking, codes, audit] = await Promise.all([
      this.db.idempotencyKey.deleteMany({ where: { expiresAt: { lt: new Date() } } }), this.db.userSession.deleteMany({ where: { expiresAt: { lt: ago(30) } } }),
      this.db.backgroundJob.deleteMany({ where: { status: { in: ['SUCCEEDED', 'CANCELLED'] }, completedAt: { lt: ago(14) } } }), this.db.outboxEvent.deleteMany({ where: { status: 'PROCESSED', processedAt: { lt: ago(14) } } }),
      this.db.deliveryTracking.deleteMany({ where: { recordedAt: { lt: ago(30) } } }), // location history is personal data
      this.db.otpCode.deleteMany({ where: { expiresAt: { lt: ago(1) } } }),
      // The audit trail refuses every deletion except inside a transaction that says it is the retention job.
      this.db.$transaction(async (tx) => { await tx.$executeRaw`SELECT set_config('app.retention', 'on', true)`; return tx.auditLog.deleteMany({ where: { createdAt: { lt: ago(env().AUDIT_RETENTION_DAYS) } } }); }),
    ]);
    return { idempotencyKeys: keys.count, sessions: sessions.count, jobs: jobs.count, outbox: outbox.count, tracking: tracking.count, codes: codes.count, audit: audit.count };
  }
  async queue() {
    const [states, oldest, outbox] = await Promise.all([this.db.backgroundJob.groupBy({ by: ['status'], _count: true }), this.db.backgroundJob.findFirst({ where: { status: 'PENDING', runAt: { lte: new Date() } }, orderBy: { runAt: 'asc' }, select: { runAt: true } }), this.db.outboxEvent.count({ where: { status: 'PENDING' } })]);
    return { byStatus: Object.fromEntries(states.map((s) => [s.status, s._count])), oldestDueSeconds: oldest ? Math.max(0, Math.round((Date.now() - oldest.runAt.getTime()) / 1000)) : 0, outboxPending: outbox };
  }
  async ready() {
    const started = Date.now();
    await this.db.$queryRaw`SELECT 1`;
    const databaseMs = Date.now() - started;
    // A new release must not take requests before its own migrations are there, and an empty database has none at all.
    const done = await this.db.$queryRaw<{ migration_name: string }[]>`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`.catch(() => []);
    const names = new Set(done.map((m) => m.migration_name)); const missing = MIGRATIONS.filter((m) => !names.has(m));
    return { status: missing.length ? 'migrating' : 'ok', databaseMs, workerInProcess: env().RUN_WORKER_IN_API, lastWorkerTick: this.worker.lastTickAt };
  }
  /** Prometheus text format, produced without an extra dependency. */
  async metrics(): Promise<string> {
    const http = requestMetrics(); const cache = this.cache.stats() as Record<string, any>; const q = await this.queue(); const mem = process.memoryUsage();
    const out: string[] = [];
    const gauge = (name: string, help: string, rows: [labels: string, value: number][], type = 'gauge') => { out.push(`# HELP aquaflow_${name} ${help}`, `# TYPE aquaflow_${name} ${type}`, ...rows.map(([l, x]) => `aquaflow_${name}${l && `{${l}}`} ${x}`)); };
    gauge('http_requests_total', 'Requests served by this instance', [['', http.requests]], 'counter');
    gauge('http_server_errors_total', 'Requests that ended with status 5xx', [['', http.serverErrors]], 'counter');
    gauge('http_route_requests_total', 'Requests per route', http.routes.map((r) => [`route="${r.route}"`, r.count]), 'counter');
    gauge('http_route_duration_avg_ms', 'Average duration per route', http.routes.map((r) => [`route="${r.route}"`, r.avgMs]));
    for (const k of ['hits', 'misses', 'evictions', 'staleServed', 'size']) if (typeof cache[k] === 'number') gauge(`cache_${k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`, `Common LRU cache: ${k}`, [['', cache[k]]], k === 'size' ? 'gauge' : 'counter');
    gauge('jobs', 'Background jobs by status', Object.entries(q.byStatus).map(([s, n]) => [`status="${s}"`, Number(n)]));
    gauge('jobs_oldest_due_seconds', 'Age of the oldest job that is due', [['', q.oldestDueSeconds]]);
    gauge('outbox_pending', 'Events that are not relayed yet', [['', q.outboxPending]]);
    gauge('process_resident_memory_bytes', 'Memory of this process', [['', mem.rss]]);
    gauge('process_uptime_seconds', 'Uptime of this process', [['', Math.round(process.uptime())]]);
    return out.join('\n') + '\n';
  }
}

@ApiExcludeController() @SkipThrottle() @Controller()
export class HealthController {
  constructor(private readonly platform: PlatformService) {}
  @Get('health/live') @Route({ summary: 'The process is running', public: true }) live() { return { status: 'ok', release: env().RELEASE }; }
  @Get('health/ready') @Route({ summary: 'The database answers and migrations are complete', public: true })
  async ready() { let r; try { r = await this.platform.ready(); } catch { throw new DomainError(503, 'NOT_READY', 'The database is not reachable'); } if (r.status !== 'ok') throw new DomainError(503, 'NOT_READY', 'Migrations are not complete'); return r; }
  @Get('metrics') @Header('Content-Type', 'text/plain; version=0.0.4') @Route({ summary: 'Prometheus metrics', public: true })
  metrics(@Req() req: Request) { const token = env().METRICS_TOKEN; if (!token || !safeEqual(req.header('authorization') ?? '', `Bearer ${token}`)) throw notFound('Page'); return asSystem(() => this.platform.metrics()); }
}

@ApiTags('Platform operations') @Controller('platform')
export class PlatformController {
  constructor(private readonly db: Db, private readonly platform: PlatformService, private readonly cache: CacheService, private readonly audit: AuditService, private readonly payments: PaymentService, private readonly settlements: SettlementService) {}
  @Get('status') @Route({ summary: 'Health of database, queue, cache and providers', can: ['platform.operate'] })
  async status() {
    const [ready, queue] = await Promise.all([this.platform.ready(), this.platform.queue()]);
    const e = env(); const relay = (url?: string) => (url ? 'configured' : 'development adapter (messages are recorded, not sent)');
    return { environment: e.APP_ENV, ready, queue, cache: this.cache.stats(), http: requestMetrics(), providers: { payment: this.payments.gateway.name, payout: this.settlements.gateway.name, sandbox: e.PAYMENT_PROVIDER === 'sandbox' || e.PAYOUT_PROVIDER === 'sandbox', storage: e.STORAGE_DRIVER, email: relay(e.EMAIL_WEBHOOK_URL), sms: relay(e.SMS_WEBHOOK_URL), whatsapp: relay(e.WHATSAPP_WEBHOOK_URL) } };
  }
  @Get('jobs') @Route({ summary: 'Background jobs', can: ['platform.operate'], paged: true, returns: 'BackgroundJob' }) list(@Filter() q: v.ListQuery) { return paginate(this.db.backgroundJob, q, { search: ['type', 'lastError'], filters: ['status', 'type'], sort: ['runAt', 'attempts'] }); }
  @Get('jobs/:id') @Route({ summary: 'One job with its execution log', can: ['platform.operate'], returns: 'BackgroundJob' }) async job(@Param('id', ParseUUIDPipe) id: string) { return found(await this.db.backgroundJob.findUnique({ where: { id }, include: { jobExecutionLogs: { orderBy: { createdAt: 'desc' }, take: 50 } } }), 'Job'); }
  @Post('jobs/:id/retry') @Route({ summary: 'Run a failed job again', can: ['platform.operate'], returns: 'BackgroundJob', status: 200 })
  retry(@Param('id', ParseUUIDPipe) id: string) { return inTx(this.db, async (tx) => { const { count } = await tx.backgroundJob.updateMany({ where: { id, status: { in: ['DEAD', 'CANCELLED'] } }, data: { status: 'PENDING', attempts: 0, runAt: new Date(), completedAt: null } }); if (!count) throw conflict('NOT_RETRYABLE', 'Only failed or cancelled jobs can be run again'); await this.audit.record(tx, 'Job.retry', 'BackgroundJob', id); await tx.$executeRaw`SELECT pg_notify('aquaflow_work', '')`; return tx.backgroundJob.findUnique({ where: { id } }); }); }
  @Post('jobs/:id/cancel') @Route({ summary: 'Cancel a waiting job', can: ['platform.operate'], returns: 'BackgroundJob', status: 200 })
  cancel(@Param('id', ParseUUIDPipe) id: string) { return inTx(this.db, async (tx) => { const { count } = await tx.backgroundJob.updateMany({ where: { id, status: { in: ['PENDING', 'DEAD'] } }, data: { status: 'CANCELLED', completedAt: new Date() } }); if (!count) throw conflict('NOT_CANCELLABLE', 'This job is running or finished'); await this.audit.record(tx, 'Job.cancel', 'BackgroundJob', id); return tx.backgroundJob.findUnique({ where: { id } }); }); }
  @Get('schedules') @Route({ summary: 'Recurring jobs with their last run', can: ['platform.operate'] })
  async schedules() { const last = await this.db.backgroundJob.groupBy({ by: ['type'], where: { type: { in: this.platform.jobs.recurring.map((r) => r.type) } }, _max: { completedAt: true } }); return this.platform.jobs.recurring.map((r) => ({ type: r.type, everyMinutes: r.everyMinutes, lastCompletedAt: last.find((l) => l.type === r.type)?._max.completedAt ?? null })); }
  @Post('schedules/:type/run') @Route({ summary: 'Run a recurring job now', can: ['platform.operate'], status: 202 })
  run(@Param('type') type: string) { const r = found(this.platform.jobs.recurring.find((x) => x.type === type), 'Schedule'); return inTx(this.db, async (tx) => { await this.platform.jobs.enqueue(tx, r.type, r.payload, { priority: 5, maxAttempts: 1 }); await this.audit.record(tx, 'Schedule.run', 'BackgroundJob', null, { after: { type } }); return { queued: type }; }); }
  @Post('cache/clear') @Route({ summary: 'Empty the common cache of every API instance', can: ['platform.operate'], status: 200 }) async clear() { const { CACHE_TAGS } = await import('../core/cache.service'); await this.cache.invalidate(this.db, ...CACHE_TAGS); await this.audit.record(this.db, 'Cache.clear', 'Cache', null); return { cleared: [...CACHE_TAGS] }; }
  @Post('cache/warm') @Route({ summary: 'Load common data into the cache of this instance', can: ['platform.operate'], status: 200 }) async warm() { return { warmed: await asSystem(() => this.cache.warm()) }; }
}
@ApiTags('Audit') @Controller('audit-logs')
export class AuditController {
  constructor(private readonly db: Db) {}
  @Get() @Route({ summary: 'Audit trail: my business, or the platform', can: ['audit.read'], paged: true, returns: 'AuditLog' })
  async list(@Filter() q: v.ListQuery) {
    const page = await paginate(this.db.auditLog, q, { where: ctx().mode === 'tenant' ? { tenantId: ctx().tenantId } : {}, search: ['action', 'entityType'], filters: ['entityType', 'entityId', 'actorId', 'action'] });
    const people = await asSystem(async () => this.db.user.findMany({ where: { id: { in: [...new Set(page.data.map((a) => a.actorId).filter(Boolean))] } }, select: { id: true, fullName: true } }));
    return { ...page, data: page.data.map((a) => ({ ...a, actor: people.find((p) => p.id === a.actorId)?.fullName ?? (a.actorId ? 'Deleted user' : 'System') })) };
  }
}
@ApiTags('Platform operations') @Controller('feature-flags')
export class FeatureFlagsController {
  constructor(private readonly db: Db, private readonly cache: CacheService, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'Feature flags that are switched on or off', public: true }) flags() { return this.cache.common('flags', 'all', async () => Object.fromEntries((await this.db.featureFlag.findMany()).map((f) => [f.key, f.enabled]))); }
  @Get('admin') @Route({ summary: 'Flags with descriptions', can: ['platform.operate'], returns: 'FeatureFlag' }) all() { return this.db.featureFlag.findMany({ orderBy: { key: 'asc' } }); }
  @Patch() @Route({ summary: 'Create or switch a flag', can: ['platform.operate'], body: v.featureFlag, returns: 'FeatureFlag' }) set(@Input() b: In<typeof v.featureFlag>) { return inTx(this.db, async (tx) => { const f = await tx.featureFlag.upsert({ where: { key: b.key }, create: b, update: b }); await this.audit.record(tx, 'FeatureFlag.set', 'FeatureFlag', f.id, { after: b }); await this.cache.invalidate(tx, 'flags'); return f; }); }
}
/** Settings here are not secret. Keys live in the environment of the API and are only named by secretRef. */
export const IntegrationsController = crudController({ path: 'integrations', tag: 'Platform operations', model: 'IntegrationConfig', label: 'integration', read: ['platform.operate'], write: ['platform.operate'], schema: v.integrationConfig, tenant: false, list: { search: ['provider'], filters: ['kind', 'active'] } });
