import { hmac } from '../src/core/crypto';
import { env } from '../src/core/env';
import { Actor, idempotent } from '../src/seed/client';
import { bottle, business, customer, fails, Harness, jar, start, unique } from './harness';

let h: Harness;
beforeAll(async () => { h = await start(); });
afterAll(async () => { await h.close(); });

describe('Workflow 1: vendor registration', () => {
  it('goes from registration through correction and approval to an active store, with a full history', async () => {
    const spec = business('MANUFACTURER', 'Plant');
    const owner = await h.world.startRegistration(spec);
    const early = await fails(owner.post('vendor-registration/submit'), 'INCOMPLETE');
    expect((early.details as any[]).map((d) => d.path)).toEqual(expect.arrayContaining(['PAN', 'GST', 'FSSAI', 'BANK_ACCOUNT']));
    await h.world.completeChecklist(owner);
    await owner.post('vendor-registration/submit');
    await fails(owner.patch('vendor-registration/profile', { displayName: 'x' }).then(() => owner.post('vendor-registration/activate')), 'INVALID_STATUS');
    // Nothing can be approved before each mandatory item is verified.
    await h.admin.post(`vendor-registration/${owner.vendorId}/start-review`);
    await fails(h.admin.post(`vendor-registration/${owner.vendorId}/decision`, { decision: 'APPROVED' }), 'NOT_VERIFIED');
    await h.admin.post(`vendor-registration/${owner.vendorId}/decision`, { decision: 'CHANGES_REQUESTED', remarks: 'The PAN copy is not readable' });
    expect((await owner.get('vendor-registration/current')).statusReason).toBe('The PAN copy is not readable');
    await owner.post('vendor-registration/submit');
    await h.world.review(owner.vendorId!);
    // Setup must be finished before the store goes live.
    await fails(owner.post('vendor-registration/activate'), 'SETUP_INCOMPLETE');
    await h.world.product(owner, bottle(), false);
    const active = await owner.post('vendor-registration/activate');
    expect(active.status).toBe('ACTIVE');
    const file = await h.admin.get(`vendor-registration/${owner.vendorId}`);
    expect(file.vendorApprovals.map((a: any) => a.toStatus).reverse()).toEqual(['SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'ACTIVE']);
    expect(JSON.stringify(file)).not.toContain('accountNumberEnc');
    const audit = await owner.get('audit-logs?entityType=Vendor&pageSize=50');
    expect(audit.data.map((a: any) => a.action)).toEqual(expect.arrayContaining(['Vendor.register', 'Vendor.submitted', 'Vendor.approved', 'Vendor.active']));
  });
  it('keeps a business out of the storefront until it is active and lets the platform suspend it', async () => {
    const { owner, products: [p] } = await h.world.business(business('RETAILER', 'Shop'), [bottle()]);
    expect((await h.world.anon().get(`products/by-slug/${p.slug}`)).id).toBe(p.id);
    await h.admin.post(`vendors/${owner.vendorId}/suspend`, { reason: 'Licence expired' });
    await fails(h.world.anon().get(`products/by-slug/${p.slug}`), 404);
    await fails(owner.get('vendor-orders'), 403);
    await h.admin.post(`vendors/${owner.vendorId}/restore`, { reason: 'Licence renewed' });
    expect((await h.world.anon().get(`products/by-slug/${p.slug}`)).id).toBe(p.id);
  });
});

describe('Workflow 2: water purchase', () => {
  it('splits a cart between vendors, takes one payment and credits each vendor after delivery', async () => {
    const a = await h.world.business(business('WATER_COMPANY', 'Spring'), [jar()]); const b = await h.world.business(business('RETAILER', 'Mart'), [bottle()]);
    const pa = await h.world.deliveryPartner(a.owner, 'Rider A', unique().phone); const pb = await h.world.deliveryPartner(b.owner, 'Rider B', unique().phone);
    const c = await customer(h);
    const order = await h.world.order(c, [[a.products[0].variantId, 2], [b.products[0].variantId, 6]]);
    expect(order.status).toBe('CONFIRMED');
    expect(order.vendorOrders).toHaveLength(2);
    // 2 jars at 50 plus 2 deposits of 150, 6 bottles at 18
    expect(order.grandTotal).toBe('508.00');
    const [va, vb] = [a, b].map((s) => order.vendorOrders.find((x: any) => x.vendorId === s.owner.vendorId));
    // The money is not the vendor's until the goods are delivered.
    expect((await a.owner.get('settlements/balance')).balance).toBe('0.00');
    await fails(h.world.ship(a.owner, vb.id, pa), 404);
    const d = await h.world.ship(a.owner, va.id, pa);
    await fails(pa.actor.post(`deliveries/${d.id}/complete`, { otp: '000000', receivedBy: 'Nobody' }), 'CODE_WRONG');
    expect((await a.owner.get(`vendor-orders/${va.id}`)).handoverCode).toBeUndefined();
    const code = (await c.actor.get(`orders/${order.id}`)).vendorOrders.find((x: any) => x.id === va.id).handoverCode;
    expect(code).toMatch(/^\d{6}$/);
    await pa.actor.post(`deliveries/${d.id}/complete`, { otp: code, receivedBy: 'Customer', jarsCollected: 0 });
    expect((await c.actor.get(`orders/${order.id}`)).status).toBe('PARTIALLY_DELIVERED');
    await h.world.deliver(b.owner, c.actor, order, vb.id, pb);
    const done = await c.actor.get(`orders/${order.id}`);
    expect(done.status).toBe('COMPLETED');
    expect(done.vendorOrders.every((x: any) => x.invoice?.invoiceNo)).toBe(true);
    // 100 of sales, 10% commission on the value before GST, the rider's fee, and deposits held for the customer.
    const ledger = await a.owner.get('settlements/ledger');
    expect(Object.fromEntries(ledger.data.map((e: any) => [e.entryType, `${e.direction} ${e.amount}`]))).toEqual({ SALE: 'CREDIT 100.00', COMMISSION: 'DEBIT 9.52', DELIVERY_EARNING: 'DEBIT 25.00', JAR_DEPOSIT: 'CREDIT 300.00' });
    expect((await a.owner.get('settlements/balance')).balance).toBe('365.48');
    const jars = await c.actor.get('jars');
    expect(jars.data[0]).toMatchObject({ outstanding: 2 });
    const stock = (await a.owner.get('inventory')).data[0];
    expect([stock.onHand, stock.reserved]).toEqual([98, 0]);
  });
  it('never sells more than is in stock when many customers buy at the same moment', async () => {
    const { owner, products: [p] } = await h.world.business(business('RETAILER', 'Rush'), [bottle({ stock: 5 })]);
    const buyers = await Promise.all(Array.from({ length: 8 }, () => customer(h)));
    const results = await Promise.allSettled(buyers.map((c) => h.world.order(c, [[p.variantId, 1]], 'COD')));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    const stock = (await owner.get('inventory')).data[0];
    expect([stock.onHand, stock.reserved]).toEqual([5, 5]);
  });
  it('places an order once when the same request is repeated, and rejects a key that is reused for other data', async () => {
    const { products: [p] } = await h.world.business(business('RETAILER', 'Idem'), [bottle()]);
    const c = await customer(h);
    await c.actor.post('carts/current/items', { variantId: p.variantId, quantity: 2 });
    const total = (await c.actor.post('checkout/quote')).totals.total; const key = idempotent();
    const body = { addressId: c.addressId, paymentMethod: 'COD', expectedTotal: total };
    const [one, two] = await Promise.all([c.actor.post('checkout', body, key).catch((e) => e), c.actor.post('checkout', body, key).catch((e) => e)]);
    const again = await c.actor.post('checkout', body, key);
    const ids = [one, two, again].filter((r) => r.order).map((r) => r.order.id);
    expect(new Set(ids).size).toBe(1);
    expect((await c.actor.get('orders')).meta.total).toBe(1);
    await fails(c.actor.post('checkout', { ...body, notes: 'other' }, key), 'IDEMPOTENCY_KEY_REUSED');
  });
  it('refuses a total that is no longer correct', async () => {
    const { owner, products: [p] } = await h.world.business(business('RETAILER', 'Price'), [bottle()]);
    const c = await customer(h);
    await c.actor.post('carts/current/items', { variantId: p.variantId, quantity: 1 });
    const total = (await c.actor.post('checkout/quote')).totals.total;
    await owner.put(`products/variants/${p.variantId}/prices`, { prices: [{ priceType: 'RETAIL', price: '19' }] });
    await fails(c.actor.post('checkout', { addressId: c.addressId, paymentMethod: 'COD', expectedTotal: total }), 'PRICE_CHANGED');
  });
  it('lets a failed payment be retried and refunds a cancelled order', async () => {
    const { owner, products: [p] } = await h.world.business(business('RETAILER', 'Refund'), [bottle()]);
    const c = await customer(h);
    let order = await h.world.order(c, [[p.variantId, 3]], 'ONLINE', false);
    expect(order.status).toBe('PENDING_PAYMENT');
    expect((await owner.get('vendor-orders')).meta.total).toBe(0); // unpaid orders are not work yet
    const paymentId = order.payments[0].id;
    await h.world.pay(c.actor, paymentId, 'failure');
    expect((await c.actor.get(`orders/${order.id}`)).status).toBe('PAYMENT_FAILED');
    await h.world.pay(c.actor, paymentId);
    order = await c.actor.get(`orders/${order.id}`);
    expect(order.status).toBe('CONFIRMED');
    await c.actor.post(`orders/${order.id}/cancel`, { reason: 'Ordered by mistake' });
    await h.drain();
    const refund = (await c.actor.get('refunds')).data[0];
    expect(refund).toMatchObject({ status: 'SUCCEEDED', amount: '54.00' });
    expect((await c.actor.get(`orders/${order.id}`)).status).toBe('CANCELLED');
    const stock = (await owner.get('inventory')).data[0];
    expect([stock.onHand, stock.reserved]).toEqual([500, 0]);
  });
  it('accepts only signed webhooks and captures a payment once', async () => {
    const { products: [p] } = await h.world.business(business('RETAILER', 'Hook'), [bottle()]);
    const c = await customer(h);
    const order = await h.world.order(c, [[p.variantId, 1]], 'ONLINE', false);
    const s = await c.actor.post(`payments/${order.payments[0].id}/session`);
    const payload = JSON.stringify({ eventId: `evt_${unique().id}`, kind: 'payment.captured', type: 'payment.captured', providerOrderId: s.checkout.providerOrderId, providerPaymentId: 'pay_hook', amountMinor: 1800 });
    const send = (signature: string) => fetch(`${h.base}/api/v1/payments/webhooks/sandbox`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sandbox-Signature': signature }, body: payload });
    expect((await send('0'.repeat(64))).ok).toBe(false);
    expect((await c.actor.get(`orders/${order.id}`)).status).toBe('PENDING_PAYMENT');
    const signature = hmac(payload, env().JWT_SECRET);
    expect((await Promise.all([send(signature), send(signature)])).map((r) => r.status)).toEqual([200, 200]);
    expect((await send(signature)).status).toBe(200);
    const after = await c.actor.get(`orders/${order.id}`);
    expect(after.status).toBe('CONFIRMED');
    expect(await h.system(() => h.db.paymentTransaction.count({ where: { paymentId: order.payments[0].id, type: 'CAPTURE' } }))).toBe(1);
  });
  it('collects cash on delivery and holds the partner accountable for the amount', async () => {
    const { owner, products: [p] } = await h.world.business(business('SMALL_SELLER', 'Ravi', { individual: true, gstin: undefined }), [jar()]);
    const partner = await h.world.deliveryPartner(owner, 'Rider C', unique().phone);
    const c = await customer(h);
    const order = await h.world.order(c, [[p.variantId, 1]], 'COD');
    const d = await h.world.ship(owner, order.vendorOrders[0].id, partner);
    const vo = (await c.actor.get(`orders/${order.id}`)).vendorOrders[0];
    await fails(partner.actor.post(`deliveries/${d.id}/complete`, { otp: vo.handoverCode, receivedBy: 'C', codCollected: '10' }), 'COD_MISMATCH');
    await partner.actor.post(`deliveries/${d.id}/complete`, { otp: vo.handoverCode, receivedBy: 'C', codCollected: vo.total });
    expect((await c.actor.get(`orders/${order.id}`)).payments[0].status).toBe('CAPTURED');
    // Another partner cannot see this delivery.
    const other = await h.world.deliveryPartner(owner, 'Rider D', unique().phone);
    await fails(other.actor.get(`deliveries/${d.id}`), 404);
  });
  it('checks the delivery area', async () => {
    const { products: [p] } = await h.world.business(business('RETAILER', 'Far'), [bottle()]);
    const c = await customer(h, '110001');
    await fails(h.world.order(c, [[p.variantId, 1]], 'COD'), 'CART_ISSUES');
  });
  it('lets only buyers review, once per item', async () => {
    const { owner, products: [p] } = await h.world.business(business('RETAILER', 'Review'), [bottle()]);
    const partner = await h.world.deliveryPartner(owner, 'Rider E', unique().phone); const c = await customer(h);
    const order = await h.world.order(c, [[p.variantId, 1]]);
    const orderItemId = order.vendorOrders[0].orderItems[0].id;
    await fails(c.actor.post(`products/${p.id}/reviews`, { orderItemId, rating: 5 }), 'NOT_PURCHASED');
    await h.world.deliver(owner, c.actor, order, order.vendorOrders[0].id, partner);
    await h.drain(); await h.drain();
    const asked = (await c.actor.get('notifications?filter_type=order.review')).data;
    expect(asked).toHaveLength(1); expect(asked[0].link).toBe(`/orders/${order.id}`); // the event reached its subscriber exactly once
    await c.actor.post(`products/${p.id}/reviews`, { orderItemId, rating: 4, title: 'Fresh' });
    await fails(c.actor.post(`products/${p.id}/reviews`, { orderItemId, rating: 1 }), 409);
    expect((await new Actor(h.base).get(`products/${p.id}/reviews`)).data[0].rating).toBe(4);
  });
});
