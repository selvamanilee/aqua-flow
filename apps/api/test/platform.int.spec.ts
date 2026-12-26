import { createApp, openApi } from '../src/bootstrap';
import { CacheService } from '../src/core/cache.service';
import { Db } from '../src/core/db';
import { env } from '../src/core/env';
import { JobService, WorkerService } from '../src/core/jobs';
import { REPORT_TYPES, ROLES } from '@aquaflow/types';
import type { Actor } from '../src/seed/client';
import { bottle, business, customer, fails, filter, Harness, jar, start, unique } from './harness';

let h: Harness; const actors: Record<string, Actor> = {};
beforeAll(async () => {
  h = await start();
  const maker = await h.world.business(business('MANUFACTURER', 'Maker'), [jar(), bottle()]); const ro = await h.world.business(business('RO_SERVICE_PROVIDER', 'Pure'), [filter()]);
  const rider = await h.world.deliveryPartner(maker.owner, 'Rider', unique().phone); const tech = await h.world.technician(ro.owner, 'Tech', unique().phone); const c = await customer(h);
  const order = await h.world.order(c, [[maker.products[0].variantId, 2]]);
  await h.world.deliver(maker.owner, c.actor, order, order.vendorOrders[0].id, rider);
  const s = await h.world.service(ro.owner, { category: 'ro-installation', name: 'Installation', type: 'INSTALLATION', price: '500' });
  const b = await h.world.book(c, s.id); await h.world.doJob(ro.owner, c.actor, b.id, tech, ro.products[0].variantId);
  await c.actor.post('support/tickets', { subject: 'Invoice copy', category: 'ORDER', message: 'Please send it', orderId: order.id });
  const dispute = await c.actor.post('support/disputes', { vendorOrderId: order.vendorOrders[0].id, reason: 'QUALITY', description: 'Seal was open', claimedAmount: '50' });
  await c.actor.post(`support/disputes/${dispute.id}/evidence`, { note: 'See photo' });
  await h.admin.post('settlement-runs', { beneficiaryType: 'VENDOR' });
  Object.assign(actors, { admin: h.admin, maker: maker.owner, ro: ro.owner, rider: rider.actor, tech: tech.actor, customer: c.actor });
});
afterAll(async () => { await h.close(); });

