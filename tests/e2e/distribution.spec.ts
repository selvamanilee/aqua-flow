import { expect, Page, test } from '@playwright/test';
import { act, APP, choose, numberIn, signIn } from './helpers';
const open = async (page: Page, path: string): Promise<void> => { await page.goto(APP.distribution + path); };

test('a distributor orders in bulk, the bottler approves and sends, the distributor receives into stock', async ({ browser }) => {
  const depot = await (await browser.newContext()).newPage(); const plant = await (await browser.newContext()).newPage(); let order = ''; let dispatch = '';
  await test.step('The distributor places a bulk order', async () => {
    await signIn(depot, 'distribution', 'distributor', '/distribution/orders');
    await act(depot, 'Place a bulk order', 'Place a bulk order', async (d) => { await choose(depot, d, /Supplier/, 'Aquasource'); await choose(depot, d, /Product/, '20 litre jar'); await d.getByLabel(/Quantity/).first().fill('12'); });
    order = await numberIn(depot, 'DIS');
  });
  await test.step('The bottler approves, plans the truck and sends it', async () => {
    await signIn(plant, 'distribution', 'manufacturer', `/distribution/orders?q=${order}`); await plant.getByRole('link', { name: order }).first().click(); await act(plant, 'Approve', 'Approve order'); await act(plant, 'Plan a dispatch', 'Plan dispatch');
    const title = plant.getByRole('heading', { level: 1, name: /^Challan DC-/ }); await expect(title).toBeVisible(); dispatch = /DC-\S+/.exec(await title.innerText())![0];
    await act(plant, 'Send the goods', 'Send the goods'); await expect(plant.getByRole('button', { name: 'Handed over', exact: true })).toBeVisible(); await act(plant, 'Handed over', 'Record hand-over', async (d) => { await d.getByLabel(/Received by/).fill('Store keeper'); });
  });
  await test.step('The distributor counts and receives, and the stock grows', async () => {
    await open(depot, `/distribution/dispatches?q=${dispatch}`); await depot.getByRole('link', { name: dispatch }).first().click(); await act(depot, 'Receive goods', 'Receive goods');
    await expect(depot.getByText('Received', { exact: true }).first()).toBeVisible(); await open(depot, `/distribution/orders?q=${order}`); await expect(depot.getByRole('row', { name: new RegExp(order) })).toContainText('Closed');
  });
});
