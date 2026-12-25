import { expect, test } from '@playwright/test';
import { APP, Field, PASSWORD, signIn } from './helpers';

test('people see only what belongs to them', async ({ browser }) => {
  const other = await Field.open('customer@aquaflow.example', 'customer'); const order = (await other.call('GET', 'orders?pageSize=1')).data[0];
  await test.step('A guest is asked to sign in and comes back to the page', async () => { const page = await (await browser.newContext()).newPage(); await page.goto(`${APP.customer}/orders/${order.id}`); await expect(page).toHaveURL(/\/login\?next=/); await page.goto(`${APP.customer}/login?next=https://example.com`); await page.getByLabel('Email or phone').fill('customer2@aquaflow.example'); await page.locator('input[type=password]').fill('Demo-water-2026'); await page.getByRole('button', { name: 'Sign in' }).click(); await expect(page).toHaveURL(new RegExp(`^${APP.customer}`)); });
  await test.step('A customer cannot open the order of someone else', async () => { const page = await (await browser.newContext()).newPage(); await signIn(page, 'customer', 'customer2', '/orders'); await page.goto(`${APP.customer}/orders/${order.id}`); await expect(page.getByText(order.orderNo)).toHaveCount(0); await expect(page.getByRole('main')).toContainText(/not found|could not find|does not exist/i); });
  await test.step('A business account cannot use the platform console', async () => { const page = await (await browser.newContext()).newPage(); await page.goto(APP.admin); await page.getByLabel('Email or phone').fill('retailer@aquaflow.example'); await page.locator('input[type=password]').fill('Demo-water-2026'); await page.getByRole('button', { name: 'Sign in' }).click(); await expect(page.getByRole('main')).toBeVisible(); await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Payouts' })).toHaveCount(0); });
  await test.step('A finance person has no buttons for registrations', async () => { const page = await (await browser.newContext()).newPage(); await signIn(page, 'admin', 'finance'); await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Payouts' })).toBeVisible(); await page.goto(`${APP.admin}/vendors/queue`); await expect(page.getByRole('button', { name: 'Start review' })).toHaveCount(0); });
});

test('each visitor of a web app has an own rate limit, and large files arrive complete', async ({ request }) => {
  // The address header stands for the one that the web host sets. What a visitor claims under our own names must not count.
  const left = async (address: string, more = {}) => { const r = await request.get(`${APP.customer}/api/v1/categories`, { headers: { 'x-forwarded-for': address, ...more } }); expect(r.ok()).toBe(true); return Number(r.headers()['x-ratelimit-remaining']); };
  const first = await left('198.51.100.1'); expect(await left('198.51.100.2')).toBe(first); expect(await left('198.51.100.1', { 'x-web-client': '198.51.100.77', 'x-web-key': 'made-up' })).toBe(first - 1);
  const signIn = await request.post(`${APP.admin}/api/v1/auth/login`, { headers: { 'X-Token-Transport': 'body', 'X-Aqua-Scope': 'platform' }, data: { identifier: 'operations@aquaflow.example', password: PASSWORD } }); expect(signIn.ok()).toBe(true); const { accessToken } = await signIn.json();
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(9.9 * 1024 * 1024, 'a')]);
  const saved = await request.post(`${APP.admin}/api/v1/files`, { headers: { authorization: `Bearer ${accessToken}`, 'X-Aqua-Scope': 'platform' }, multipart: { purpose: 'EVIDENCE', file: { name: 'large.pdf', mimeType: 'application/pdf', buffer: pdf } } }); expect(saved.ok(), await saved.text()).toBe(true); expect((await saved.json()).sizeBytes).toBe(pdf.length);
});

test('signing out removes the private data from the device', async ({ page }) => {
  await signIn(page, 'customer', 'customer', '/orders'); await expect(page.getByRole('main').getByText(/ORD-/).first()).toBeVisible(); const stored = () => page.evaluate(async () => { const out: string[] = [];
    for (const d of await indexedDB.databases()) { const db = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(d.name!); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); for (const s of db.objectStoreNames) out.push(JSON.stringify(await new Promise((ok) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(r.result); }))); db.close(); } return out.join('') + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }); });
  await expect.poll(stored).toContain('ORD-'); expect(await stored()).not.toMatch(/eyJ[\w-]+\.eyJ/); // no access token on the device
  // Products looked at are remembered on this device, for this person, until they sign out.
  await page.goto(`${APP.customer}/shop`); await page.getByRole('main').getByRole('listitem').getByRole('link').first().click(); await expect(page).toHaveURL(/\/products\//); const slug = new URL(page.url()).pathname.split('/').pop()!; await expect.poll(stored).toContain(slug);
  await page.goto(APP.customer); const recent = page.getByRole('region', { name: 'You looked at these' }); await expect(recent.locator(`a[href="/products/${slug}"]`).first()).toBeVisible();
  await page.getByRole('button', { name: 'Your account' }).click(); await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await expect(recent).toHaveCount(0); await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible(); await expect.poll(stored).not.toContain('ORD-');
});
