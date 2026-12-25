import AxeBuilder from '@axe-core/playwright';
import { expect, Page, test } from '@playwright/test';
import { APP, signIn } from './helpers';

const check = async (page: Page, url: string): Promise<void> => {
  await page.goto(url); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); await page.waitForTimeout(400);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect.soft(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).join(' | ')}`), url).toEqual([]);
};
for (const theme of ['light', 'dark'] as const) {
  test(`storefront meets WCAG 2.1 AA, ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('aq-theme', t), theme); await page.emulateMedia({ colorScheme: theme }); for (const p of ['/', '/shop', '/services', '/sellers', '/login', '/register']) await check(page, APP.customer + p);
    await signIn(page, 'customer', 'customer', '/orders'); for (const p of ['/cart', '/orders', '/subscriptions', '/wallet', '/account', '/services/bookings']) await check(page, APP.customer + p);
  });
  test(`consoles meet WCAG 2.1 AA, ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('aq-theme', t), theme); await page.emulateMedia({ colorScheme: theme }); await signIn(page, 'admin', 'admin'); for (const p of ['/', '/vendors', '/payouts', '/platform', '/finance/invoices']) await check(page, APP.admin + p);
    await signIn(page, 'vendor', 'manufacturer'); for (const p of ['/', '/orders', '/products', '/inventory', '/production']) await check(page, APP.vendor + p);
  });
}
