import { addDays, todayIn } from '@aquaflow/shared';
import { bottle, business, customer, fails, Harness, start } from './harness';

let h: Harness; let shop: any; let c: any;
beforeAll(async () => { h = await start(); shop = await h.world.business(business('WATER_COMPANY', 'Daily'), [bottle({ stock: 6 })]); c = await customer(h); });
afterAll(async () => { await h.close(); });
const base = () => ({ addressId: c.addressId, items: [{ variantId: shop.products[0].variantId, quantity: 2 }], frequency: 'DAILY', startDate: addDays(todayIn(), 1), slot: '06:00-09:00', paymentMethod: 'COD' });

describe('Subscriptions', () => {
  it('creates each delivery exactly once, honours skips and holidays, and stops on pause and cancel', async () => {
    await fails(c.actor.post('subscriptions', { ...base(), startDate: todayIn() }), 'DATE_NOT_AVAILABLE');
    const s = await c.actor.post('subscriptions', base());
    expect(s.nextDeliveryDate.slice(0, 10)).toBe(addDays(todayIn(), 1));
    await Promise.all([1, 2, 3].map(() => h.admin.post('platform/schedules/subscriptions.orders/run')));
    await Promise.all([h.worker.drain(), h.worker.drain(), h.worker.drain()]);
    let orders = (await c.actor.get('orders')).data;
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ source: 'SUBSCRIPTION', status: 'CONFIRMED' });
    const after = await c.actor.get(`subscriptions/${s.id}`);
    expect(after.nextDeliveryDate.slice(0, 10)).toBe(addDays(todayIn(), 2));
    await fails(c.actor.post(`subscriptions/${s.id}/exceptions`, { date: addDays(todayIn(), 1), action: 'SKIP' }), 'ALREADY_ORDERED');
    await c.actor.post(`subscriptions/${s.id}/exceptions`, { date: addDays(todayIn(), 2), action: 'SKIP' });
    expect((await c.actor.get(`subscriptions/${s.id}`)).nextDeliveryDate.slice(0, 10)).toBe(addDays(todayIn(), 3));
    await shop.owner.post('holidays', { date: addDays(todayIn(), 3), name: 'Plant closed' });
    await c.actor.patch(`subscriptions/${s.id}`, { skipHolidays: true });
    expect((await c.actor.get(`subscriptions/${s.id}`)).nextDeliveryDate.slice(0, 10)).toBe(addDays(todayIn(), 4));
    await c.actor.post(`subscriptions/${s.id}/pause`, { from: todayIn() });
    expect((await c.actor.get(`subscriptions/${s.id}`)).status).toBe('PAUSED');
    await c.actor.post(`subscriptions/${s.id}/resume`);
    await c.actor.post(`subscriptions/${s.id}/cancel`, { reason: 'Moving' });
    await fails(c.actor.post(`subscriptions/${s.id}/resume`), 'SUBSCRIPTION_ENDED');
    await h.admin.post('platform/schedules/subscriptions.orders/run'); await h.drain();
    orders = (await c.actor.get('orders')).data;
    expect(orders).toHaveLength(1);
  });
  it('records a failed delivery and tells the customer when stock runs out', async () => {
    const other = await customer(h);
    const s = await other.actor.post('subscriptions', { ...base(), addressId: other.addressId, items: [{ variantId: shop.products[0].variantId, quantity: 50 }] });
    await h.admin.post('platform/schedules/subscriptions.orders/run'); await h.drain();
    const after = await other.actor.get(`subscriptions/${s.id}`);
    expect(after.subscriptionOccurrences[0]).toMatchObject({ status: 'FAILED' });
    expect((await other.actor.get('notifications')).data.map((n: any) => n.type)).toContain('subscription.failed');
  });
});
