import { AxeBuilder } from '@axe-core/playwright';
import { Browser, expect, Page, test } from '@playwright/test';
import { APP, Field, mail, PASSWORD, PNG } from './helpers';

const PHONE = { viewport: { width: 393, height: 852 }, hasTouch: true, geolocation: { latitude: 13.0418, longitude: 80.2341 }, permissions: ['geolocation'] };
const today = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()); const inDays = (n: number): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + n * 86_400_000));
async function open(browser: Browser, app: 'rider' | 'technician', phone: string): Promise<Page> {
  const page = await (await browser.newContext(PHONE)).newPage(); await page.goto(APP[app]); await page.getByLabel('Phone or email').fill(phone); await page.getByLabel('Password', { exact: true }).fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click(); await expect(page.getByRole('tab', { name: 'Earnings' })).toBeVisible(); return page;
}
/** Earlier screens stay in the document while they are hidden, so look only at what is visible. */
const seen = (page: Page, text: string | RegExp) => page.getByText(text).filter({ visible: true }).first();
const photo = async (page: Page, name: 'Take photo' | 'Choose', nth = 0): Promise<void> => { const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name }).nth(nth).click(); await (await chooser).setFiles(PNG); };

/** A paid-on-delivery order that is packed and given to a rider. */
async function stop(line: string): Promise<{ customer: Field; orderId: string; deliveryId: string; total: string }> {
  const customer = await Field.open(mail('corporate'), 'customer'); const seller = await Field.open(mail('manufacturer')); const address = await customer.call('POST', 'customers/me/addresses', { line1: line, city: 'Chennai', state: 'Tamil Nadu', postalCode: '600017', contactName: 'Priya Subramanian', phone: '9000060001', label: line.slice(0, 20) });
  const jar = (await customer.call('GET', 'search?q=Aquasource%2020%20litre%20jar')).data[0]; const product = await customer.call('GET', `products/by-slug/${jar.slug}`); await customer.call('DELETE', 'carts/current'); await customer.call('POST', 'carts/current/items', { variantId: product.productVariants[0].id, quantity: 2 });
  const quote = await customer.call('POST', 'checkout/quote', {}); const { order } = await customer.call('POST', 'checkout', { addressId: address.id, paymentMethod: 'COD', deliverySlot: '09:00-12:00', expectedTotal: quote.totals.total }); const vendorOrder = (await customer.call('GET', `orders/${order.id}`)).vendorOrders[0];
  await seller.call('POST', `vendor-orders/${vendorOrder.id}/accept`); await seller.call('POST', `vendor-orders/${vendorOrder.id}/pack`); const partner = (await seller.call('GET', 'delivery-partners?q=Karthik')).data[0];
  const d = await seller.call('POST', 'deliveries', { vendorOrderId: vendorOrder.id, partnerId: partner.id, scheduledDate: today(), slot: '09:00-12:00' }); return { customer, orderId: order.id, deliveryId: d.id, total: vendorOrder.total };
}
const codeOf = async (s: { customer: Field; orderId: string }): Promise<string> => (await s.customer.call('GET', `orders/${s.orderId}`)).vendorOrders[0].handoverCode;
const statusOf = async (s: { customer: Field; orderId: string }): Promise<string> => (await s.customer.call('GET', `orders/${s.orderId}`)).vendorOrders[0].status;

test('a rider delivers without a connection, and it counts only once the server has checked the code', async ({ browser }) => {
  const rider = await open(browser, 'rider', '9000040001'); const line = `${Date.now() % 100000} Pillaiyar Koil Street`;
  const s = await stop(line);
  await test.step('A new stop arrives by itself and is accepted', async () => {
    await rider.getByRole('button', { name: new RegExp(line) }).click({ timeout: 15_000 }); await rider.getByRole('button', { name: 'Accept this stop' }).click(); await rider.getByRole('button', { name: 'Goods loaded, start' }).click(); await expect(rider.getByRole('button', { name: 'Hand over' })).toBeVisible();
    await expect.poll(() => statusOf(s)).toBe('OUT_FOR_DELIVERY');
  });
  const code = await codeOf(s);
  await test.step('A wrong code is refused on the spot', async () => {
    await rider.getByRole('button', { name: 'Hand over' }).click(); await rider.getByLabel('Code from the customer').fill(code === '111111' ? '222222' : '111111'); await rider.getByRole('button', { name: 'Finish delivery' }).click(); await expect(seen(rider, /^Collect ₹.* first/)).toBeVisible();
    await rider.getByRole('checkbox', { name: /in cash$/ }).click(); await rider.getByRole('button', { name: 'Finish delivery' }).click(); await expect(seen(rider, /This code is not correct/)).toBeVisible();
  });
  await test.step('Without a connection the handover is saved but not called delivered', async () => {
    await rider.context().setOffline(true); await rider.getByLabel('Code from the customer').fill(code); await rider.getByRole('button', { name: 'Fewer: Empty jars taken back' }).click(); await photo(rider, 'Choose'); await expect(rider.getByRole('button', { name: 'Remove' })).toBeVisible(); await rider.getByRole('button', { name: 'Save delivery' }).click();
    await expect(seen(rider, '1 step is waiting to be sent')).toBeVisible(); await expect(seen(rider, 'Handed over, not confirmed')).toBeVisible(); expect(await statusOf(s)).toBe('OUT_FOR_DELIVERY');
    await rider.getByRole('button', { name: /1 step is waiting to be sent/ }).filter({ visible: true }).click(); await expect(seen(rider, 'None of this is confirmed yet')).toBeVisible(); await rider.getByRole('button', { name: 'Back' }).click();
  });
  await test.step('With a connection it is sent once and confirmed', async () => {
    await rider.context().setOffline(false); await expect(seen(rider, '1 step is waiting to be sent')).toBeHidden({ timeout: 35_000 }); await expect.poll(() => statusOf(s)).toMatch(/DELIVERED|COMPLETED/);
    const done = await (await Field.open('9000040001')).call('GET', `deliveries/${s.deliveryId}`); expect(done).toMatchObject({ status: 'DELIVERED', jarsCollected: 1 }); expect(done.deliveryProofs.map((p: any) => p.kind).sort()).toEqual(['OTP', 'PHOTO']);
    await rider.getByRole('tab', { name: 'Earnings' }).click(); await expect(seen(rider, /^Delivery ORD-/)).toBeVisible();
  });
});

