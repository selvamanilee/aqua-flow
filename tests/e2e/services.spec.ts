import { expect, test } from '@playwright/test';
import { act, choose, Field, payOut, PNG, signIn } from './helpers';

test('a purifier visit goes from booking to warranty and the technician is paid', async ({ browser }) => {
  test.setTimeout(90_000);
  const customer = await (await browser.newContext()).newPage(); const office = await (await browser.newContext()).newPage(); let booking = '';
  await test.step('The customer books a visit', async () => {
    await signIn(customer, 'customer', 'customer2', '/services'); await customer.getByRole('link', { name: /Purifier installation/ }).click(); await customer.getByRole('link', { name: 'Choose a time' }).click();
    const day = new Date(Date.now() + (3 + Math.floor(Math.random() * 60)) * 86_400_000).toISOString().slice(0, 10); await customer.getByLabel('Day').fill(day); await customer.getByText('15:00 to 18:00').click(); await customer.getByLabel('Brand of the purifier').fill('AquaPure');
    await customer.getByRole('button', { name: 'Book this visit' }).click(); await expect(customer.getByRole('heading', { level: 1, name: 'Purifier installation' })).toBeVisible(); await expect(customer.getByText(/^SRV-/)).toBeVisible(); booking = await customer.getByText(/^SRV-/).innerText();
  });
  await test.step('The office confirms and sends a technician', async () => {
    await signIn(office, 'service', 'service', `/bookings?q=${booking}`); await office.getByRole('link', { name: booking }).click();
    await act(office, 'Confirm');
    await act(office, 'Assign a technician', 'Assign technician', async (d) => { await choose(office, d, /Technician/, 'Bala'); }); await expect(office.getByText('Bala Murugan').first()).toBeVisible();
  });
  const tech = await Field.open('9000050002'); const ticketId = (await tech.call('GET', 'service-tickets?pageSize=100')).data.find((t: any) => t.booking.bookingNo === booking).id; const job = (await tech.call('GET', `service-tickets/${ticketId}`)).serviceAssignments[0]; let work: any;
  await test.step('The technician checks and sends a price, the customer agrees', async () => {
    await tech.call('POST', `service-assignments/${job.id}/accept`); const visit = await tech.call('POST', 'service-visits', { assignmentId: job.id, latitude: 13.04, longitude: 80.23 });
    await tech.call('POST', `service-visits/${visit.id}/diagnosis`, { inputTds: 640, outputTds: 70, ph: 7.1, pressurePsi: 45, findings: 'Inlet pressure is good', recommendation: 'Fit the unit' }); await tech.call('POST', 'service-quotations', { ticketId, items: [{ kind: 'LABOUR', description: 'Fitting and testing', quantity: 1, unitPrice: '350' }] });
    await expect(customer.getByText('The price for this work')).toBeVisible({ timeout: 15_000 }); await customer.getByRole('button', { name: /^Agree to ₹413/ }).click(); await expect(customer.getByText('You agreed to the price')).toBeVisible();
  });
  await test.step('Work is finished with photos and the code of the customer', async () => {
    work = await tech.call('POST', 'work-orders', { ticketId });
    for (const kind of ['BEFORE', 'AFTER']) { const f = new FormData(); f.append('purpose', 'SERVICE_PHOTO'); f.append('file', new Blob([PNG.buffer], { type: PNG.mimeType }), PNG.name); const file = await tech.call('POST', 'files', f); await tech.call('POST', `service-tickets/${ticketId}/photos`, { fileId: file.id, kind }); }
    await expect(customer.getByText('Give this code to the technician')).toBeVisible({ timeout: 15_000 }); const code = (await customer.locator('[aria-label*=" "].num').first().innerText()).trim();
    await expect(tech.call('POST', `work-orders/${work.id}/complete`, { otp: '000000', signedByName: 'Nobody', completionNotes: 'x', paymentCollected: false })).rejects.toThrow(/CODE_WRONG/);
    await tech.call('POST', `work-orders/${work.id}/complete`, { otp: code, signedByName: 'Customer', completionNotes: 'Installed, flushed and tested.', paymentCollected: false });
  });
  await test.step('The customer pays online, confirms the work and rates the visit', async () => {
    await expect(customer.getByRole('link', { name: /^Pay ₹/ })).toBeVisible({ timeout: 15_000 }); await customer.getByRole('link', { name: /^Pay ₹/ }).click(); await customer.getByRole('button', { name: 'Simulate a payment' }).click(); await expect(customer.getByText('Payment received. Thank you.')).toBeVisible();
    await customer.getByRole('button', { name: 'Yes, confirm the work' }).click(); await act(customer, 'Rate the visit', 'Send', async (d) => { await d.getByLabel('Rating').selectOption('5'); }); await customer.getByRole('link', { name: /^Warranty until/ }).click(); await expect(customer.getByText('Purifier installation').first()).toBeVisible();
  });
  await test.step('The technician is paid for the work', async () => {
    expect(Number((await tech.call('GET', 'technicians/me/earnings')).balance)).toBeGreaterThan(0); await payOut(browser, 'Technicians', 'Bala'); expect((await tech.call('GET', 'technicians/me/earnings')).balance).toBe('0.00');
  });
});

test('a yearly plan is bought, paid and its first visit booked', async ({ page }) => {
  await signIn(page, 'customer', 'customer2', '/services'); await page.getByRole('link', { name: 'Choose this plan' }).first().click(); await page.getByLabel('Brand').fill('PureFlow'); await page.getByLabel('Model').fill('Home 8');
  await page.getByRole('button', { name: 'Go to payment' }).click(); await page.getByRole('button', { name: 'Simulate a payment' }).click(); await expect(page.getByText('Payment received, your plan is active')).toBeVisible();
  await act(page, 'Choose the day', 'Book this day'); await expect(page.getByRole('heading', { level: 1, name: 'Contract visit' })).toBeVisible();
});
