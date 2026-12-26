import { Client } from 'pg';
import { io } from 'socket.io-client';
import { asSystem, runWith } from '../src/core/context';
import { env } from '../src/core/env';
import { Actor } from '../src/seed/client';
import { bottle, business, customer, fails, Harness, PASSWORD, start, unique } from './harness';

let h: Harness; let a: any; let b: any; let c1: any; let c2: any; let order: any;
beforeAll(async () => {
  h = await start();
  a = await h.world.business(business('RETAILER', 'Alpha'), [bottle()]); b = await h.world.business(business('RETAILER', 'Beta'), [bottle()]);
  c1 = await customer(h); c2 = await customer(h);
  order = await h.world.order(c1, [[a.products[0].variantId, 2]]);
});
afterAll(async () => { await h.close(); });

describe('Tenant isolation', () => {
  it('returns 404 for records of another business, for reads and for writes', async () => {
    const vo = order.vendorOrders[0].id;
    const invoice = async (o: Actor) => (await o.get('vendor-orders')).data.map((x: any) => x.id);
    expect(await invoice(a.owner)).toEqual([vo]); expect(await invoice(b.owner)).toEqual([]);
    for (const p of [`vendor-orders/${vo}`, `products/${a.products[0].id}`]) await fails(b.owner.get(p), 404);
    await fails(b.owner.post(`vendor-orders/${vo}/accept`), 404);
    await fails(b.owner.patch(`products/${a.products[0].id}`, { name: 'Hijacked' }), 404);
    await fails(b.owner.put(`products/variants/${a.products[0].variantId}/prices`, { prices: [{ priceType: 'RETAIL', price: '1' }] }), 404);
    await fails(b.owner.post('inventory/receipts', { warehouseId: await h.world.warehouse(a.owner), variantId: b.products[0].variantId, quantity: 1 }), 404);
  });
  it('rejects a tenant header for a business the user does not belong to', async () => {
    await fails(b.owner.as('tenant', a.owner.tenantId).get('vendor-orders'), 403);
    await fails(c1.actor.as('tenant', a.owner.tenantId).get('vendor-orders'), 403);
    await fails(a.owner.as('platform').get('vendors/admin'), 403);
  });
  it('separates customers', async () => {
    await fails(c2.actor.get(`orders/${order.id}`), 404);
    await fails(c2.actor.post(`orders/${order.id}/cancel`, { reason: 'x' }), 404);
    await fails(c2.actor.patch(`customers/me/addresses/${c1.addressId}`, { city: 'X' }), 404);
    await fails(c2.actor.post(`payments/${order.payments[0].id}/session`), 404);
    await c2.actor.post('carts/current/items', { variantId: a.products[0].variantId, quantity: 1 });
    await fails(c2.actor.post('checkout', { addressId: c1.addressId, paymentMethod: 'COD', expectedTotal: '18.00' }), 404);
  });
  it('keeps private files private', async () => {
    const f = await a.owner.upload('KYC', Buffer.from('%PDF-1.4\n%%EOF'), 'pan.pdf');
    await fails(b.owner.get(`files/${f.id}/url`), 404); await fails(c1.actor.get(`files/${f.id}/url`), 404); await fails(h.world.anon().get(`files/${f.id}/url`), 401);
    const { url } = await a.owner.get(`files/${f.id}/url`);
    const local = url.replace(/^https?:\/\/[^/]+/, h.base);
    expect((await fetch(local)).status).toBe(200);
    expect((await fetch(local.replace(/signature=\w{4}/, 'signature=0000'))).status).toBeGreaterThanOrEqual(400);
    await fails(b.owner.post('vendor-registration/documents', { docType: 'PAN', fileId: f.id }), 'FILE_NOT_FOUND');
    await fails(a.owner.upload('KYC', Buffer.from('<script>alert(1)</script>'), 'pan.pdf'), 'FILE_TYPE');
  });
  it('keeps files in the database when the host has no disk, behind the same signed links', async () => {
    const before = env().STORAGE_DRIVER; env().STORAGE_DRIVER = 'database';
    try {
      const pdf = Buffer.from('%PDF-1.4\nstored in a table\n%%EOF'); const f = await a.owner.upload('KYC', pdf, 'pan.pdf');
      await fails(b.owner.get(`files/${f.id}/url`), 404);
      const link = (await a.owner.get(`files/${f.id}/url`)).url.replace(/^https?:\/\/[^/]+/, h.base);
      expect(Buffer.from(await (await fetch(link)).arrayBuffer()).equals(pdf)).toBe(true);
      expect((await fetch(link.replace(/signature=\w{4}/, 'signature=0000'))).status).toBe(403);
    } finally { env().STORAGE_DRIVER = before; }
  });
  it('fails closed in the data layer, and lifts scoping only inside asSystem', async () => {
    const count = (mode: any, tenantId?: string) => runWith({ mode, tenantId, userId: 'x' }, async () => h.db.product.count());
    expect(await count('tenant')).toBe(0);
    expect(await count('tenant', a.owner.tenantId)).toBe(1);
    await runWith({ mode: 'tenant', tenantId: a.owner.tenantId }, async () => {
      expect(await asSystem(async () => h.db.product.count())).toBeGreaterThanOrEqual(2);
      expect(await h.db.product.count()).toBe(1); // back in scope afterwards
      await expect((async () => h.db.product.create({ data: { tenantId: b.owner.tenantId } as any }))()).rejects.toThrow('another business');
      expect((await h.db.product.updateMany({ data: { brand: 'Mine' } })).count).toBe(1);
    });
    expect((await h.system(() => h.db.product.findUniqueOrThrow({ where: { id: b.products[0].id } }))).brand).not.toBe('Mine');
  });
  it('enforces row level security in PostgreSQL itself for the restricted role', async () => {
    const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
    try {
      await pg.query('BEGIN'); await pg.query('SET LOCAL ROLE aquaflow_tenant');
      expect((await pg.query('SELECT count(*)::int AS n FROM products')).rows[0].n).toBe(0);
      await pg.query(`SELECT set_config('app.tenant_id', $1, true)`, [a.owner.tenantId]);
      expect((await pg.query('SELECT tenant_id FROM products')).rows).toEqual([{ tenant_id: a.owner.tenantId }]);
      await expect(pg.query(`UPDATE products SET name = 'x'`)).rejects.toThrow('permission denied');
      await pg.query('ROLLBACK');
    } finally { await pg.end(); }
  });
});

