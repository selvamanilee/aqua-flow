import type { INestApplicationContext } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addDays, todayIn } from '@aquaflow/shared';
import { runWith } from '../core/context';
import { Db } from '../core/db';
import { WorkerService } from '../core/jobs';
import { Actor, idempotent } from './client';
import { seedAdmin } from './reference';
import { seedVolume } from './volume';
import { BusinessSpec, Product, ProductSpec, World } from './world';

const mail = (name: string): string => `${name}@aquaflow.example`;
const ART = join(__dirname, '../../assets/demo');
const PINS = ['600017', '600020', '600041', '600004', '600090'];
type P = ProductSpec & { art?: string };

const jar20 = (brand: string, sku: string, price: string, wholesale: string): P => ({ name: `${brand} 20 litre jar`, brand, category: 'water-jars', type: 'WATER_JAR', sku, variant: '20 litre', mrp: String(Number(price) + 10), price, wholesale, jar: true, deposit: '150', volumeMl: 20000, stock: 400, art: 'jar', description: 'Purified drinking water in a returnable food-grade jar. The deposit comes back when you return the jar.', attributes: { TDS: '80–120 mg/L', Treatment: 'RO, UV and ozone' } });
const BUSINESSES: { spec: BusinessSpec; products: P[] }[] = [
  { spec: { name: 'Aquasource Bottlers', type: 'MANUFACTURER', owner: 'Meena Raghavan', email: mail('manufacturer'), phone: '9000010001', gstin: '33AAQCA1234F1Z5', description: 'ISO-run bottling plant in Ambattur supplying jars, bottles and cases across Chennai.', areas: PINS },
    products: [jar20('Aquasource', 'AQS-JAR-20', '50', '32'),
      { name: 'Aquasource 1 litre bottle', brand: 'Aquasource', category: 'packaged-water', type: 'WATER_BOTTLE', sku: 'AQS-BTL-1L', variant: '1 litre', mrp: '20', price: '18', wholesale: '10', volumeMl: 1000, stock: 2400, art: 'bottle', description: 'Sealed one litre bottle for the table, the car or the office.' },
      { name: 'Aquasource 500 ml case', brand: 'Aquasource', category: 'bulk-water', type: 'WATER_BOTTLE', sku: 'AQS-CASE-500', variant: 'Case of 24', mrp: '240', price: '210', wholesale: '150', volumeMl: 500, packSize: 24, stock: 300, art: 'case', description: 'Twenty-four half-litre bottles, shrink-wrapped for events and meetings.' }] },
  { spec: { name: 'Neerja Springs', type: 'WATER_COMPANY', owner: 'Arvind Menon', email: mail('water'), phone: '9000010002', gstin: '33AANCN5678K1Z2', description: 'Family-run water company with its own delivery fleet in south Chennai.', areas: PINS },
    products: [jar20('Neerja', 'NRJ-JAR-20', '60', '40'),
      { name: 'Neerja 5 litre can', brand: 'Neerja', category: 'packaged-water', type: 'WATER_BOTTLE', sku: 'NRJ-CAN-5L', variant: '5 litre', mrp: '75', price: '68', wholesale: '48', volumeMl: 5000, stock: 260, art: 'can', description: 'Five litres with a carry handle and a tap-friendly neck.' },
      { name: 'Neerja 2 litre bottle', brand: 'Neerja', category: 'packaged-water', type: 'WATER_BOTTLE', sku: 'NRJ-BTL-2L', variant: '2 litre', mrp: '35', price: '32', wholesale: '21', volumeMl: 2000, stock: 600, art: 'large', description: 'The family-size bottle for lunch and dinner.' }] },
  { spec: { name: 'Metro Water Distribution', type: 'DISTRIBUTOR', owner: 'Farah Khan', email: mail('distributor'), phone: '9000010003', gstin: '33AAECM9012L1Z8', description: 'Regional distributor for shops, canteens and hotels.', areas: ['600017', '600020'] },
    products: [{ name: 'Metro 1 litre case', brand: 'Metro', category: 'bulk-water', type: 'WATER_BOTTLE', sku: 'MET-CASE-1L', variant: 'Case of 12', mrp: '220', price: '195', wholesale: '140', volumeMl: 1000, packSize: 12, stock: 200, art: 'case', description: 'Twelve one litre bottles for canteens and shops.' }] },
  { spec: { name: 'Coastal Wholesale', type: 'WHOLESALER', owner: 'Joseph Mathew', email: mail('wholesaler'), phone: '9000010004', gstin: '33AAGCC3456M1Z1', description: 'Bulk packs for retailers and caterers.', areas: ['600041', '600090'] },
    products: [{ name: 'Coastal 250 ml case', brand: 'Coastal', category: 'bulk-water', type: 'WATER_BOTTLE', sku: 'CST-CASE-250', variant: 'Case of 48', mrp: '340', price: '299', wholesale: '230', volumeMl: 250, packSize: 48, stock: 150, art: 'case', description: 'Small bottles in bulk for weddings and conferences.' }] },
  { spec: { name: 'Adyar Water Point', type: 'RETAILER', owner: 'Lakshmi Iyer', email: mail('retailer'), phone: '9000010005', gstin: '33AAHFA7890N1Z4', description: 'Neighbourhood shop for water, stands and pumps.', areas: ['600020', '600041', '600017'] },
    products: [{ name: 'Rechargeable jar pump', brand: 'PourEasy', category: 'dispensers', type: 'ACCESSORY', sku: 'ADY-PUMP-01', variant: 'USB-C', mrp: '899', price: '649', gst: '18', hsn: '8413', stock: 45, art: 'pump', description: 'Fits any 20 litre jar and pours a glass in eight seconds. One charge lasts about six jars.' },
      { name: 'Steel jar stand', brand: 'PourEasy', category: 'dispensers', type: 'ACCESSORY', sku: 'ADY-STAND-01', variant: 'Standard', mrp: '750', price: '590', gst: '18', hsn: '7323', stock: 30, art: 'stand', description: 'Powder-coated stand with a tilt lock, so the last litre is easy to pour.' }] },
  { spec: { name: 'Ravi Water Supply', type: 'SMALL_SELLER', owner: 'Ravi Kumar', email: mail('seller'), phone: '9000010006', individual: true, description: 'Early morning jar delivery in T. Nagar by Ravi and his two riders.', areas: ['600017', '600004'] },
    products: [{ ...jar20('Ravi', 'RVI-JAR-20', '45', '35'), stock: 90, gst: '5' }] },
  { spec: { name: 'PureFlow RO Care', type: 'RO_SERVICE_PROVIDER', owner: 'Sanjay Pillai', email: mail('service'), phone: '9000010007', gstin: '33AAJCP2345Q1Z7', description: 'Installation, repair and yearly care for every purifier brand.', areas: PINS },
    products: [{ name: 'PureFlow Home 8 purifier', brand: 'PureFlow', category: 'ro-purifiers', type: 'RO_PURIFIER', sku: 'PFL-HOME-8', variant: '8 litre, RO + UV', mrp: '15900', price: '12490', gst: '18', stock: 18, art: 'purifier', description: 'Seven-stage purifier with a mineral cartridge and an 8 litre tank. Made for borewell and mixed supply up to 1,800 mg/L TDS.', attributes: { Capacity: '8 litres', Stages: '7', 'Max. input TDS': '1,800 mg/L' } },
      { name: 'Sediment filter, 10 inch', brand: 'PureFlow', category: 'filters-membranes', type: 'FILTER', sku: 'PFL-SED-10', variant: '10 inch', mrp: '300', price: '260', gst: '18', stock: 120, art: 'filter', description: 'Five micron spun filter. Change it every six months.' },
      { name: 'RO membrane, 80 GPD', brand: 'PureFlow', category: 'filters-membranes', type: 'FILTER', sku: 'PFL-MEM-80', variant: '80 GPD', mrp: '1800', price: '1490', gst: '18', stock: 40, art: 'membrane', description: 'Fits most home purifiers. Change it when the output TDS climbs above 150.' }] },
];
const PLATFORM: [name: string, code: string, role: string, phone: string][] = [
  ['Kavya Nair', 'operations', 'OPERATIONS_ADMIN', '9000020001'], ['Rahul Desai', 'finance', 'FINANCE_ADMIN', '9000020002'], ['Anita Bose', 'compliance', 'COMPLIANCE_ADMIN', '9000020003'],
  ['Imran Sheikh', 'support', 'SUPPORT_ADMIN', '9000020004'], ['Divya Rao', 'servicemanager', 'SERVICE_MANAGER', '9000020005'], ['Thomas George', 'distributionmanager', 'DISTRIBUTION_MANAGER', '9000020006'],
];

