/**
 * A short load test without extra tools. It measures; it does not decide.
 *   node scripts/load-test.mjs [--url http://localhost:4000] [--seconds 20] [--users 40] [--login someone@example --password …]
 * Without a login it uses the public shop pages. It refuses other hosts unless --remote is given: ask the owner of that system first.
 * The API limits requests per address, so start it with a high RATE_LIMIT_PER_MINUTE for the test.
 */
import { parseArgs } from 'node:util';

const { values: o } = parseArgs({ options: { url: { type: 'string', default: 'http://localhost:4000' }, seconds: { type: 'string', default: '20' }, users: { type: 'string', default: '40' }, login: { type: 'string' }, password: { type: 'string' }, scope: { type: 'string', default: 'tenant' }, remote: { type: 'boolean', default: false } } });
const base = new URL(o.url); if (!['localhost', '127.0.0.1'].includes(base.hostname) && !o.remote) throw new Error('This is not a local address. Add --remote if you are allowed to load it.');
const api = `${base.origin}/api/v1`; let headers = {}; let mix = [['/search?pageSize=24', 5], ['/search?q=jar&pageSize=24', 2], ['/categories', 2]];
if (o.login) {
  const h = { 'content-type': 'application/json', 'X-Token-Transport': 'body', 'X-Aqua-Scope': o.scope }; const r = await fetch(`${api}/auth/login`, { method: 'POST', headers: h, body: JSON.stringify({ identifier: o.login, password: o.password }) }); if (!r.ok) throw new Error(`Sign-in failed: ${r.status}`);
  const { accessToken } = await r.json(); const me = await (await fetch(`${api}/auth/me`, { headers: { authorization: `Bearer ${accessToken}` } })).json(); headers = { authorization: `Bearer ${accessToken}`, 'X-Aqua-Scope': o.scope, ...(o.scope === 'tenant' && { 'X-Tenant-Id': me.tenants[0].id }) };
  mix = o.scope === 'tenant' ? [['/vendor-orders?pageSize=25', 4], ['/products?pageSize=25', 3], ['/inventory?pageSize=25', 2], ['/dashboard', 1]] : [['/orders?pageSize=20', 3], ['/search?pageSize=24', 4], ['/carts/current', 2]];
}
const paths = mix.flatMap(([p, n]) => Array(n).fill(p)); const seen = new Map(); const end = Date.now() + Number(o.seconds) * 1000; const failures = new Map();
async function user() {
  while (Date.now() < end) {
    const path = paths[Math.floor(Math.random() * paths.length)]; const started = performance.now(); let status = 0;
    try { const r = await fetch(api + path, { headers, signal: AbortSignal.timeout(15_000) }); await r.arrayBuffer(); status = r.status; } catch { /* counted as status 0 */ }
    if (!seen.has(path)) seen.set(path, []); seen.get(path).push(performance.now() - started); if (status !== 200) failures.set(`${status} ${path}`, (failures.get(`${status} ${path}`) ?? 0) + 1);
  }
}
await Promise.all(Array.from({ length: Number(o.users) }, user));
const at = (list, p) => Math.round(list[Math.min(list.length - 1, Math.floor(list.length * p))]); const all = [...seen.values()].flat();
const line = (name, list) => { const s = [...list].sort((a, b) => a - b); return { path: name, requests: s.length, 'per second': Math.round(s.length / Number(o.seconds)), 'p50 ms': at(s, 0.5), 'p95 ms': at(s, 0.95), 'p99 ms': at(s, 0.99) }; };
console.table([...[...seen].map(([p, l]) => line(p, l)), line('all', all)]); console.log(failures.size ? Object.fromEntries(failures) : 'No failed requests'); process.exitCode = failures.size ? 1 : 0;
