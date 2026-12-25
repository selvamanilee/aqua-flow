import { Browser, expect, Locator, Page } from '@playwright/test';

export const PASSWORD = 'Demo-water-2026';
export const APP = { customer: 'http://localhost:3000', admin: 'http://localhost:3001', vendor: 'http://localhost:3002', service: 'http://localhost:3003', distribution: 'http://localhost:3004', rider: 'http://localhost:3005', technician: 'http://localhost:3006' } as const;
const API = 'http://localhost:4000/api/v1';
export const mail = (name: string): string => `${name}@aquaflow.example`;
export const PNG = { name: 'scan.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64') };

export async function signIn(page: Page, app: keyof typeof APP, who: string, path = '/'): Promise<void> {
  await page.goto(APP[app] + (app === 'customer' ? `/login?next=${encodeURIComponent(path)}` : '/'));
  await page.getByLabel('Email or phone').fill(who.includes('@') || /^\d+$/.test(who) ? who : mail(who)); await page.locator('input[type=password]').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click();
  if (app === 'customer') await page.waitForURL(APP.customer + path); else { await expect(page.getByRole('heading', { level: 1, name: /Good/ })).toBeVisible(); if (path !== '/') await page.goto(APP[app] + path); }
}
export const dialog = (page: Page): Locator => page.getByRole('dialog').last();
/** Presses an action and completes the dialog that it opens. */
export async function act(page: Page, name: string | RegExp, confirm?: string | RegExp, fill?: (d: Locator) => Promise<void>): Promise<void> {
  await page.getByRole('button', { name, exact: typeof name === 'string' }).first().click(); if (!confirm) return;
  const d = dialog(page); await expect(d).toBeVisible(); if (fill) await fill(d); await d.getByRole('button', { name: confirm, exact: typeof confirm === 'string' }).click(); await expect(d).toBeHidden();
}
/** Chooses an entry that contains the text, in a plain or a searchable select. */
export async function choose(page: Page, scope: Locator, label: string | RegExp, option: string): Promise<void> {
  const box = scope.getByRole('combobox', { name: label }).first(); await expect(box).toBeVisible();
  if ((await box.evaluate((e) => e.tagName)) === 'SELECT') { const entry = box.locator('option', { hasText: option }).first(); await expect(entry).toBeAttached(); await box.selectOption(await entry.getAttribute('value')); return; }
  await box.click(); await box.fill(option); await page.getByRole('option', { name: option }).first().click();
}
/** The number in the page heading, without the status that is shown beside it. */
export const numberIn = async (page: Page, start: string): Promise<string> => { const h = page.getByRole('heading', { level: 1, name: new RegExp(`^${start}-`) }); await expect(h).toBeVisible(); return (await h.innerText()).trim().split(/\s/)[0]; };

/** A rider or technician in the field: the same API calls the mobile apps make. */
export class Field {
  private constructor(private readonly token: string, private readonly tenant: string) {}
  static async open(identifier: string, scope: 'tenant' | 'customer' = 'tenant'): Promise<Field> {
    const headers = { 'content-type': 'application/json', 'X-Token-Transport': 'body', 'X-Aqua-Scope': scope };
    const { accessToken } = await (await fetch(`${API}/auth/login`, { method: 'POST', headers, body: JSON.stringify({ identifier, password: PASSWORD }) })).json(); const me = await (await fetch(`${API}/auth/me`, { headers: { authorization: `Bearer ${accessToken}` } })).json();
    return new Field(accessToken, me.tenants?.[0]?.id ?? '');
  }
  async call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const form = body instanceof FormData; const res = await fetch(`${API}/${path}`, { method, headers: { authorization: `Bearer ${this.token}`, 'X-Aqua-Scope': this.tenant ? 'tenant' : 'customer', ...(this.tenant && { 'X-Tenant-Id': this.tenant }), ...(form ? {} : { 'content-type': 'application/json' }) }, body: form ? body : body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text(); if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`); return text ? JSON.parse(text) : (undefined as T);
  }
}
/** Loads the page again until the background worker has done its part. */
export async function eventually(page: Page, what: () => Promise<void>, seconds = 30): Promise<void> { await expect(async () => { await page.reload(); await what(); }).toPass({ timeout: seconds * 1000, intervals: [500, 1000, 2000] }); }
/** The office prepares statements, a second person approves and sends, the provider confirms, and both sides are compared. */
export async function payOut(browser: Browser, group: string, payee: string): Promise<void> {
  const office = await (await browser.newContext()).newPage(); const finance = await (await browser.newContext()).newPage();
  await signIn(office, 'admin', 'admin', '/settlements'); await act(office, 'Create statements', 'Create statements', async (d) => { await d.getByLabel('For').selectOption({ label: group }); });
  await signIn(finance, 'admin', 'finance', '/payouts?status=PENDING_APPROVAL'); const row = finance.getByRole('row', { name: new RegExp(payee) }).first(); await expect(row).toBeVisible(); const no = (await row.getByText(/^PYT-/).innerText()).trim();
  await finance.goto(`${APP.admin}/payouts?q=${no}`); await finance.getByRole('link', { name: no }).click(); await expect(finance.getByRole('heading', { level: 1, name: new RegExp(no) })).toBeVisible();
  await act(finance, 'Approve', /Approve|Confirm/); await act(finance, 'Send payout', /Send|Confirm/); await expect(finance.getByText('Development payout provider')).toBeVisible();
  await eventually(finance, async () => { await expect(finance.getByRole('heading', { level: 1 })).toContainText('Succeeded', { timeout: 2000 }); }); await finance.goto(`${APP.admin}/payouts/reconciliation`); await act(finance, 'Compare now', 'Compare'); await expect(finance.getByRole('row', { name: new RegExp(no) })).toContainText('Matched');
  await office.context().close(); await finance.context().close();
}
