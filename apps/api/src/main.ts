import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { createApp, serveDocs } from './bootstrap';
import { CacheService } from './core/cache.service';
import { runWith } from './core/context';
import { env } from './core/env';
import { WorkerService } from './core/jobs';

async function main(): Promise<void> {
  const app = await createApp();
  const e = env();
  if (e.APP_ENV !== 'production' || e.EXPOSE_API_DOCS) serveDocs(app);
  await app.listen(e.PORT, '0.0.0.0');
  const log = new Logger('Main');
  log.log(`API listening on ${e.PORT} (${e.APP_ENV})`);
  if (e.PAYMENT_PROVIDER === 'sandbox' || e.PAYOUT_PROVIDER === 'sandbox') log.warn('Sandbox payment or payout provider is active: no real money moves');
  if (e.RUN_WORKER_IN_API) app.get(WorkerService).start();
  void runWith({ mode: 'system' }, () => app.get(CacheService).warm()).then((done) => log.log(`Cache warmed: ${done.join(', ')}`));
}
main().catch((error) => { console.error(error); process.exit(1); });
