import { todayIn } from '@aquaflow/shared';
import { bottle, business, customer, fails, Harness, start, unique } from './harness';

let h: Harness; let maker: any; let dist: any; let rel: any; let fromWh: string; let toWh: string; let variantId: string;
beforeAll(async () => {
  h = await start();
  maker = await h.world.business(business('MANUFACTURER', 'Maker'), [bottle({ stock: 0 })]);
  dist = await h.world.business(business('DISTRIBUTOR', 'Metro'), [bottle({ stock: 0 })]);
  variantId = maker.products[0].variantId; fromWh = await h.world.warehouse(maker.owner); toWh = await h.world.warehouse(dist.owner);
});
afterAll(async () => { await h.close(); });

async function produce(owner: any, good: number, ph: number) {
  const n = unique().id; const wh = await h.world.warehouse(owner);
  const unit = await owner.post('production/units', { warehouseId: wh, name: 'Plant 1', code: `U${n}` });
  const line = await owner.post('production/lines', { unitId: unit.id, name: 'Line 1', code: `L${n}` });
  const raw = await owner.post('production/raw-materials', { name: 'Preform', code: `PF${n}`, uom: 'pcs', unitCost: '1.5' });
  await owner.post(`production/raw-materials/${raw.id}/receipts`, { quantity: 1000 });
  const param = await owner.post('quality/parameters', { code: `PH${n}`, name: 'pH', kind: 'CHEMICAL', minValue: 6.5, maxValue: 8.5 });
  const batch = await owner.post('production/batches', { lineId: line.id, variantId, batchNo: `B${n}`, plannedQty: good });
  await owner.post(`production/batches/${batch.id}/start`);
  await fails(owner.post(`production/batches/${batch.id}/complete`, { goodQty: good, inputs: [{ rawMaterialId: raw.id, quantity: 5000 }] }), 409);
  await owner.post(`production/batches/${batch.id}/complete`, { goodQty: good, rejectedQty: 5, inputs: [{ rawMaterialId: raw.id, quantity: good + 5 }] });
  const params = (await owner.get('quality/parameters?pageSize=100')).data;
  const insp = await owner.post('quality/inspections', { batchId: batch.id, measurements: params.map((p: any) => ({ parameterId: p.id, value: p.id === param.id ? ph : 7 })) });
  return { batch, insp };
}

