import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/bootstrap';
import { runWith } from '../src/core/context';
import { Db } from '../src/core/db';
import { WorkerService } from '../src/core/jobs';
import { Actor, ApiFailure } from '../src/seed/client';
import { seedAdmin, seedReference } from '../src/seed/reference';
import { BusinessSpec, ProductSpec, World } from '../src/seed/world';

export const PASSWORD = 'Test-password-1';
export interface Harness { app: NestExpressApplication; db: Db; base: string; world: World; admin: Actor; worker: WorkerService; drain: () => Promise<number>; system: <T>(fn: () => Promise<T>) => Promise<T>; close: () => Promise<void> }

export async function start(): Promise<Harness> {
  const app = await createApp(process.env.LOG_LEVEL === 'error' ? {} : { logger: false });
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const db = app.get<Db>(Db); const worker = app.get(WorkerService);
  const system = <T>(fn: () => Promise<T>): Promise<T> => runWith({ mode: 'system' }, async () => fn());
  await system(async () => { await seedReference(db); await seedAdmin(db, 'admin@test.local', PASSWORD); });
  const admin = (await new Actor(base, 'admin').login('admin@test.local', PASSWORD)).as('platform');
  return { app, db, base, admin, worker, system, world: new World(base, admin, PASSWORD), drain: () => worker.drain(), close: async () => { try { await booksAddUp(); } finally { await app.close(); } } };
}
/** The check that proves a restored backup also proves the tests: balances, statements, stock and jars must equal the entries behind them. */
async function booksAddUp(): Promise<void> {
  const sql = readFileSync(join(__dirname, '../../../infrastructure/postgres/verify.sql'), 'utf8').replace(/^\\.*$/gm, '');
  const client = new Client({ connectionString: process.env.DATABASE_URL }); await client.connect();
  try { await client.query(sql); } finally { await client.end(); }
}
let n = 0; const run = String(Date.now() % 1e6).padStart(6, '0');
/** Unique contact data, so test files can share one database. */
export const unique = () => { n++; const id = `${process.env.JEST_WORKER_ID ?? 1}${run}${n}`; return { id, email: `u${id}@test.local`, phone: `9${id.padStart(9, '0').slice(-9)}` }; };
export const business = (type: BusinessSpec['type'], name = 'Biz', more: Partial<BusinessSpec> = {}): BusinessSpec => { const u = unique(); return { name: `${name} ${u.id}`, type, owner: `${name} Owner`, email: u.email, phone: u.phone, gstin: '33ABCDE1234F1Z5', ...more }; };
export const jar = (more: Partial<ProductSpec> = {}): ProductSpec => ({ name: '20 L water jar', category: 'water-jars', type: 'WATER_JAR', sku: `JAR-${unique().id}`, variant: '20 litre', mrp: '60', price: '50', wholesale: '35', jar: true, deposit: '150', volumeMl: 20000, stock: 100, ...more });
export const bottle = (more: Partial<ProductSpec> = {}): ProductSpec => ({ name: '1 L bottle', category: 'packaged-water', type: 'WATER_BOTTLE', sku: `BTL-${unique().id}`, variant: '1 litre', mrp: '20', price: '18', wholesale: '11', volumeMl: 1000, stock: 500, ...more });
export const filter = (more: Partial<ProductSpec> = {}): ProductSpec => ({ name: 'Sediment filter', category: 'filters-membranes', type: 'FILTER', sku: `FLT-${unique().id}`, variant: '10 inch', mrp: '300', price: '260', stock: 40, ...more });
export async function customer(h: Harness, postalCode?: string) { const u = unique(); return h.world.customer(`Customer ${u.id}`, u.email, u.phone, postalCode); }
export async function fails(promise: Promise<unknown>, code: string | number): Promise<ApiFailure> {
  try { await promise; } catch (e) { if (!(e instanceof ApiFailure)) throw e; expect(typeof code === 'number' ? e.status : e.code).toBe(code); return e; }
  throw new Error(`Expected the request to fail with ${code}`);
}
