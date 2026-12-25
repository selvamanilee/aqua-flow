import { expect, test } from '@playwright/test';
import { act, APP, choose, eventually, Field, numberIn, signIn } from './helpers';

test('a customer buys jars, pays, receives them against the code and reviews them', async ({ browser }) => {
  const customer = await (await browser.newContext()).newPage(); const seller = await (await browser.newContext()).newPage();
  await test.step('A guest fills the cart and signs in without losing it', async () => {
    await customer.goto(APP.customer); await customer.getByLabel('Your PIN code').fill('600017'); await customer.getByRole('button', { name: 'Check' }).click();
    await customer.goto(`${APP.customer}/shop?q=Aquasource`); await customer.getByRole('link', { name: 'Aquasource 20 litre jar' }).click(); await expect(customer.getByText('Delivered to 600017')).toBeVisible();
    await customer.getByRole('button', { name: 'One more' }).click(); await customer.getByRole('button', { name: 'Add to cart' }).click(); await customer.goto(`${APP.customer}/cart`); await expect(customer.getByText('Sold by Aquasource Bottlers')).toBeVisible();
    await signIn(customer, 'customer', 'customer2', '/cart'); await expect(customer.getByRole('heading', { name: 'Aquasource Bottlers' })).toBeVisible(); await expect(customer.getByText(/Deposit ₹300 for 2 new jars|No deposit/)).toBeVisible();
  });
  let order = '';
  await test.step('The order is confirmed only after the payment is verified', async () => {
    await customer.getByRole('link', { name: 'Go to checkout' }).click(); await customer.getByRole('button', { name: /^Pay ₹/ }).click(); await expect(customer.getByText('This is a payment simulator')).toBeVisible();
    await customer.getByRole('button', { name: 'Simulate a refusal' }).click(); await expect(customer.getByText('The payment did not go through')).toBeVisible();
    await customer.getByRole('button', { name: 'Simulate a payment' }).click(); await expect(customer.getByText('Payment received, your order is confirmed')).toBeVisible();
    order = await numberIn(customer, 'ORD');
  });
  await test.step('The seller accepts, packs and assigns a rider', async () => {
    await signIn(seller, 'vendor', 'manufacturer', `/orders?q=${order}`); await seller.getByRole('link', { name: new RegExp(order) }).first().click();
    await act(seller, 'Accept'); await act(seller, 'Mark as packed'); await expect(seller.getByText('Packed', { exact: true }).first()).toBeVisible();
    await act(seller, 'Assign a rider', /Assign/, async (d) => { await choose(seller, d, /Rider/, 'Karthik'); });
  });
  const rider = await Field.open('9000040001'); let delivery: any;
  await test.step('The rider starts and the customer sees the code', async () => {
    const mine = await rider.call('GET', 'deliveries/mine?pageSize=100'); delivery = (mine.data ?? mine).find((d: any) => d.vendorOrder.vendorOrderNo.startsWith(order)); expect(delivery).toBeTruthy();
    await rider.call('POST', `deliveries/${delivery.id}/accept`); await rider.call('POST', `deliveries/${delivery.id}/start`);
    await expect(customer.getByText('Give this code to the rider')).toBeVisible({ timeout: 15_000 }); // arrives by itself, without loading the page again
    await expect(rider.call('POST', `deliveries/${delivery.id}/complete`, { otp: '000000', receivedBy: 'Nobody', codCollected: '0' })).rejects.toThrow(/CODE_WRONG/);
    const code = (await customer.locator('[aria-label*=" "].num').first().innerText()).trim(); await rider.call('POST', `deliveries/${delivery.id}/complete`, { otp: code, receivedBy: 'Customer', codCollected: '0' });
  });
  await test.step('The customer reviews the product and finds invoice and jars', async () => {
    await eventually(customer, async () => { await expect(customer.getByRole('button', { name: 'Review' })).toBeVisible({ timeout: 2000 }); });
    await act(customer, 'Review', 'Publish review', async (d) => { await d.getByLabel('Rating').selectOption('5'); await d.getByLabel('In a few words').fill('Fresh'); }); await expect(customer.getByText('You gave 5 of 5')).toBeVisible();
    await eventually(customer, async () => { await expect(customer.getByRole('link', { name: /^Invoice INV/ })).toBeVisible({ timeout: 2000 }); }); await customer.goto(`${APP.customer}/jars`); await expect(customer.getByRole('heading', { name: 'Aquasource Bottlers' })).toBeVisible();
  });
  await test.step('The seller sees the earnings', async () => { await seller.goto(`${APP.vendor}/settlements/ledger`); await expect(seller.getByText(new RegExp(order)).first()).toBeVisible(); });
});
