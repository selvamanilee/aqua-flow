import { asSystem, ctx, runWith } from './context';
import { decryptField, docNo, encryptField, handoverCode, hashPassword, safeEqual, verifyPassword } from './crypto';
import { toCsv } from './csv';
import { isTenantScoped, Prisma } from './db';
import { loadEnv } from './env';
import { serialise } from './interceptors';
import { modelSchemas, readSchema } from './openapi';
import { sniffMime } from './storage.service';

describe('Secrets', () => {
  it('hashes passwords with a random salt and verifies them', async () => {
    const [a, b] = await Promise.all([hashPassword('Correct-horse-1'), hashPassword('Correct-horse-1')]);
    expect(a).not.toBe(b);
    expect(a).not.toContain('Correct');
    expect(await verifyPassword('Correct-horse-1', a)).toBe(true);
    expect(await verifyPassword('correct-horse-1', a)).toBe(false);
    expect(await verifyPassword('x', null)).toBe(false);
  });
  it('encrypts account numbers and notices tampering', () => {
    const sealed = encryptField('50100123456789');
    expect(sealed).not.toContain('50100');
    expect(decryptField(sealed)).toBe('50100123456789');
    const [v, iv, tag, data] = sealed.split('.');
    const flipped = data[0] === 'A' ? 'B' + data.slice(1) : 'A' + data.slice(1);
    expect(() => decryptField([v, iv, tag, flipped].join('.'))).toThrow();
  });
  it('derives stable six digit handover codes that differ per document and purpose', () => {
    expect(handoverCode('delivery', 'a')).toMatch(/^\d{6}$/);
    expect(handoverCode('delivery', 'a')).toBe(handoverCode('delivery', 'a'));
    expect(handoverCode('delivery', 'a')).not.toBe(handoverCode('service', 'a'));
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(docNo('ORD')).toMatch(/^ORD-\d{6}-[2-9A-HJ-NP-Z]{8}$/);
  });
});
describe('Configuration', () => {
  const prod = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://x:y@db/z' };
  it('refuses to start in production with development secrets or sandbox money', () => {
    expect(() => loadEnv(prod)).toThrow(/JWT_SECRET.*[\s\S]*sandbox/);
    const safe = {
      ...prod,
      JWT_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
      FIELD_ENCRYPTION_KEY: 'c1'.repeat(32),
      PAYMENT_PROVIDER: 'razorpay',
      PAYOUT_PROVIDER: 'razorpayx',
      RAZORPAY_KEY_ID: 'id',
      RAZORPAY_KEY_SECRET: 's',
      RAZORPAY_WEBHOOK_SECRET: 'w',
      RAZORPAYX_ACCOUNT_NUMBER: '1',
      STORAGE_DRIVER: 's3',
      OBJECT_STORAGE_ACCESS_KEY: 'k',
      OBJECT_STORAGE_SECRET_KEY: 's',
      APP_ENV: 'production',
      WEB_PROXY_KEY: 'k'.repeat(32),
    };
    expect(() => loadEnv(safe)).not.toThrow();
    expect(() => loadEnv({ ...safe, EXPOSE_DEV_CODES: 'true' })).toThrow('EXPOSE_DEV_CODES');
    expect(() => loadEnv({ ...safe, ALLOW_SANDBOX_PROVIDERS: 'true' })).toThrow('ALLOW_SANDBOX_PROVIDERS');
    expect(() => loadEnv({ ...safe, STORAGE_DRIVER: 'local' })).toThrow('STORAGE_DRIVER');
    expect(() => loadEnv({ ...safe, STORAGE_DRIVER: 'database' })).toThrow('STORAGE_DRIVER');
    expect(() => loadEnv({ ...safe, SERVERLESS: 'true' })).toThrow('SERVERLESS');
    expect(() => loadEnv({ ...safe, WEB_PROXY_KEY: '' })).toThrow('WEB_PROXY_KEY');
    expect(() => loadEnv({ ...safe, WEB_PROXY_KEY: `${'n'.repeat(32)},short` })).toThrow('32 characters');
  });
});
describe('Output', () => {
  it('neutralises spreadsheet formulas and quotes separators, but keeps negative numbers', () => {
    expect(toCsv([{ a: '=HYPERLINK("x")', b: '-12.50', c: 'one, two', d: null }])).toBe(
      '\uFEFFa,b,c,d\r\n"\'=HYPERLINK(""x"")",-12.50,"one, two",\r\n',
    );
  });
  it('sends money as two decimals and never exposes secret columns', () => {
    const out = serialise({ total: new Prisma.Decimal('5'), at: new Date(0), user: { passwordHash: 'x', name: 'A' } });
    expect(out.total).toBe('5.00');
    expect(JSON.stringify(out)).not.toContain('passwordHash');
  });
  it('recognises files by content, not by name', () => {
    expect(sniffMime(Buffer.from('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffMime(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('image/jpeg');
  });
});
describe('Tenancy', () => {
  it('scopes every table that carries a tenant, except the ones with their own access rules', () => {
    const open = readSchema()
      .models.filter((m) => m.fields.some((f) => f.name === 'tenantId') && !isTenantScoped(m.name))
      .map((m) => m.name);
    // Checked by hand: files, notifications and tickets check their owner; events and refunds are written by the platform.
    expect(open.sort()).toMatchInlineSnapshot(`
     [
       "Address",
       "Notification",
       "OutboxEvent",
       "StoredFile",
       "SupportTicket",
     ]
    `);
  });
  it('restores the caller after system work and fails without a context', async () => {
    await runWith({ mode: 'tenant', tenantId: 't' }, async () => {
      await asSystem(async () => expect(ctx().mode).toBe('system'));
      expect(ctx()).toMatchObject({ mode: 'tenant', tenantId: 't' });
    });
    expect(() => ctx()).toThrow();
  });
  it('documents every table without its secrets', () => {
    const s = modelSchemas();
    expect(Object.keys(s).length).toBeGreaterThan(100);
    expect(JSON.stringify(s)).not.toMatch(/passwordHash|accountNumberEnc|tokenHash|codeHash/);
  });
});