/** A booked visit with an accepted technician, straight from the API. */
async function job(kind: RegExp, day: number): Promise<{ customer: Field; bookingId: string; ticketId: string; no: string }> {
  const customer = await Field.open(mail('customer'), 'customer'); const office = await Field.open(mail('service')); const services = await customer.call('GET', 'service-catalog?pageSize=50'); const service = services.data.find((x: any) => kind.test(x.serviceType)); const address = (await customer.call('GET', 'customers/me/addresses')).find((a: any) => a.postalCode === '600017');
  const tech = (await office.call('GET', 'technicians?q=Arun')).data[0]; const slots = ['06:00-09:00', '09:00-12:00', '12:00-15:00', '15:00-18:00', '18:00-21:00']; let why = '';
  for (let i = 0; i < 14; i++) {
    const booking = await customer.call('POST', 'service-bookings', { serviceProductId: service.id, addressId: address.id, scheduledDate: inDays(day + i), slot: slots[i % 5], assetDetails: { brand: 'AquaPure', model: 'Home 8' } }).catch((e: Error) => { why = e.message; return null; }); if (!booking) continue;
    if (booking.status === 'REQUESTED') await office.call('POST', `service-bookings/${booking.id}/confirm`); const full = await customer.call('GET', `service-bookings/${booking.id}`);
    const given = await office.call('POST', 'service-assignments', { ticketId: full.serviceTicket.id, technicianId: tech.id }).catch((e: Error) => { why = e.message; return null; }); if (given) return { customer, bookingId: booking.id, ticketId: full.serviceTicket.id, no: full.serviceTicket.ticketNo };
  }
  throw new Error(`No free slot: ${why}`);
}
const ticket = async (id: string): Promise<any> => (await Field.open('9000050001')).call('GET', `service-tickets/${id}`);

test('a technician works through a visit in a place without a connection', async ({ browser }) => {
  test.setTimeout(90_000); const j = await job(/INSTALLATION/, 20 + (Date.now() % 25)); const tech = await open(browser, 'technician', '9000050001'); await expect(tech.getByRole('heading', { level: 1, name: /job|jobs/ })).toBeVisible();
  await test.step('Every step is kept on the phone', async () => {
    await tech.goto(`${APP.technician}/job/${j.ticketId}`); await expect(tech.getByRole('button', { name: 'Accept this job' })).toBeVisible(); await tech.context().setOffline(true);
    await tech.getByRole('button', { name: 'Accept this job' }).click(); await tech.getByRole('button', { name: 'I have arrived' }).click(); await tech.getByRole('button', { name: 'Record what I found' }).click(); await tech.getByRole('button', { name: 'Save findings' }).click(); await expect(seen(tech, 'Describe what you found')).toBeVisible();
    await tech.getByLabel('What did you find?').fill('Good pressure, high TDS'); await tech.getByLabel('What has to be done?').fill('Fit the new unit'); await tech.getByLabel('TDS before').fill('640'); await tech.getByRole('button', { name: 'Save findings' }).click();
    await tech.getByRole('button', { name: 'Start the work' }).click(); await expect(tech.getByRole('button', { name: 'Finish the job' })).toBeDisabled(); await photo(tech, 'Choose'); await expect(seen(tech, '1 before the work')).toBeVisible(); await photo(tech, 'Choose'); await expect(seen(tech, '1 of the finished work')).toBeVisible();
    await expect(seen(tech, '6 steps are waiting to be sent')).toBeVisible(); expect((await ticket(j.ticketId)).status).toBe('ASSIGNED');
  });
  await test.step('They reach the server in order', async () => {
    await tech.context().setOffline(false); await expect(seen(tech, /waiting to be sent/)).toBeHidden({ timeout: 40_000 }); const t = await ticket(j.ticketId); expect(t.status).toBe('WORK_IN_PROGRESS'); expect(t.servicePhotos.map((p: any) => p.kind).sort()).toEqual(['AFTER', 'BEFORE']); expect(t.serviceDiagnosises[0]).toMatchObject({ inputTds: '640.00' });
  });
  await test.step('A part is taken from stock and the customer approves the work', async () => {
    await tech.getByRole('button', { name: 'Add a part' }).click(); await tech.getByLabel('Search parts').fill('sediment'); await tech.getByRole('button', { name: /^Sediment filter/ }).first().click(); await tech.getByRole('button', { name: /^Use 1 × Sediment/ }).click(); await expect(seen(tech, 'Sediment filter, 10 inch')).toBeVisible();
    await tech.getByRole('button', { name: 'Finish the job' }).click(); await tech.getByLabel('Code from the customer').fill((await j.customer.call('GET', `service-bookings/${j.bookingId}`)).handoverCode); await tech.getByLabel('What did you do?').fill('Installed, flushed and tested.'); await tech.getByRole('checkbox', { name: /in cash$/ }).click(); await tech.getByRole('button', { name: 'Finish the job' }).click();
    await expect.poll(async () => (await ticket(j.ticketId)).status).toMatch(/COMPLETED|CLOSED/); expect((await j.customer.call('GET', `service-bookings/${j.bookingId}`)).totalAmount).not.toBe('0.00');
  });
});

