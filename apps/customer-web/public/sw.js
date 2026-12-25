/* AquaFlow service worker.
 * It keeps the program itself and pages that everyone can read. It never stores an answer of the API: personal data
 * lives in IndexedDB under the signed-in person's own key and is wiped at sign-out (see docs/cache/client-cache.md). */
const VERSION = 'aqf-shell-v1';
const PRIVATE = ['/me', '/orders', '/subscriptions', '/jars', '/amc', '/warranties', '/wallet', '/invoices', '/saved', '/addresses', '/support', '/disputes', '/account', '/notifications', '/checkout', '/pay', '/login', '/register', '/forgot'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(['/offline', '/icon.svg', '/icon-192.png'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('aqf-shell') && n !== VERSION).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
const keep = async (request, response) => { if (response.ok && response.type === 'basic') { const c = await caches.open(VERSION); await c.put(request, response.clone()); const all = await c.keys(); if (all.length > 180) await Promise.all(all.slice(3, all.length - 180).map((k) => c.delete(k))); } return response; };
self.addEventListener('fetch', (e) => {
  const { request } = e; const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) return;
  // Files with a content hash never change, so the stored copy is always right.
  if (url.pathname.startsWith('/_next/static/')) { e.respondWith(caches.match(request).then((hit) => hit ?? fetch(request).then((r) => keep(request, r)))); return; }
  if (request.mode !== 'navigate') return;
  const personal = PRIVATE.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`)) || /^\/services\/(bookings|book|[0-9a-f]{8}-)/.test(url.pathname);
  // Private pages hold no data in their HTML, only the empty frame, which fills itself from the device cache. The frame is stored without its query.
  const key = personal ? new Request(url.origin + url.pathname) : request;
  e.respondWith(fetch(request).then((r) => (r.redirected ? r : keep(key, r))).catch(async () => (await caches.match(key)) ?? (await caches.match('/offline')) ?? Response.error()));
});