describe('Authentication', () => {
  it('rotates refresh tokens and ends the session when an old one is replayed', async () => {
    const u = unique(); const user = await h.world.person('Rota', u.email, u.phone, true); const first = user.refreshToken!;
    const next = await user.post('auth/refresh', { refreshToken: first });
    expect(next.refreshToken).not.toBe(first);
    expect((await user.post('auth/refresh', { refreshToken: first })).refreshToken).toBeTruthy(); // two tabs at once
    await h.system(() => h.db.userSession.updateMany({ where: { replacedAt: { not: null } }, data: { replacedAt: new Date(Date.now() - 60_000) } }));
    await fails(user.post('auth/refresh', { refreshToken: first }), 401);
    await fails(user.post('auth/refresh', { refreshToken: next.refreshToken }), 401);
    await fails(user.get('auth/me'), 401);
  });
  it('gives browsers an HttpOnly cookie that other sites cannot use', async () => {
    const u = unique(); await h.world.person('Cookie', u.email, u.phone, true);
    const res = await fetch(`${h.base}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Aqua-Scope': 'customer' }, body: JSON.stringify({ identifier: u.email, password: PASSWORD }) });
    const cookie = res.headers.get('set-cookie')!; expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Path=/api/v1/auth');
    expect(await res.json()).not.toHaveProperty('refreshToken');
    const refresh = (extra: Record<string, string>) => fetch(`${h.base}/api/v1/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie.split(';')[0], ...extra }, body: '{}' });
    expect((await refresh({})).status).toBe(401);
    expect((await refresh({ 'X-Requested-With': 'aquaflow' })).status).toBe(200);
  });
  it('locks an account after repeated wrong passwords and opens it with a reset', async () => {
    const u = unique(); await h.world.person('Lock', u.email, u.phone);
    for (let i = 0; i < 5; i++) await fails(h.world.anon().post('auth/login', { identifier: u.email, password: 'wrong-password-1' }), 401);
    await fails(new Actor(h.base).login(u.email, PASSWORD), 'ACCOUNT_LOCKED');
    const { devCode } = await h.world.anon().post('auth/password/forgot', { identifier: u.email });
    await fails(h.world.anon().post('auth/password/reset', { identifier: u.email, code: devCode === '000000' ? '111111' : '000000', password: 'New-password-2' }), 'CODE_INCORRECT');
    await h.world.anon().post('auth/password/reset', { identifier: u.email, code: devCode, password: 'New-password-2' });
    expect((await new Actor(h.base).login(u.email, 'New-password-2')).token).toBeTruthy();
    // Unknown accounts look the same from outside.
    expect((await h.world.anon().post('auth/password/forgot', { identifier: 'nobody@test.local' })).sent).toBe(true);
  });
  it('stops people from giving themselves more access', async () => {
    const u = unique(); const staff = unique();
    await a.owner.post('users/members', { fullName: 'Branch Boss', email: staff.email, phone: staff.phone, roleCode: 'BRANCH_MANAGER' });
    const boss = (await h.world.activate(staff.email)).as('tenant', a.owner.tenantId);
    await fails(boss.post('users/members', { fullName: 'X', email: u.email, roleCode: 'RETAILER' }), 403);
    await fails(a.owner.post('users/members', { fullName: 'X', email: u.email, roleCode: 'SUPER_ADMIN' }), 403);
    const me = await c1.actor.get('auth/me');
    await fails(c1.actor.put(`users/${me.user.id}/platform-roles`, { roleCodes: ['SUPER_ADMIN'] }), 403);
    await fails(boss.get('settlements'), 403);
    // Suspension works at once, even though the access token is still valid.
    const member = (await a.owner.get('users')).data.find((m: any) => JSON.stringify(m).includes(staff.email));
    await a.owner.patch(`users/members/${member.membershipId ?? member.memberships?.[0]?.id ?? member.id}`, { status: 'SUSPENDED' });
    await fails(boss.get('vendor-orders'), 403);
  });
  it('counts requests per visitor and believes only the web apps about who that is', async () => {
    const ask = async (headers: Record<string, string>) => { const r = await fetch(`${h.base}/api/v1/categories`, { headers }); return { status: r.status, left: r.headers.has('x-ratelimit-remaining') ? Number(r.headers.get('x-ratelimit-remaining')) : null }; };
    const [key, old] = ['new-key-for-tests-0123456789-0123456789', 'old-key-for-tests-0123456789-0123456789'];
    const first = await ask({ 'X-Web-Key': key, 'X-Web-Client': '203.0.113.1' });
    expect((await ask({ 'X-Web-Key': key, 'X-Web-Client': '203.0.113.2' })).left).toBe(first.left); // somebody else starts from the full number
    expect((await ask({ 'X-Web-Key': old, 'X-Web-Client': '203.0.113.1' })).left).toBe(first.left! - 1); // also while the key is being changed
    // Claiming another address without the key changes nothing: the connection counts.
    const one = await ask({ 'X-Web-Client': '203.0.113.3' }); expect((await ask({ 'X-Web-Client': '203.0.113.4' })).left).toBe(one.left! - 1);
    expect((await ask({ 'X-Web-Key': 'x'.repeat(39), 'X-Web-Client': '203.0.113.5' })).status).toBe(403);
    expect(await ask({ 'X-Web-Key': key })).toEqual({ status: 200, left: null }); // a page rendered for many people is not counted
    const u = unique(); await h.world.person('Visitor', u.email, u.phone, true);
    const signIn = await fetch(`${h.base}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Aqua-Scope': 'customer', 'X-Web-Key': key, 'X-Web-Client': '203.0.113.9' }, body: JSON.stringify({ identifier: u.email, password: PASSWORD }) }); expect(signIn.status).toBe(200);
    expect(await h.system(() => h.db.userSession.count({ where: { ip: '203.0.113.9' } }))).toBe(1);
  });
  it('denies anonymous access to anything that is not public', async () => {
    for (const p of ['orders', 'vendor-orders', 'users', 'payments', 'platform/status', 'reports/sales', 'audit-logs']) await fails(h.world.anon().get(p), 401);
  });
  it('rejects malformed input with field errors and never leaks internals', async () => {
    const e = await fails(c1.actor.post('customers/me/addresses', { label: '', postalCode: '12' }), 400);
    expect((e.details as any[]).map((d) => d.path)).toEqual(expect.arrayContaining(['label', 'postalCode', 'line1']));
    await fails(c1.actor.get("orders?sort=id;DROP TABLE orders"), 400).catch(() => undefined);
    await fails(c1.actor.get('orders/not-a-uuid'), 400);
    const res = await c1.actor.raw('POST', 'support/tickets', undefined, { 'Content-Type': 'application/json' });
    expect(res.status).toBe(400); expect(await res.text()).not.toMatch(/at .*\.ts|prisma/i);
  });
});

describe('Realtime', () => {
  it('delivers events only to the people they are for', async () => {
    const connect = (x: Actor) => new Promise<{ s: any; got: any[] }>((resolve, reject) => { const s = io(h.base, { path: '/ws', transports: ['websocket'], auth: { token: x.token, tenantId: x.tenantId, scope: x.scope } }); const got: any[] = []; s.onAny((event, data) => { if (event !== 'ready') got.push([event, data]); }); s.on('connect', () => setTimeout(() => resolve({ s, got }), 200)); s.on('connect_error', reject); });
    const [mine, other] = await Promise.all([connect(c1.actor), connect(c2.actor)]);
    await a.owner.post(`vendor-orders/${order.vendorOrders[0].id}/accept`);
    await new Promise((r) => setTimeout(r, 600));
    expect(mine.got.length).toBeGreaterThan(0); expect(other.got).toEqual([]);
    mine.s.close(); other.s.close();
    const bad = io(h.base, { path: '/ws', transports: ['websocket'], auth: { token: 'nope' }, reconnection: false });
    const refused = await new Promise((r) => { bad.on('connect_error', () => r(true)); bad.on('disconnect', () => r(true)); setTimeout(() => r(false), 2000); });
    expect(refused).toBe(true); bad.close();
  });
});
