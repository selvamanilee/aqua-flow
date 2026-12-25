import { expect, test } from '@playwright/test';
import { act, choose, payOut, signIn } from './helpers';

test('a small seller is paid after approval and confirmation by the provider', async ({ browser }) => {
  const office = await (await browser.newContext()).newPage(); const seller = await (await browser.newContext()).newPage();
  await signIn(office, 'admin', 'admin', '/settlements'); await act(office, 'Adjust a balance', 'Add the entry', async (d) => { await d.getByLabel('For').selectOption({ label: 'Small seller' }); await choose(office, d, /Business/, 'Ravi'); await d.getByLabel(/direction/i).selectOption({ label: 'Add to the balance' }); await d.getByLabel(/Amount/).fill('750'); await d.getByLabel(/Reason/).fill('Festival bonus for on-time deliveries'); });
  await payOut(browser, 'Small sellers', 'Ravi');
  await signIn(seller, 'vendor', 'seller', '/settlements'); const paid = seller.getByRole('row').filter({ hasText: /Paid/ }).first(); await expect(paid).toBeVisible(); await paid.getByRole('link').first().click();
  const [file] = await Promise.all([seller.waitForEvent('download'), seller.getByRole('button', { name: 'Download statement' }).click()]); expect(file.suggestedFilename()).toMatch(/\.csv$/);
});
