import 'reflect-metadata';
import type { AddressInfo } from 'node:net';

/**
 * Always: roles, permissions, categories and compliance rules (safe to repeat).
 * With SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD: the first administrator.
 * With SEED_DEMO=true: a complete demo world, built through the API itself. Never in production.
 */
async function main(): Promise<void> {
  const { SEED_ADMIN_EMAIL: email, SEED_ADMIN_PASSWORD: password, SEED_DEMO, SEED_DEMO_PASSWORD: demoPassword } = process.env;
  const demo = SEED_DEMO === 'true';
  if (demo) {
    if (process.env.APP_ENV === 'production') throw new Error('Demo data is refused when APP_ENV=production');
    if (!demoPassword || demoPassword.length < 10) throw new Error('Set SEED_DEMO_PASSWORD (at least 10 characters) for the demo accounts');
    // Only for this process: invited demo users pick up their one-time codes here, and no provider is contacted.
    Object.assign(process.env, { NODE_ENV: 'development', EXPOSE_DEV_CODES: 'true', RATE_LIMIT_PER_MINUTE: '1000000', AUTH_RATE_LIMIT_PER_MINUTE: '1000000', PAYMENT_PROVIDER: 'sandbox', PAYOUT_PROVIDER: 'sandbox', SETTLEMENT_HOLD_DAYS: '0' });
  }
  const { createApp } = await import('./bootstrap');
  const { runWith } = await import('./core/context');
  const { Db } = await import('./core/db');
  const { seedAdmin, seedReference } = await import('./seed/reference');
  const app = await createApp({ logger: false });
  try {
    const db = app.get<InstanceType<typeof Db>>(Db);
    await runWith({ mode: 'system' }, async () => {
      await seedReference(db);
      if (email && password) { if (password.length < 12) throw new Error('SEED_ADMIN_PASSWORD must have at least 12 characters'); await seedAdmin(db, email, password); }
    });
    console.log('Reference data is up to date');
    if (demo) {
      await app.listen(0, '127.0.0.1');
      const { seedDemo } = await import('./seed/demo');
      await seedDemo(app, `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`, demoPassword!);
    }
  } finally { await app.close(); }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
