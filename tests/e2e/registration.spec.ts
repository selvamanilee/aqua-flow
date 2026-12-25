import { expect, Page, test } from '@playwright/test';
import { act, APP, choose, PASSWORD, PNG, dialog, signIn } from './helpers';

const stamp = String(Date.now()).slice(-8); const name = `Lakshmi Water ${stamp}`;
test('a new seller registers, is asked for a change, is approved, publishes a product and starts selling', async ({ browser }) => {
  test.setTimeout(90_000); const seller = await (await browser.newContext()).newPage(); const office = await (await browser.newContext()).newPage(); const send = (page: Page) => page.getByRole('button', { name: 'Submit for review' });
  await test.step('Sign up and describe the business', async () => {
    await seller.goto(`${APP.vendor}/register`); await seller.getByLabel('Your name').fill('Lakshmi N'); await seller.getByLabel('Email').fill(`lakshmi${stamp}@aquaflow.example`); await seller.getByLabel('Phone').fill(`98${stamp}`); await seller.locator('input[type=password]').fill(PASSWORD); await seller.getByRole('button', { name: 'Create account' }).click();
    await seller.getByRole('button', { name: /^Small seller/ }).click(); await seller.getByLabel('Name shown to customers').fill(name); await seller.getByLabel(/I sell as a person/).check(); await seller.getByLabel('Legal name').fill('Lakshmi N'); await seller.getByLabel('PAN (optional)').fill('ABCPL1234F'); await seller.getByLabel('GST state code').fill('33');
    await seller.getByLabel('Street address').fill('14 Canal Street'); await seller.getByLabel('City').fill('Chennai'); await seller.getByLabel('State', { exact: true }).fill('Tamil Nadu'); await seller.getByLabel('PIN code').fill('600017'); await seller.getByRole('button', { name: 'Save and continue' }).click(); await expect(seller.getByRole('heading', { level: 1, name: /Your registration/ })).toBeVisible();
  });
  await test.step('Send every document that is asked for', async () => {
    for (let i = 0; i < 12 && !(await send(seller).isVisible()); i++) {
      const left = seller.getByRole('button', { name: /items? left$/ }); await expect(left).toBeVisible(); const before = await left.innerText(); await seller.getByRole('listitem').getByRole('button', { name: 'Add', exact: true }).first().click(); const d = dialog(seller); await expect(d.getByRole('textbox').first()).toBeVisible();
      if (await d.getByLabel('Account holder').isVisible()) { await d.getByLabel('Account holder').fill('Lakshmi N'); await d.getByLabel('Account number').fill('501007654321'); await d.getByLabel('IFSC').fill('HDFC0001234'); await d.getByLabel('Bank', { exact: true }).fill('HDFC Bank'); }
      else { await d.getByLabel(/number/i).first().fill(`DOC${i}-${stamp}`); await d.locator('input[type=file]').setInputFiles(PNG); await expect(d.getByText(PNG.name)).toBeVisible(); for (const [label, day] of [['Issued on', '2026-01-10'], ['Valid until', '2028-01-10']]) if (await d.getByLabel(label).isVisible()) await d.getByLabel(label).fill(day); }
      await d.getByRole('button', { name: /^(Save|Send)/ }).click(); await expect(d).toBeHidden(); await expect(seller.getByRole('button', { name: before, exact: true })).toBeHidden();
    }
    await send(seller).click(); await expect(seller.getByText('We are checking your documents')).toBeVisible();
  });
  const review = async () => { await office.goto(`${APP.admin}/vendors/queue?q=${encodeURIComponent(name)}`); await office.getByRole('link', { name }).first().click(); await expect(office.getByRole('heading', { level: 1, name: new RegExp(name) })).toBeVisible(); };
  await test.step('The office asks for a change', async () => {
    await signIn(office, 'admin', 'compliance', '/vendors/queue'); await review(); await act(office, 'Start review'); await act(office, 'Ask for changes', 'Ask for changes', async (d) => { await d.getByRole('textbox').fill('Please check the spelling of your street.'); });
    await seller.reload(); await expect(seller.getByText('Please check the spelling of your street.').first()).toBeVisible(); await send(seller).click(); await expect(seller.getByText('We are checking your documents')).toBeVisible();
  });
  await test.step('The office checks each document and approves', async () => {
    await review(); await act(office, 'Start review'); await expect(office.getByRole('button', { name: 'Start review' })).toBeHidden(); const documents = office.getByRole('row');
    const open = documents.getByRole('button', { name: /^(Verify|Approve|Record check)$/ });
    for (let i = 0; i < 15 && (await open.count()) > 0; i++) { const n = await open.count(); const b = open.first(); const check = (await b.innerText()).includes('Record check'); await b.click(); if (check) { const d = dialog(office); await d.getByLabel('Result').selectOption({ label: 'It belongs to the business' }); await d.getByRole('button', { name: 'Save result' }).click(); await expect(d).toBeHidden(); } await expect(open).toHaveCount(n - 1); }
    await act(office, 'Approve business', /Approve/); await expect(office.getByRole('heading', { level: 1 })).toContainText('Approved');
  });
  await test.step('The seller adds a product, the office publishes it, the seller goes live', async () => {
    await seller.goto(`${APP.vendor}/products`); await act(seller, 'Add a product', 'Add a product', async (d) => {
      await d.getByLabel('Name', { exact: true }).fill(`Lakshmi can ${stamp}`); await choose(seller, d, 'Category', 'jar'); await d.getByLabel('Kind of product').selectOption({ index: 1 });
      await d.getByLabel('Size or pack').fill('20 litre'); await d.getByLabel('SKU').fill(`LKS-${stamp}`); await d.getByLabel('MRP').fill('60'); await d.getByLabel(/^(Price|Unit price)/).last().fill('55');
    });
    // A large photo is made smaller in the browser before it is uploaded.
    const large = Buffer.from(await seller.evaluate(() => { const c = document.createElement('canvas'); c.width = 2400; c.height = 1800; const g = c.getContext('2d')!; g.fillStyle = '#0a6'; g.fillRect(200, 200, 1500, 900); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
    await act(seller, 'Add a photo', 'Add photo', async (d) => { await d.locator('input[type=file]').setInputFiles({ name: 'can.png', mimeType: 'image/png', buffer: large }); await expect(d.getByText('can.webp')).toBeVisible(); await d.getByLabel('What the photo shows').fill('A 20 litre can'); });
    await expect.poll(() => seller.getByAltText('A 20 litre can').evaluate((i: HTMLImageElement) => `${i.naturalWidth}x${i.naturalHeight}`)).toBe('1600x1200');
    await act(seller, 'Send for review'); const shelf = await (await browser.newContext()).newPage(); await signIn(shelf, 'admin', 'operations', '/catalogue/moderation'); await shelf.getByRole('link', { name: `Lakshmi can ${stamp}` }).click(); await act(shelf, 'Approve'); await expect(shelf.getByRole('heading', { level: 1 })).toContainText('Active');
    await seller.goto(`${APP.vendor}/registration`); await seller.getByRole('button', { name: 'Start selling' }).click(); await expect(seller.getByText('Your business is live', { exact: true }).first()).toBeVisible();
    await expect(async () => { await office.goto(`${APP.customer}/shop?q=${encodeURIComponent(`Lakshmi can ${stamp}`)}`); await expect(office.getByRole('link', { name: `Lakshmi can ${stamp}` }).first()).toBeVisible({ timeout: 2000 }); }).toPass({ timeout: 40_000 });
  });
});
