/** Starts the whole platform for browser tests: a fresh database with demo data, the API, the worker and the five built web apps. */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../..'); const api = join(root, 'apps/api');
const base = process.env.E2E_DATABASE_URL ?? 'postgresql://aquaflow:aquaflow@localhost:5432/aquaflow_e2e'; const url = new URL(base);
if (!['localhost', '127.0.0.1', 'postgres'].includes(url.hostname) || !/e2e/.test(url.pathname)) throw new Error('The browser tests erase their database, so its name must contain "e2e" and it must be local.');
const env = { ...process.env, DATABASE_URL: base, NODE_ENV: 'development', EXPOSE_DEV_CODES: 'true', RATE_LIMIT_PER_MINUTE: '100000', AUTH_RATE_LIMIT_PER_MINUTE: '1000', PUBLIC_API_URL: 'http://localhost:4000', CORS_ORIGINS: [3000, 3001, 3002, 3003, 3004].map((p) => `http://localhost:${p}`).join(','), SETTLEMENT_HOLD_DAYS: '0', SEED_DEMO: 'true', SEED_DEMO_PASSWORD: 'Demo-water-2026' };
const apps = { 'customer-web': 3000, 'admin-web': 3001, 'vendor-web': 3002, 'service-operations-web': 3003, 'distribution-web': 3004 };
for (const app of Object.keys(apps)) if (!existsSync(join(root, 'apps', app, '.next/BUILD_ID'))) throw new Error(`${app} is not built. Run "pnpm build" first.`);

const run = (command, args, cwd) => { const r = spawnSync(command, args, { cwd, env, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${command} ${args.join(' ')} failed\n${r.stdout}\n${r.stderr}`); };
const maintenance = new URL(base); maintenance.pathname = '/postgres'; const name = url.pathname.slice(1);
if (!spawnSync('psql', [maintenance.href, '-Atqc', `SELECT 1 FROM pg_database WHERE datname = '${name}'`], { encoding: 'utf8' }).stdout.trim()) run('psql', [maintenance.href, '-qc', `CREATE DATABASE "${name}"`], root);
// The storefront keeps public data for a minute, also across restarts. After a reset it would show products of the old database.
for (const app of Object.keys(apps)) rmSync(join(root, 'apps', app, '.next/cache/fetch-cache'), { recursive: true, force: true });
run('bash', ['scripts/reset-db.sh'], api); run('node', ['dist/seed.js'], api);

const children = [];
const start = (args, cwd, extra = {}) => { const c = spawn('node', args, { cwd, env: { ...env, ...extra }, stdio: ['ignore', process.env.E2E_VERBOSE ? 'inherit' : 'ignore', 'inherit'] }); c.on('exit', (code) => { if (!stopping) { console.error(`${args.join(' ')} stopped with ${code}`); stop(1); } }); children.push(c); };
let stopping = false; const stop = (code = 0) => { if (stopping) return; stopping = true; for (const c of children) c.kill('SIGTERM'); setTimeout(() => process.exit(code), 1500); };
process.on('SIGTERM', () => stop()); process.on('SIGINT', () => stop());
start(['dist/main.js'], api); start(['dist/worker.js'], api);
const ready = async (address) => { for (let i = 0; i < 120; i++) { try { if ((await fetch(address)).ok) return; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 250)); } throw new Error(`${address} did not start`); };
await ready('http://localhost:4000/health/ready');
for (const [app, port] of Object.entries(apps)) start(['node_modules/next/dist/bin/next', 'start', '-p', String(port)], join(root, 'apps', app), { NODE_ENV: 'production' });
await Promise.all(Object.values(apps).map((p) => ready(`http://localhost:${p}`))); console.log('stack is ready');