describe('Workflow 5: production to distributor', () => {
  it('releases stock only after quality, then ships, receives with shortage and bills what arrived', async () => {
    const bad = await produce(maker.owner, 100, 9.4);
    expect((await maker.owner.get(`production/batches/${bad.batch.id}`)).status).toBe('QUARANTINED');
    expect((await maker.owner.get('inventory')).data.reduce((a: number, i: any) => a + i.onHand, 0)).toBe(0);
    const good = await produce(maker.owner, 400, 7.2);
    expect((await maker.owner.get(`production/batches/${good.batch.id}`)).status).toBe('RELEASED');
    expect((await maker.owner.get('inventory')).data[0].onHand).toBe(400);
    expect((await maker.owner.get('quality/certificates')).data).toHaveLength(1);

    rel = await dist.owner.post('distribution/partners', { supplierTenantId: maker.owner.tenantId });
    const items = [{ variantId, quantity: 300 }];
    await fails(dist.owner.post('distribution-orders', { relationshipId: rel.id, toWarehouseId: toWh, items }), 409);
    await fails(dist.owner.patch(`distribution/partners/${rel.id}`, { status: 'ACTIVE', creditLimit: '99999', paymentTermsDays: 90, discountPct: '50' }), 404);
    await maker.owner.patch(`distribution/partners/${rel.id}`, { status: 'ACTIVE', creditLimit: '5000', paymentTermsDays: 30, discountPct: '5' });
    const order = await dist.owner.post('distribution-orders', { relationshipId: rel.id, toWarehouseId: toWh, items });
    // 300 x 11.00 less 5% plus 5% GST
    expect(order.total).toBe('3291.75');
    await fails(dist.owner.post(`distribution-orders/${order.id}/approve`, { fromWarehouseId: toWh }), 404);
    await maker.owner.post(`distribution-orders/${order.id}/approve`, { fromWarehouseId: fromWh });
    const full = await maker.owner.get(`distribution-orders/${order.id}`);
    const line = full.distributionOrderItems[0];
    await fails(maker.owner.post('dispatches', { orderId: order.id, plannedDate: todayIn(), items: [{ orderItemId: line.id, quantity: 301 }] }), 409);
    const d = await maker.owner.post('dispatches', { orderId: order.id, plannedDate: todayIn(), items: [{ orderItemId: line.id, quantity: 300 }] });
    await maker.owner.post(`dispatches/${d.id}/start`);
    expect((await maker.owner.get('inventory')).data[0]).toMatchObject({ onHand: 100, reserved: 0 });
    await maker.owner.post(`dispatches/${d.id}/deliver`, { receivedByName: 'Gate keeper' });
    const note = await dist.owner.get(`dispatches/${d.id}`);
    const itemId = note.dispatchItems[0].id;
    await fails(dist.owner.post('goods-receipts', { dispatchId: d.id, items: [{ dispatchItemId: itemId, receivedQty: 310 }] }), 400);
    await dist.owner.post('goods-receipts', { dispatchId: d.id, items: [{ dispatchItemId: itemId, receivedQty: 280, damagedQty: 10 }] });
    await fails(dist.owner.post('goods-receipts', { dispatchId: d.id, items: [{ dispatchItemId: itemId, receivedQty: 1 }] }), 409);
    const done = await dist.owner.get(`distribution-orders/${order.id}`);
    expect(done.status).toBe('CLOSED');
    // 280 good units are sellable in the distributor's own catalogue.
    const stock = (await dist.owner.get('inventory')).data.find((i: any) => i.onHand > 0);
    expect(stock.onHand).toBe(280);
    const partner = (await maker.owner.get('distribution/partners')).data[0];
    expect(Number(partner.outstanding)).toBeGreaterThan(0);
    const invoice = (await dist.owner.get('finance/invoices')).data[0];
    expect(invoice.buyerTenantId).toBe(dist.owner.tenantId);
    // Pay online: the amount due drops and the supplier is credited.
    const due = await dist.owner.post(`payments/invoices/${invoice.id}`);
    await h.world.pay(dist.owner, due.paymentId);
    expect((await dist.owner.get(`finance/invoices/${invoice.id}`)).status).toBe('PAID');
    expect((await maker.owner.get('distribution/partners')).data[0].outstanding).toBe('0.00');
  });
  it('refuses orders above the credit limit', async () => {
    const list = await dist.owner.get(`distribution/partners/${rel.id}/price-list`);
    expect(JSON.stringify(list)).toContain('10.45');
    await fails(dist.owner.post('distribution-orders', { relationshipId: rel.id, toWarehouseId: toWh, items: [{ variantId, quantity: 5000 }] }).then((o: any) => maker.owner.post(`distribution-orders/${o.id}/approve`, { fromWarehouseId: fromWh })), 409);
  });
  it('recalls a batch and blocks what is still in stock', async () => {
    const { batch } = await produce(maker.owner, 50, 7);
    const before = (await maker.owner.get('inventory')).data[0].onHand;
    await maker.owner.post(`quality/batches/${batch.id}/recall`, { reason: 'Seal defect' });
    expect(await maker.owner.get(`production/batches/${batch.id}`)).toMatchObject({ status: 'QUARANTINED', statusReason: 'Seal defect' });
    expect((await maker.owner.get('inventory')).data[0].onHand).toBe(before - 50);
  });
  it('receives two first deliveries of a new product at the same time', async () => {
    const added = await h.world.product(maker.owner, bottle({ stock: 0 })); await h.world.receive(maker.owner, added.variantId, 10);
    const drafts = await Promise.all([1, 2].map(async () => {
      const order = await dist.owner.post('distribution-orders', { relationshipId: rel.id, toWarehouseId: toWh, items: [{ variantId: added.variantId, quantity: 2 }] });
      await maker.owner.post(`distribution-orders/${order.id}/approve`, { fromWarehouseId: fromWh });
      const line = (await maker.owner.get(`distribution-orders/${order.id}`)).distributionOrderItems[0];
      const d = await maker.owner.post('dispatches', { orderId: order.id, plannedDate: todayIn(), items: [{ orderItemId: line.id, quantity: 2 }] });
      await maker.owner.post(`dispatches/${d.id}/start`); await maker.owner.post(`dispatches/${d.id}/deliver`, { receivedByName: 'Gate keeper' });
      return dist.owner.get(`dispatches/${d.id}`);
    }));
    const receipts = await Promise.all(drafts.map((d) => dist.owner.post('goods-receipts', { dispatchId: d.id, items: [{ dispatchItemId: d.dispatchItems[0].id, receivedQty: 2 }] })));
    expect(new Set(receipts.map((r) => r.goodsReceiptItems[0].variantId)).size).toBe(1);
  });
});

describe('Inventory and jars', () => {
  it('moves stock between warehouses without creating or losing any', async () => {
    const wh2 = await maker.owner.post('warehouses', { name: 'Depot', code: 'WH2' });
    const total = async () => (await maker.owner.get('inventory')).data.reduce((a: number, i: any) => a + i.onHand, 0);
    const before = await total();
    const t = await maker.owner.post('inventory/transfers', { fromWarehouseId: fromWh, toWarehouseId: wh2.id, items: [{ variantId, quantity: 30 }] });
    await maker.owner.post(`inventory/transfers/${t.id}/ship`);
    expect(await total()).toBe(before - 30);
    await maker.owner.post(`inventory/transfers/${t.id}/receive`);
    expect(await total()).toBe(before);
    await fails(maker.owner.post('inventory/adjustments', { warehouseId: fromWh, variantId, countedQty: -1, reason: 'x' }), 400);
  });
  it('refuses to refund a deposit while the jars are still out', async () => {
    const { jar } = await import('./harness');
    const s = await h.world.business(business('WATER_COMPANY', 'Jars'), [jar()]); const rider = await h.world.deliveryPartner(s.owner, 'Rider', unique().phone); const c = await customer(h);
    const order = await h.world.order(c, [[s.products[0].variantId, 2]]);
    await h.world.deliver(s.owner, c.actor, order, order.vendorOrders[0].id, rider);
    await fails(s.owner.post('jars/deposit-refunds', { customerId: c.id, amount: '150' }), 'DEPOSIT_NOT_FREE');
    // The next order needs no new deposit for jars that are swapped.
    const next = await h.world.order(c, [[s.products[0].variantId, 2]]);
    expect(next.grandTotal).toBe('100.00');
    await h.world.deliver(s.owner, c.actor, next, next.vendorOrders[0].id, rider, { jarsCollected: 2 });
    await s.owner.post('jars/returns', { customerId: c.id, quantity: 1 });
    await s.owner.post('jars/deposit-refunds', { customerId: c.id, amount: '150' });
    expect((await c.actor.get('finance/wallet')).balance).toBe('150.00');
    await fails(s.owner.post('jars/returns', { customerId: c.id, quantity: 5 }), 'TOO_MANY_JARS');
  });
});