describe('Every read endpoint', () => {
  it('answers without a server error for every kind of user, as a list, with a search, and for one record', async () => {
    const paths = Object.entries(openApi(h.app).paths).filter(([, m]) => m.get).map(([p, m]) => ({ path: p.replace('/api/v1/', ''), paged: JSON.stringify(m.get!.parameters ?? []).includes('"pageSize"') }));
    const problems: string[] = []; const seen = new Set<string>(); let calls = 0;
    const visit = async (name: string, url: string) => {
      calls++;
      const res = await actors[name].raw('GET', url, undefined, {});
      if (res.status >= 500) problems.push(`${name} GET ${url} -> ${res.status}`);
      if (res.ok) seen.add(url.split('?')[0]);
      return res.ok && res.headers.get('content-type')?.includes('json') ? res.json() : null;
    };
    for (const name of Object.keys(actors)) {
      const ids = new Map<string, string>();
      for (const { path, paged } of paths.filter((p) => !p.path.includes('{') && p.path !== 'files/raw')) {
        const body: any = await visit(name, path);
        const rows = Array.isArray(body) ? body : body?.data;
        if (rows?.[0]?.id) ids.set(path, rows[0].id);
        if (paged && body) { await visit(name, `${path}?q=zz9&sort=-createdAt&from=2026-01-01&to=2027-12-31&filter_status=ACTIVE`); }
      }
      for (const { path } of paths.filter((p) => /^[^{]+\/\{id\}(\/[\w.-]+)?$/.test(p.path))) { const id = ids.get(path.split('/{id}')[0]); if (id) await visit(name, path.replace('{id}', id)); }
    }
    expect(problems).toEqual([]);
    expect(calls).toBeGreaterThan(500);
    // Every list is readable by at least one of these people, so the sweep really exercised it.
    expect(paths.filter((p) => !p.path.includes('{') && p.path !== 'files/raw' && !seen.has(p.path)).map((p) => p.path)).toEqual([]);
  });
  it('runs every report and exports it', async () => {
    for (const type of REPORT_TYPES) for (const group of ['day', 'month', 'product', 'vendor']) {
      const r = await h.admin.get(`reports/${type}?group=${group}`);
      expect(r.columns.length).toBeGreaterThan(3);
      const csv = await h.admin.raw('GET', `reports/${type}?group=${group}&format=csv`);
      expect(csv.headers.get('content-disposition')).toContain('.csv');
      expect((await csv.text()).split('\n')[0]).toContain(r.columns[0].label);
    }
    const mine = await actors.maker.get('reports/sales?group=product');
    expect(mine.totals).toMatchObject({ units: 2, net_sales: '100.00' });
    expect((await actors.ro.get('reports/sales')).rows).toEqual([]);
    await fails(actors.rider.get('reports/sales'), 403);
  });
  it('gives every role a dashboard', async () => {
    for (const r of ROLES.filter((x) => x.scope === 'PLATFORM')) { const u = unique(); const a = await h.world.platformUser(r.name, u.email, u.phone, r.code); expect((await a.get('dashboard')).kpis.length).toBeGreaterThan(0); }
    for (const [name, a] of Object.entries(actors)) expect({ name, n: (await a.get('dashboard')).kpis.length > 0 }).toEqual({ name, n: true });
  });
});

describe('Operations', () => {
  it('reports health and metrics', async () => {
    expect((await h.world.anon().raw('GET', '/health/live')).status).toBe(200);
    expect(await h.world.anon().get('/health/ready')).toMatchObject({ status: 'ok' });
    expect((await h.world.anon().raw('GET', '/metrics')).status).toBe(404);
    const m = await (await h.world.anon().raw('GET', '/metrics', undefined, { Authorization: 'Bearer metrics-token-for-tests' })).text();
    expect(m).toMatch(/aquaflow_http_requests_total \d+/); expect(m).toContain('aquaflow_cache_hits');
  });
  it('retries a failing job with backoff, buries it and lets an operator run it again', async () => {
    let fail = true; let runs = 0;
    h.app.get((await import('../src/core/jobs')).JobService).register('test.flaky', async () => { runs++; if (fail) throw new Error('boom'); });
    const job = await h.system(() => h.db.backgroundJob.create({ data: { type: 'test.flaky', payload: {}, maxAttempts: 2 } }));
    await h.drain();
    let row = await h.admin.get(`platform/jobs/${job.id}`);
    expect(row).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'boom' });
    expect(new Date(row.runAt).getTime()).toBeGreaterThan(Date.now());
    await h.system(() => h.db.backgroundJob.update({ where: { id: job.id }, data: { runAt: new Date() } })); await h.drain();
    row = await h.admin.get(`platform/jobs/${job.id}`);
    expect(row.status).toBe('DEAD'); expect(row.jobExecutionLogs).toHaveLength(2);
    fail = false; await h.admin.post(`platform/jobs/${job.id}/retry`); await h.drain();
    expect((await h.admin.get(`platform/jobs/${job.id}`)).status).toBe('SUCCEEDED'); expect(runs).toBe(3);
  });
  it('finishes the running job before it stops, and then really stops', async () => {
    const e = env(); const { DATABASE_URL } = e; const named = new URL(DATABASE_URL); named.searchParams.set('application_name', 'stop-test'); e.DATABASE_URL = named.href; // to recognise its connections
    const app = await createApp({ logger: false }); await app.init(); e.DATABASE_URL = DATABASE_URL; const connections = async () => (await h.db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = 'stop-test'`)[0].n;
    const jobs = app.get(JobService); const db = app.get<Db>(Db); jobs.recurring.length = 0;
    let begun: () => void; const running = new Promise<void>((r) => { begun = r; });
    // The job still needs the database after the order to stop has arrived.
    jobs.register('test.slow', async () => { begun(); await new Promise((r) => setTimeout(r, 400)); await db.backgroundJob.count(); });
    await h.system(() => jobs.enqueue(h.db, 'test.slow', {}, { key: 'stop-test', priority: 100 })); app.get(WorkerService).start(); await running; expect(await connections()).toBeGreaterThan(0);
    const from = Date.now(); await app.close(); expect(Date.now() - from).toBeLessThan(4000); // sleeping loops wake up, they do not wait for their next turn
    const job = await h.system(() => h.db.backgroundJob.findFirstOrThrow({ where: { type: 'test.slow' } })); expect(job).toMatchObject({ status: 'SUCCEEDED', attempts: 1, lockedBy: null });
    // A connection that is opened again after the end would keep the process alive.
    await new Promise((r) => setTimeout(r, 200)); expect(await connections()).toBe(0);
  });
  it('serves common data from memory and refreshes it when it changes', async () => {
    const cache = h.app.get(CacheService); const stats = () => (cache.stats() as any);
    const anon = h.world.anon(); await anon.get('categories'); const hits = stats().hits;
    await anon.get('categories'); expect(stats().hits).toBeGreaterThan(hits);
    const created = await h.admin.post('admin/categories', { name: 'Event supplies', slug: `event-${unique().id}`, kind: 'ACCESSORY' });
    await new Promise((r) => setTimeout(r, 300));
    expect((await anon.get('categories')).some((c: any) => c.id === created.id)).toBe(true);
    // Nothing personal may ever reach the shared cache.
    const keys = JSON.stringify([...((cache as any).lru?.keys?.() ?? [])]);
    expect(keys).not.toMatch(/order|cart|payment|wallet|token|user/i);
  });
  it('keeps the audit trail unchangeable', async () => {
    const row = await h.system(() => h.db.auditLog.findFirstOrThrow());
    await expect(h.system(() => h.db.auditLog.update({ where: { id: row.id }, data: { action: 'x' } }))).rejects.toThrow();
    await expect(h.system(() => h.db.auditLog.delete({ where: { id: row.id } }))).rejects.toThrow();
  });
  it('lets only the retention job remove audit records, and only old ones', async () => {
    const [old, recent] = await h.system(async () => [
      await h.db.auditLog.create({ data: { action: 'Old.record', entityType: 'Test', createdAt: new Date('2010-01-01') } }), await h.db.auditLog.create({ data: { action: 'New.record', entityType: 'Test' } })]);
    await h.system(() => h.db.backgroundJob.create({ data: { type: 'platform.cleanup', payload: {} } }));
    await h.drain();
    expect(await h.system(() => h.db.auditLog.count({ where: { id: old.id } }))).toBe(0);
    expect(await h.system(() => h.db.auditLog.count({ where: { id: recent.id } }))).toBe(1);
    await expect(h.system(() => h.db.auditLog.delete({ where: { id: recent.id } }))).rejects.toThrow();
  });
  it('resolves a dispute with a refund charged to the vendor', async () => {
    const d = (await h.admin.get('support/disputes')).data[0];
    await fails(actors.maker.post(`support/disputes/${d.id}/resolve`, { outcome: 'NO_ACTION', resolution: 'x' }), 403);
    await h.admin.post(`support/disputes/${d.id}/review`);
    await h.admin.post(`support/disputes/${d.id}/resolve`, { outcome: 'REFUND', refundAmount: '50', resolution: 'Seal defect confirmed' });
    await h.drain();
    expect((await actors.customer.get('refunds')).data[0]).toMatchObject({ amount: '50.00', status: 'SUCCEEDED' });
    expect((await actors.maker.get('settlements/ledger')).data.map((e: any) => e.entryType)).toContain('REFUND');
  });
  it('hides internal support notes from the customer', async () => {
    const t = (await h.admin.get('support/tickets')).data[0];
    await h.admin.post(`support/tickets/${t.id}/messages`, { body: 'Internal: check the batch', internal: true });
    await h.admin.post(`support/tickets/${t.id}/messages`, { body: 'We have sent it by email' });
    const seen = await actors.customer.get(`support/tickets/${t.id}`);
    expect(seen.supportMessages.map((m: any) => m.body)).toEqual(['Please send it', 'We have sent it by email']);
    expect(seen.status).toBe('WAITING_CUSTOMER');
  });
});

describe('Without a standing worker', () => {
  it('runs everything that is due after a request, also what arrives in the meantime', async () => {
    const jobs = h.app.get(JobService); const seen: string[] = [];
    jobs.register('test.first', async () => { seen.push('first'); await jobs.enqueue(h.db, 'test.second'); void h.worker.catchUp(); }); jobs.register('test.second', async () => { seen.push('second'); });
    await h.system(() => jobs.enqueue(h.db, 'test.first'));
    await Promise.all([h.worker.catchUp(), h.worker.catchUp()]);
    expect(seen).toEqual(['first', 'second']);
    expect(Date.now() - h.worker.lastTickAt!.getTime()).toBeLessThan(60_000);
  });
});