test('a technician sends a price and the page follows the answer of the customer', async ({ browser }) => {
  test.setTimeout(90_000); const j = await job(/REPAIR/, 50 + (Date.now() % 25)); const tech = await open(browser, 'technician', '9000050001'); await tech.goto(`${APP.technician}/job/${j.ticketId}`);
  await tech.getByRole('button', { name: 'Accept this job' }).click(); await tech.getByRole('button', { name: 'I have arrived' }).click(); await tech.getByRole('button', { name: 'Record what I found' }).click(); await tech.getByLabel('What did you find?').fill('The membrane is worn'); await tech.getByLabel('What has to be done?').fill('Replace the filter'); await tech.getByRole('button', { name: 'Save findings' }).click();
  await tech.getByRole('button', { name: 'Send a price' }).click(); await tech.getByLabel('Price each, before GST').fill('350'); await tech.getByRole('button', { name: 'Add a part' }).click(); await tech.getByRole('button', { name: /^Sediment filter/ }).first().click(); await tech.getByLabel('Price each, before GST').nth(1).fill('240'); await tech.getByRole('button', { name: /^Send ₹696\.20/ }).click();
  await expect(seen(tech, 'Waiting for the customer')).toBeVisible(); const quote = (await ticket(j.ticketId)).serviceQuotations[0]; expect(quote.total).toBe('696.20');
  await j.customer.call('POST', `service-quotations/${quote.id}/decision`, { decision: 'APPROVED' }); await tech.getByRole('button', { name: 'Start the work' }).click({ timeout: 15_000 }); await tech.getByRole('button', { name: /^Fit 1 × Sediment/ }).click(); await expect(tech.getByRole('button', { name: /^Fit 1/ })).toBeHidden();
  await tech.goto(`${APP.technician}/availability`); await expect(tech.getByRole('checkbox').first()).toBeChecked();
});

test('the mobile apps keep others out and forget everything on sign-out', async ({ browser }) => {
  const page = await (await browser.newContext(PHONE)).newPage(); await page.goto(APP.rider); await page.getByLabel('Phone or email').fill('9000050001'); await page.getByLabel('Password', { exact: true }).fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click(); await expect(page.getByRole('heading', { name: 'You are not a delivery partner yet' })).toBeVisible(); await page.getByRole('button', { name: 'Sign out' }).click(); await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  const rider = await open(browser, 'rider', '9000040004'); await rider.getByRole('tab', { name: 'Account' }).click(); await rider.getByRole('button', { name: 'Sign out' }).click(); await expect(rider.getByRole('button', { name: 'Sign in' })).toBeVisible();
  const left = await rider.evaluate(() => new Promise<string[]>((resolve) => { const r = indexedDB.open('aquaflow-mobile'); r.onsuccess = () => { const k = r.result.transaction('kv').objectStore('kv').getAllKeys(); k.onsuccess = () => resolve(k.result.map(String)); }; })); expect(left).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) test(`mobile screens are accessible in the ${scheme} theme`, async ({ browser }) => {
  for (const [app, phone, pages] of [['rider', '9000040001', ['/', '/earnings', '/account', '/bank', '/notices']], ['technician', '9000050001', ['/', '/earnings', '/account', '/availability']]] as const) {
    const page = await open(browser, app, phone); await page.emulateMedia({ colorScheme: scheme });
    for (const path of pages) { await page.goto(APP[app] + path); await expect(page.getByRole('heading').first()).toBeVisible(); await expect(page.getByLabel('Loading')).toHaveCount(0); const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze(); expect(violations.map((v) => `${app}${path} ${v.id}: ${v.nodes[0].html.slice(0, 160)}`)).toEqual([]); }
    await page.context().close();
  }
});
