import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createServer } from 'node:http';
import { AppModule } from './app.module';
import { env } from './core/env';
import { WorkerService } from './core/jobs';
import { createLogger } from './core/logger';

/** Runs background jobs without serving the API. Scale it independently; SKIP LOCKED keeps workers from colliding. */
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: createLogger() });
  // By default Nest ends itself with a signal, which the kernel ignores for the first process of a container.
  app.enableShutdownHooks([], { useProcessExit: true });
  const worker = app.get(WorkerService);
  worker.start();
  // Hosting platforms expect a port. The probe fails when the leader loop has stopped turning.
  const started = Date.now();
  const health = createServer((_req, res) => { const last = worker.lastTickAt?.getTime() ?? started; const ok = Date.now() - last < Math.max(120_000, env().WORKER_POLL_MS * 5); res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: ok ? 'ok' : 'stalled', lastTickAt: worker.lastTickAt })); });
  health.listen(env().WORKER_HEALTH_PORT, '0.0.0.0', () => new Logger('Main').log(`Worker health on ${env().WORKER_HEALTH_PORT}`));
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => health.close());
}
main().catch((error) => { console.error(error); process.exit(1); });
