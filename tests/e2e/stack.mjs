/** Starts the whole platform for browser tests: a fresh database with demo data, the API, the worker, the five built web apps and the browser previews of the two mobile apps. */
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

const root = join(import.meta.dirname, '../..'); const api = join(root, 'apps/api');
const base = process.env.E2E_DATABASE_URL ?? 'postgresql://aquaflow:aquaflow@localhost:5432/aquaflow_e2e'; const url = new URL(base);
if (!['localhost', '127.0.0.1', 'postgres'].includes(url.hostname) || !/e2e/.test(url.pathname)) throw new Error('The browser tests erase their database, so its name must contain "e2e" and it must be local.');
const env = { ...process.env, DATABASE_URL: base, NODE_ENV: 'development', EXPOSE_DEV_CODES: 'true', SEED_DEMO_SIZE: process.env.SEED_DEMO_SIZE ?? 'small', RATE_LIMIT_PER_MINUTE: '100000', AUTH_RATE_LIMIT_PER_MINUTE: '1000', WEB_PROXY_KEY: 'browser-tests-only-0123456789-0123456789', PUBLIC_API_URL: 'http://localhost:4000', CORS_ORIGINS: [3000, 3001, 3002, 3003, 3004, 3005, 3006].map((p) => `http://localhost:${p}`).join(','), SETTLEMENT_HOLD_DAYS: '0', SEED_DEMO: 'true', SEED_DEMO_PASSWORD: 'Demo-water-2026' };
const apps = { 'customer-web': 3000, 'admin-web': 3001, 'vendor-web': 3002, 'service-operations-web': 3003, 'distribution-web': 3004 };
for (const app of Object.keys(apps)) if (!existsSync(join(root, 'apps', app, '.next/BUILD_ID'))) throw new Error(`${app} is not built. Run "pnpm build" first.`);

const previews = { 'delivery-mobile': 3005, 'technician-mobile': 3006 };
for (const app of Object.keys(previews)) if (!existsSync(join(root, 'apps', app, 'dist-web/index.html'))) throw new Error(`${app} has no browser preview. Run "pnpm build:mobile-preview" first.`);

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
// The previews are one page each: every unknown address answers with it.
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf' };
for (const [app, port] of Object.entries(previews)) {
  const folder = join(root, 'apps', app, 'dist-web');
  createServer((req, res) => {
    const asked = join(folder, normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname))); const file = asked.startsWith(folder) && existsSync(asked) && statSync(asked).isFile() ? asked : join(folder, 'index.html');
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream'); createReadStream(file).pipe(res);
  }).listen(port, '127.0.0.1');
}
await Promise.all([...Object.values(apps), ...Object.values(previews)].map((p) => ready(`http://localhost:${p}`))); console.log('stack is ready');
