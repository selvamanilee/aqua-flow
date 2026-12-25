import { expect, test } from '@playwright/test';
import { APP, Field, signIn } from './helpers';

test.use({ serviceWorkers: 'allow' });
test('without a connection saved data stays readable and no order is confirmed', async ({ page, context }) => {
  const me = await Field.open('customer@aquaflow.example', 'customer'); const count = async () => (await me.call('GET', 'orders?pageSize=1')).meta.total; const before = await count();
  await signIn(page, 'customer', 'customer', '/orders'); await expect(page.getByRole('main').getByText(/ORD-/).first()).toBeVisible(); await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.goto(`${APP.customer}/shop?q=Aquasource`); await page.getByRole('link', { name: 'Aquasource 20 litre jar' }).click(); await page.getByRole('button', { name: 'Add to cart' }).click(); await expect(page.getByText('Added to your cart').first()).toBeVisible(); await page.goto(`${APP.customer}/checkout`); await expect(page.getByRole('button', { name: /^Pay ₹|^Place order/ })).toBeEnabled();
  await context.setOffline(true); await page.getByRole('button', { name: /^Pay ₹|^Place order/ }).click(); await expect(page.getByRole('main').getByText(/connection|offline/i).first()).toBeVisible(); await expect(page.getByText(/is confirmed/)).toHaveCount(0);
  await context.setOffline(false); expect(await count()).toBe(before); // nothing was queued and sent later
  await context.setOffline(true); await page.goto(`${APP.customer}/orders`).catch(() => undefined); await expect(page.getByText(/no connection|offline/i).first()).toBeVisible(); await context.setOffline(false);
});
