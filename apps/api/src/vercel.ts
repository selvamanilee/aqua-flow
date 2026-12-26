import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { waitUntil } from '@vercel/functions';
import { createApp } from './bootstrap';
import { WorkerService } from './core/jobs';

/**
 * The API as a Vercel Function, for demos (docs/deployment/vercel-demo.md). Set SERVERLESS=true.
 * There is no process between requests, so due jobs run after an answer has been sent: always after a change, otherwise once a minute.
 */
const starting = createApp().then(async (app) => { await app.init(); return { handle: app.getHttpAdapter().getInstance() as (req: IncomingMessage, res: ServerResponse) => void, worker: app.get(WorkerService) }; });

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { handle, worker } = await starting;
  const quiet = (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') && Date.now() - (worker.lastTickAt?.getTime() ?? 0) < 60_000;
  if (!quiet) waitUntil(new Promise<void>((done) => res.once('close', done)).then(() => worker.catchUp()));
  handle(req, res);
}