/** Builds a small, consistent market in Chennai by using the platform the way people would. No record is written past the business rules. */
export async function seedDemo(app: INestApplicationContext, base: string, password: string): Promise<void> {
  const db = app.get<Db>(Db); const worker = app.get(WorkerService); const today = todayIn();
  const system = <T>(fn: () => Promise<T>): Promise<T> => runWith({ mode: 'system' }, async () => fn());
  if (await system(() => db.user.findUnique({ where: { email: mail('manufacturer') } }))) { console.log('Demo data already exists'); return; }
  await system(() => seedAdmin(db, mail('admin'), password));
  const admin = (await new Actor(base, 'Administrator').login(mail('admin'), password)).as('platform');
  const w = new World(base, admin, password);
  const step = async <T>(name: string, fn: () => Promise<T>): Promise<T> => { const t = Date.now(); const r = await fn(); console.log(`  ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); return r; };

  const photo = async (owner: Actor, productId: string, p: P): Promise<void> => {
    const file = join(ART, `${p.art}.webp`); if (!p.art || !existsSync(file)) return;
    const f = await owner.upload('PRODUCT_IMAGE', readFileSync(file), `${p.art}.webp`); await owner.post(`products/${productId}/images`, { fileId: f.id, altText: p.name });
  };
  const staff = await step('platform team', async () => { const out: Record<string, Actor> = {}; for (const [name, code, role, phone] of PLATFORM) out[code] = await w.platformUser(name, mail(code), phone, role); return out; });
  const shops = await step('seven businesses with products', async () => {
    const out: Record<string, { owner: Actor; products: Product[] }> = {};
    await Promise.all(BUSINESSES.map(async ({ spec, products }) => {
      const b = await w.business(spec, products);
      for (const [i, p] of products.entries()) await photo(b.owner, b.products[i].id, p);
      out[spec.type] = b;
    }));
    return out;
  });
  const { MANUFACTURER: maker, WATER_COMPANY: water, DISTRIBUTOR: metro, WHOLESALER: coastal, SMALL_SELLER: ravi, RO_SERVICE_PROVIDER: ro, RETAILER: adyar } = shops;

  await step('businesses waiting for review', async () => {
    const pending = await w.startRegistration({ name: 'Cauvery Fresh Water', type: 'WATER_COMPANY', owner: 'Nandini Das', email: mail('pending'), phone: '9000010008', gstin: '33AAKCC4567R1Z3', description: 'New plant in Kanchipuram.' });
    await w.completeChecklist(pending); await pending.post('vendor-registration/submit');
    const draft = await w.startRegistration({ name: 'ClearDrop Services', type: 'RO_SERVICE_PROVIDER', owner: 'Vikram Shah', email: mail('draft'), phone: '9000010009', gstin: '33AALCC5678S1Z6' });
    await w.completeChecklist(draft); await draft.post('vendor-registration/submit');
    await admin.post(`vendor-registration/${draft.vendorId}/start-review`);
    const doc = (await admin.get(`vendor-registration/${draft.vendorId}`)).vendorDocuments[0];
    await admin.post(`vendor-registration/documents/${doc.id}/decision`, { decision: 'REJECTED', reason: 'The photo is blurred. Upload a clear scan.' });
    await admin.post(`vendor-registration/${draft.vendorId}/decision`, { decision: 'CHANGES_REQUESTED', remarks: 'One document needs a clearer copy' });
  });

  const people = await step('branch, warehouse, fleet and technicians', async () => {
    await maker.owner.post('users/members', { fullName: 'Suresh Babu', email: mail('branch'), phone: '9000030001', roleCode: 'BRANCH_MANAGER', title: 'Branch manager' });
    await maker.owner.post('users/members', { fullName: 'Geetha Mohan', email: mail('warehouse'), phone: '9000030002', roleCode: 'WAREHOUSE_MANAGER', title: 'Warehouse manager' });
    await maker.owner.post('users/members', { fullName: 'Prakash Raj', email: mail('fleet'), phone: '9000030003', roleCode: 'FLEET_MANAGER', title: 'Fleet manager' });
    await ro.owner.post('users/members', { fullName: 'Revathi Krishnan', email: mail('servicedesk'), phone: '9000030004', roleCode: 'BRANCH_MANAGER', title: 'Service desk manager' });
    await ro.owner.post('users/members', { fullName: 'Mohan Das', email: mail('servicestore'), phone: '9000030005', roleCode: 'WAREHOUSE_MANAGER', title: 'Spare parts manager' });
    await metro.owner.post('users/members', { fullName: 'Yusuf Ali', email: mail('dispatch'), phone: '9000030006', roleCode: 'BRANCH_MANAGER', title: 'Dispatch manager' });
    await Promise.all(['branch', 'warehouse', 'fleet', 'servicedesk', 'servicestore', 'dispatch'].map((x) => w.activate(mail(x))));
    const van = await maker.owner.post('vehicles', { registrationNo: 'TN09AB1234', type: 'Van', capacityJars: 80, capacityKg: 1600, insuranceExpiry: addDays(today, 200) });
    await maker.owner.post('vehicles', { registrationNo: 'TN09CD5678', type: 'Truck', capacityJars: 240, capacityKg: 5000, insuranceExpiry: addDays(today, 24) });
    const [rider, driver, waterRider, raviRider, techA, techB] = await Promise.all([
      w.deliveryPartner(maker.owner, 'Karthik S', '9000040001'), w.deliveryPartner(maker.owner, 'Manoj P', '9000040002', 'DRIVER', '0'), w.deliveryPartner(water.owner, 'Deepak V', '9000040003', 'PARTNER', '20'),
      w.deliveryPartner(ravi.owner, 'Selvi R', '9000040004', 'PARTNER', '10'), w.technician(ro.owner, 'Arun Prasad', '9000050001', PINS), w.technician(ro.owner, 'Bala Murugan', '9000050002', PINS)]);
    await maker.owner.patch(`delivery-partners/${rider.id}`, { vehicleId: van.id });
    return { rider, driver, waterRider, raviRider, techA, techB };
  });

  const { priya, dev, office } = await step('customers and a corporate account', async () => {
    const [priya, dev, office] = await Promise.all([w.customer('Priya Subramanian', mail('customer'), '9000060001'), w.customer('Dev Anand', mail('customer2'), '9000060002', '600020'), w.customer('Nisha Verma', mail('corporate'), '9000060003', '600041')]);
    const account = await admin.post('corporate-accounts', { name: 'Marina Tech Park', gstin: '33AAMCM6789T1Z9', creditLimit: '50000', paymentTermsDays: 30, wholesalePricing: true });
    await admin.post(`customers/corporate-accounts/${account.id}/members`, { customerId: office.id });
    await admin.post('corporate-contracts', { corporateAccountId: account.id, startDate: today, endDate: addDays(today, 365), status: 'ACTIVE', terms: 'Delivery on weekdays before 09:00. Monthly invoice, 30 days.' });
    return { priya, dev, office };
  });

  await step('promotion and coupon', async () => {
    const now = new Date(); const later = new Date(now.getTime() + 60 * 864e5);
    const promo = await maker.owner.post('promotions', { name: 'Summer water', description: '10% off cases and bottles', startsAt: now.toISOString(), endsAt: later.toISOString() });
    await maker.owner.post('coupons', { code: 'WATER10', type: 'PERCENT', value: '10', maxDiscount: '100', minOrder: '200', perCustomerLimit: 5, promotionId: promo.id, startsAt: now.toISOString(), endsAt: later.toISOString() });
  });

  await step('orders, deliveries and reviews', async () => {
    const v = (s: { products: Product[] }, i = 0): string => s.products[i].variantId;
    for (const [c, shop, rider, items, method] of [
      [priya, maker, people.rider, [[v(maker), 2], [v(maker, 1), 6]], 'ONLINE'], [dev, maker, people.rider, [[v(maker, 2), 2]], 'COD'], [priya, water, people.waterRider, [[v(water), 2]], 'ONLINE'], [dev, water, people.waterRider, [[v(water, 1), 3]], 'ONLINE'],
      [priya, ravi, people.raviRider, [[v(ravi), 3]], 'ONLINE'], [priya, ravi, people.raviRider, [[v(ravi), 3]], 'ONLINE'], [office, maker, people.rider, [[v(maker), 12]], 'CREDIT'], [dev, maker, people.rider, [[v(maker), 3]], 'ONLINE'],
    ] as [typeof priya, typeof maker, typeof people.rider, [string, number][], string][]) {
      const o = await w.order(c, items, method);
      await w.deliver(shop.owner, c.actor, o, o.vendorOrders[0].id, rider);
      if (method === 'ONLINE') { const item = (await c.actor.get(`orders/${o.id}`)).vendorOrders[0].orderItems[0]; await c.actor.post(`products/${item.productId ?? shop.products[0].id}/reviews`, { orderItemId: item.id, rating: 4 + (items.length % 2), title: 'Fresh and on time', body: 'Seal was intact and the rider called before arriving.' }).catch(() => undefined); }
    }
    // One order in each open state, so every queue has work to show.
    const open = await w.order(priya, [[v(maker), 3], [v(adyar), 1]]);
    await w.ship(maker.owner, open.vendorOrders.find((x: any) => x.vendor?.id === maker.owner.vendorId || x.vendorId === maker.owner.vendorId).id, people.rider);
    await w.order(dev, [[v(maker, 1), 12]]); await w.order(priya, [[v(water, 2), 4]], 'COD');
    const o = await w.order(office, [[v(maker), 6]], 'CREDIT'); await maker.owner.post(`vendor-orders/${o.vendorOrders[0].id}/accept`);
    await maker.owner.post('holidays', { date: addDays(today, 20), name: 'Plant maintenance' });
    for (const [c, shop, qty, frequency, more] of [[priya, maker, 2, 'ALTERNATE_DAY', {}], [dev, water, 1, 'DAILY', {}], [office, maker, 10, 'CUSTOM', { weekdays: [1, 3, 5], paymentMethod: 'CREDIT' }]] as const)
      await c.actor.post('subscriptions', { addressId: c.addressId, items: [{ variantId: v(shop), quantity: qty }], frequency, startDate: addDays(today, 1), slot: '06:00-09:00', paymentMethod: 'COD', skipHolidays: true, ...more });
  });

  await step('RO services and maintenance contracts', async () => {
    const list = await Promise.all(([
      { category: 'ro-installation', name: 'Purifier installation', type: 'INSTALLATION', price: '499', visit: '0', warranty: 180, mins: 90, description: 'Wall or counter mounting, plumbing up to three metres and a TDS test before we leave.' },
      { category: 'ro-repair', name: 'Purifier repair', type: 'REPAIR', price: '350', visit: '199', warranty: 90, mins: 60, description: 'We find the fault, quote for parts and repair in one visit where possible.' },
      { category: 'filter-replacement', name: 'Filter replacement', type: 'FILTER_REPLACEMENT', price: '250', warranty: 90, mins: 45, description: 'Sediment, carbon and membrane changes. Parts are quoted at the visit.' },
      { category: 'water-testing', name: 'Water test at home', type: 'INSPECTION', price: '199', warranty: 0, mins: 30, description: 'TDS, pH and pressure measured at your tap, with advice in plain words.' },
      { category: 'amc-visits', name: 'Contract visit', type: 'AMC_VISIT', price: '0', mins: 60, description: 'A planned visit under a maintenance contract.' }] as const).map((s) => w.service(ro.owner, s)));
    const plan = await ro.owner.post('amc-plans', { serviceProductId: list[4].id, name: 'Yearly care, 4 visits', price: '1999', visits: 4, durationMonths: 12, description: 'Four planned visits with cleaning, checks and priority repairs.' });
    await ro.owner.post('amc-plans', { serviceProductId: list[4].id, name: 'Yearly care with parts', price: '3999', visits: 4, durationMonths: 12, coversParts: true, description: 'Everything in yearly care, with filters and membrane included.' });
    const filter = ro.products[1].variantId;
    for (const [c, service, tech, slot] of [[priya, list[0], people.techA, '09:00-12:00'], [dev, list[1], people.techB, '09:00-12:00'], [office, list[2], people.techA, '12:00-15:00']] as const) {
      const b = await w.book(c, service.id, addDays(today, 1), slot); await w.doJob(ro.owner, c.actor, b.id, tech, filter);
      await c.actor.post(`service-bookings/${b.id}/confirm-work`); await c.actor.post(`service-bookings/${b.id}/feedback`, { rating: 5, comments: 'Explained every step and cleaned up afterwards.' });
    }
    const job = await w.book(priya, list[1].id, addDays(today, 2), '15:00-18:00');
    const ticketId = (await priya.actor.get(`service-bookings/${job.id}`)).serviceTicket.id;
    await ro.owner.post('service-assignments', { ticketId, technicianId: people.techA.id });
    await w.book(dev, list[3].id, addDays(today, 3), '09:00-12:00');
    const c = await priya.actor.post('amc-contracts', { planId: plan.id, addressId: priya.addressId, startDate: today, preferredSlot: '09:00-12:00', assets: [{ brand: 'PureFlow', model: 'Home 8', serialNo: 'PF8-20417', installedOn: today }] });
    await w.pay(priya.actor, c.paymentId ?? c.payment.paymentId);
  });

  await step('production, quality and distribution', async () => {
    const o = maker.owner; const wh = await w.warehouse(o); const toWh = await w.warehouse(metro.owner);
    const unit = await o.post('production/units', { warehouseId: wh, name: 'Ambattur plant', code: 'AMB-1', capacityLpd: 60000 }); const line = await o.post('production/lines', { unitId: unit.id, name: 'Jar line', code: 'J1', capacityPerHour: 240 });
    const caps = await o.post('production/raw-materials', { name: 'Jar cap with seal', code: 'CAP-20', uom: 'pcs', unitCost: '1.80', reorderLevel: 500 }); const labels = await o.post('production/raw-materials', { name: 'Jar label', code: 'LBL-20', uom: 'pcs', unitCost: '0.60', reorderLevel: 2000 });
    await o.post(`production/raw-materials/${caps.id}/receipts`, { quantity: 3000 }); await o.post(`production/raw-materials/${labels.id}/receipts`, { quantity: 1500 });
    const params: any[] = [];
    // Starting limits for the demo plant. The plant's own quality team sets the values that apply to its licence.
    for (const p of [{ code: 'PH', name: 'pH', kind: 'CHEMICAL', minValue: 6.5, maxValue: 8.5 }, { code: 'TDS', name: 'Total dissolved solids', unit: 'mg/L', kind: 'PHYSICAL', maxValue: 500 }, { code: 'TURB', name: 'Turbidity', unit: 'NTU', kind: 'PHYSICAL', maxValue: 2 }, { code: 'ECOLI', name: 'E. coli', unit: 'per 250 ml', kind: 'MICROBIOLOGICAL', maxValue: 0 }]) params.push(await o.post('quality/parameters', p));
    for (const [n, ph] of [['A', 7.2], ['B', 7.4], ['C', 9.1]] as const) {
      const b = await o.post('production/batches', { lineId: line.id, variantId: maker.products[0].variantId, batchNo: `AQS-${today.replace(/-/g, '')}-${n}`, plannedQty: 200, sourceWater: 'Borewell 2', shelfLifeDays: 90 });
      await o.post(`production/batches/${b.id}/start`); await o.post(`production/batches/${b.id}/complete`, { goodQty: 196, rejectedQty: 4, inputs: [{ rawMaterialId: caps.id, quantity: 200 }, { rawMaterialId: labels.id, quantity: 200 }] });
      await o.post('quality/inspections', { batchId: b.id, measurements: params.map((p) => ({ parameterId: p.id, value: { PH: ph, TDS: 92, TURB: 0.4, ECOLI: 0 }[p.code as string] })) });
    }
    await o.post('production/batches', { lineId: line.id, variantId: maker.products[0].variantId, batchNo: `AQS-${addDays(today, 1).replace(/-/g, '')}-A`, plannedQty: 220, sourceWater: 'Borewell 2', shelfLifeDays: 90 });
    const rel = await metro.owner.post('distribution/partners', { supplierTenantId: o.tenantId }); await o.patch(`distribution/partners/${rel.id}`, { status: 'ACTIVE', creditLimit: '75000', paymentTermsDays: 30, discountPct: '5' });
    const route = await o.post('distribution/routes', { name: 'South Chennai', code: 'R-SOUTH', postalCodes: PINS, stops: [{ name: 'Metro depot', postalCode: '600017', buyerTenantId: metro.owner.tenantId }] });
    for (const received of [118, null]) {
      const order = await metro.owner.post('distribution-orders', { relationshipId: rel.id, toWarehouseId: toWh, items: [{ variantId: maker.products[0].variantId, quantity: 120 }, { variantId: maker.products[1].variantId, quantity: 240 }] });
      if (received === null) break; // the second order waits for approval
      await o.post(`distribution-orders/${order.id}/approve`, { fromWarehouseId: wh }); const full = await o.get(`distribution-orders/${order.id}`);
      const d = await o.post('dispatches', { orderId: order.id, plannedDate: today, routeId: route.id, driverId: people.driver.id, items: full.distributionOrderItems.map((i: any) => ({ orderItemId: i.id, quantity: i.quantity })) });
      await o.post(`dispatches/${d.id}/start`); await o.post(`dispatches/${d.id}/deliver`, { receivedByName: 'Store keeper' });
      const note = await metro.owner.get(`dispatches/${d.id}`); await metro.owner.post('goods-receipts', { dispatchId: d.id, items: note.dispatchItems.map((i: any) => ({ dispatchItemId: i.id, receivedQty: i.quantity === 120 ? received : i.quantity })) });
    }
    for (const [category, payee, amount] of [['Electricity', 'TANGEDCO', '18450'], ['Fuel', 'Highway Fuels', '6200'], ['Maintenance', 'Blue Line Engineers', '3900']]) await o.post('finance/expenses', { category, payee, amount, expenseDate: addDays(today, -3) });
  });

  await step('support, settlements and payouts', async () => {
    const orders = (await priya.actor.get('orders?filter_status=COMPLETED')).data;
    await priya.actor.post('support/tickets', { subject: 'Change my delivery time', category: 'ORDER', message: 'Can the rider come after 10 in the morning?', orderId: orders[0]?.id });
    const o = await priya.actor.get(`orders/${orders[orders.length - 1].id}`);
    await priya.actor.post('support/disputes', { vendorOrderId: o.vendorOrders[0].id, reason: 'QUALITY', description: 'One jar had a loose cap.', claimedAmount: '50' });
    for (const beneficiaryType of ['VENDOR', 'SELLER', 'TECHNICIAN', 'DELIVERY_PARTNER']) await admin.post('settlement-runs', { beneficiaryType });
    const waiting = (await staff.finance.get('payout-approvals?filter_status=PENDING_APPROVAL')).data;
    for (const p of waiting.slice(0, 2)) await staff.finance.post(`payout-approvals/${p.id}/decision`, { decision: 'APPROVED' });
    if (waiting[0]) await staff.finance.post(`payout-approvals/${waiting[0].id}/execute`);
    await staff.finance.post('refunds', { paymentId: o.payments[0].id, amount: '20', reason: 'Goodwill for a late delivery', vendorOrderId: o.vendorOrders[0].id }, idempotent());
    await worker.drain(2000);
    await staff.finance.post('payout-reconciliation/runs', {});
  });

  if (process.env.SEED_DEMO_SIZE !== 'small') await seedVolume({ w, mail, pins: PINS, photo, people, shops: { maker, water, metro, coastal, adyar, ravi, ro } }, step);

  // Messages of the demo work are handled now, so that nobody is greeted by all of them at once.
  await step('messages', () => worker.drain(100_000));

  // Charts need a past: spread the finished demo orders over the last four weeks.
  await step('history', () => system(async () => {
    await db.$executeRaw`WITH n AS (SELECT id, row_number() OVER (ORDER BY created_at DESC) AS i FROM orders WHERE status IN ('COMPLETED')) UPDATE orders o SET created_at = o.created_at - ((n.i * 3 - 2) % 28) * interval '1 day' FROM n WHERE n.id = o.id`;
    await db.$executeRaw`UPDATE vendor_orders v SET delivered_at = v.delivered_at - (v.created_at - o.created_at), created_at = o.created_at FROM orders o WHERE o.id = v.order_id AND o.status IN ('COMPLETED')`;
  }));
  console.log(`Demo data is ready. Every account ends with @aquaflow.example and uses SEED_DEMO_PASSWORD.`);
}
