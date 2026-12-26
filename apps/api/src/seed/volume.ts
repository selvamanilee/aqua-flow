import { addDays, todayIn } from '@aquaflow/shared';
import { Actor } from './client';
import type { BusinessSpec, Product, ProductSpec, World } from './world';

type Shop = { owner: Actor; products: Product[] };
type Worker = { id: string; actor: Actor };
export type Photographed = ProductSpec & { art?: string };
export interface Small {
  w: World; mail: (name: string) => string; pins: string[]; photo: (owner: Actor, productId: string, p: Photographed) => Promise<void>;
  shops: { maker: Shop; water: Shop; metro: Shop; coastal: Shop; adyar: Shop; ravi: Shop; ro: Shop };
  people: { rider: Worker; waterRider: Worker; raviRider: Worker; techA: Worker; techB: Worker };
}

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
/** Four at a time: quick enough, and the database of a small server stays usable. */
async function each<T, R>(list: T[], fn: (x: T, i: number) => Promise<R>, at = 4): Promise<R[]> {
  const out: R[] = []; let next = 0;
  await Promise.all(range(at).map(async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); } }));
  return out;
}
const FIRST = ['Aarthi', 'Balaji', 'Chitra', 'Dinesh', 'Eswari', 'Farhan', 'Gayathri', 'Harish', 'Indira', 'Jagan', 'Kalpana', 'Lokesh', 'Malathi', 'Naveen', 'Oviya', 'Parthiban', 'Radhika', 'Saravanan', 'Tamilselvi', 'Umar', 'Vidya', 'Wilson', 'Yamuna', 'Zubair', 'Anjali'];
const LAST = ['Natarajan', 'Sundaram', 'Fernandes', 'Venkatesan', 'Basheer', 'Chandran', 'Ramesh'];
const person = (i: number): string => `${FIRST[i % FIRST.length]} ${LAST[(i * 3 + Math.floor(i / FIRST.length)) % LAST.length]}`;
const money = (n: number): string => String(Math.round(n));

// Bottles and cases in the sizes a plant really fills.
const SIZES: [label: string, ml: number, one: number][] = [['200 ml', 200, 6], ['250 ml', 250, 7], ['300 ml', 300, 8], ['500 ml', 500, 10], ['750 ml', 750, 15], ['1 litre', 1000, 18], ['2 litre', 2000, 32]];
function waters(brand: string, code: string, count: number): Photographed[] {
  const lines: [name: string, factor: number, about: string][] = [['', 1, 'Purified by RO, UV and ozone, and sealed at the plant.'], ['Mineral', 1.25, 'With added calcium and magnesium.'], ['Alkaline', 1.6, 'Slightly alkaline water, pH 8 to 8.5.']];
  const all = lines.flatMap(([line, factor, about]) => SIZES.flatMap(([label, ml, one]) => (ml >= 1000 ? [1, 6, 12] : [1, 12, 24, 48]).map((pack): Photographed => {
    const price = one * factor * pack * (pack > 1 ? 0.9 : 1); const single = pack === 1;
    return { name: `${brand} ${line ? `${line.toLowerCase()} ` : ''}water ${label}${single ? '' : `, case of ${pack}`}`, brand, category: single ? 'packaged-water' : 'bulk-water', type: 'WATER_BOTTLE', sku: `${code}-${(line || 'Std').slice(0, 3).toUpperCase()}-${ml}-${pack}`, variant: single ? label : `Case of ${pack}`, mrp: money(price * 1.12), price: money(price), wholesale: money(price * 0.7), volumeMl: ml, packSize: pack, stock: 200, art: single ? (ml > 1000 ? 'large' : ml > 500 ? 'bottle' : 'small') : 'case', description: `${about} ${single ? 'One sealed bottle.' : `${pack} sealed bottles in one pack.`}` };
  })));
  const step = all.length / count; return range(count).map((i) => all[Math.floor(i * step)]);
}
const PARTS: [name: string, category: string, type: string, art: string, price: number, about: string][] = [
  ['Home 10 purifier, RO + UV', 'ro-purifiers', 'RO_PURIFIER', 'purifier', 13990, 'Ten litre tank for a family of six.'], ['Compact 6 purifier, RO', 'ro-purifiers', 'RO_PURIFIER', 'purifier', 9490, 'For small kitchens and rented homes.'], ['Under-sink purifier, RO + UF', 'ro-purifiers', 'RO_PURIFIER', 'purifier', 15990, 'Hidden below the counter with its own tap.'], ['Office 25 LPH purifier', 'ro-purifiers', 'RO_PURIFIER', 'purifier', 26900, 'Twenty-five litres an hour for up to fifty people.'], ['UV purifier for soft water', 'ro-purifiers', 'RO_PURIFIER', 'purifier', 6990, 'For supply below 200 mg/L TDS.'],
  ['Carbon block filter', 'filters-membranes', 'FILTER', 'filter', 420, 'Takes out chlorine, smell and colour.'], ['Granular carbon filter', 'filters-membranes', 'FILTER', 'filter', 360, 'The first carbon stage before the membrane.'], ['Post-carbon filter', 'filters-membranes', 'FILTER', 'filter', 340, 'The last stage before the tap, for taste.'], ['Mineral cartridge', 'filters-membranes', 'FILTER', 'filter', 690, 'Gives back calcium and magnesium.'], ['Spun filter, 5 micron', 'filters-membranes', 'FILTER', 'filter', 180, 'Stops sand and rust.'], ['Spun filter, 1 micron', 'filters-membranes', 'FILTER', 'filter', 220, 'For very fine silt.'],
  ['RO membrane, 75 GPD', 'filters-membranes', 'FILTER', 'membrane', 1390, 'For home purifiers up to 8 litres.'], ['RO membrane, 100 GPD', 'filters-membranes', 'FILTER', 'membrane', 1790, 'For larger tanks and hard water.'], ['UF membrane', 'filters-membranes', 'FILTER', 'membrane', 780, 'Hollow fibre, works without electricity.'],
];
const EXTRAS: [name: string, price: number, art: string, about: string][] = [['Floor dispenser, normal and cold', 5490, 'cooler', 'Takes any 20 litre jar.'], ['Floor dispenser, hot and cold', 6490, 'cooler', 'Hot water for tea, cold water for the table.'], ['Office dispenser with storage', 7990, 'cooler', 'Keeps cups and one spare jar below.'], ['Bottom loading dispenser, steel', 11900, 'steel', 'The jar stands inside, so nobody has to lift it.'], ['Bottom loading dispenser with child lock', 12900, 'steel', 'The hot tap opens only with two hands.'], ['Filter jug, 1.5 litre', 899, 'jug', 'Fits the door of a small fridge.'], ['Filter jug, 3.5 litre', 1290, 'jug', 'For the table of a family.'], ['Reusable bottle, 600 ml', 249, 'sipper', 'Leak-proof lid with a carry loop.'], ['Reusable bottle, 1 litre', 329, 'sipper', 'With marks for every 200 ml.'], ['Insulated bottle, 500 ml', 649, 'flask', 'Cold for a day, hot for half a day.'], ['Insulated bottle, 750 ml', 799, 'flask', 'For school and the office.'], ['Insulated bottle, 1 litre', 949, 'flask', 'For long journeys.']];
const CITY = ['Adyar', 'Mylapore', 'Velachery', 'Besant Nagar', 'Saidapet', 'Guindy', 'Alwarpet', 'Royapettah', 'Nandanam', 'Kotturpuram', 'Thiruvanmiyur', 'Taramani', 'Triplicane', 'Teynampet', 'Ashok Nagar'];
const KINDS: [type: BusinessSpec['type'], name: string, about: string][] = [['SMALL_SELLER', 'Jar Delivery', 'Jars to the door every morning.'], ['RETAILER', 'Water Shop', 'A neighbourhood shop for bottles, dispensers and filter jugs.'], ['RO_SERVICE_PROVIDER', 'Purifier Care', 'Installation, repair and yearly care for all brands.']];
const SERVICES: [category: string, name: string, type: string, price: string, visit: string, mins: number, about: string][] = [['ro-installation', 'Purifier installation', 'INSTALLATION', '450', '0', 90, 'Mounting, plumbing and a water test.'], ['ro-repair', 'Purifier repair', 'REPAIR', '300', '149', 60, 'We find the fault and show you the price first.'], ['filter-replacement', 'Filter change', 'FILTER_REPLACEMENT', '220', '99', 45, 'New filters fitted and the unit flushed.'], ['water-testing', 'Water test at home', 'INSPECTION', '150', '0', 30, 'TDS, pH and pressure measured at your tap.']];
const PRAISE = ['Seal was intact and the rider called first.', 'Came before nine, as promised.', 'Clean jars, no smell.', 'Good price for a full case.', 'Polite rider who carried it upstairs.'];
const TROUBLE: [subject: string, category: string, message: string][] = [['Change my delivery time', 'ORDER', 'Can the rider come after ten in the morning?'], ['Invoice with GST number', 'PAYMENT', 'Please add our GST number to the last invoice.'], ['One jar was missing', 'DELIVERY', 'We ordered three jars and got two.'], ['Pause for a holiday', 'ORDER', 'We are away for two weeks. How do I pause?'], ['Deposit for returned jars', 'PAYMENT', 'I gave back two jars and want to check my deposit.']];

/** At least fifty records in the main lists of every app, made through the same rules as everything else. */
export async function seedVolume({ w, mail, pins, photo, shops, people }: Small, step: <T>(name: string, fn: () => Promise<T>) => Promise<T>): Promise<void> {
  const { maker, water, metro, coastal, adyar, ravi, ro } = shops; const today = todayIn(); Actor.patient = true; const sixty = range(60);

  const more = await step('a full catalogue', async () => {
    const add = (s: Shop, list: Photographed[]): Promise<Product[]> => each(list, async (p) => { const made = await w.product(s.owner, p); await w.receive(s.owner, made.variantId, p.stock ?? 100); await photo(s.owner, made.id, p); return made; });
    const parts = PARTS.flatMap(([name, category, type, art, price, about], i) => [['PureFlow', 1], ['AquaPure', 1.08], ['ClearTap', 0.92], ['BlueDrop', 0.85]].map(([brand, f], b): Photographed => ({ name: `${brand} ${name.replace(/^[A-Z][a-z]/, (x) => x.toLowerCase())}`, brand: String(brand), category, type, sku: `RO-${String(i + 1).padStart(2, '0')}-${b + 1}`, variant: 'Standard', mrp: money(price * Number(f) * 1.15), price: money(price * Number(f)), gst: '18', stock: 60, art, description: about })));
    const extras = EXTRAS.map(([name, price, art, about], i): Photographed => ({ name, brand: 'PourEasy', category: 'dispensers', type: 'ACCESSORY', sku: `ADY-X-${i + 1}`, variant: 'Standard', mrp: money(price * 1.2), price: money(price), gst: '18', hsn: '8413', stock: 40, art, description: about }));
    const own = (brand: string, code: string): Photographed[] => waters(brand, code, 50);
    await Promise.all([maker, water, metro, coastal, ravi, ro].map((s) => w.receive(s.owner, s.products[0].variantId, 3000)));
    const made = [await add(maker, own('Aquasource', 'AQS')), await add(water, own('Neerja', 'NRJ')), await add(ravi, own('Ravi', 'RVI')), await add(metro, own('Metro', 'MET')), await add(coastal, own('Coastal', 'CST'))];
    await add(ro, parts); await add(adyar, extras); return made;
  });

  const customers = await step('sixty customers', () => each(sixty, (i) => w.customer(person(i), mail(`customer${i + 3}`), `90001${String(i).padStart(5, '0')}`, ['600017', '600020', '600041', '600004', '600090'][i % 5])));

  await step('more sellers, shops and service providers', () => each(range(45), async (i) => {
    const [type, suffix, about] = KINDS[i % 3]; const name = `${CITY[Math.floor(i / 3)]} ${suffix}`; const code = `N${String(i).padStart(2, '0')}`;
    const spec: BusinessSpec = { name, type, owner: person(i + 70), email: mail(`business${i + 1}`), phone: `90002${String(i).padStart(5, '0')}`, individual: type === 'SMALL_SELLER', description: about, areas: [pins[i % pins.length], pins[(i + 1) % pins.length]], ...(type !== 'SMALL_SELLER' && { gstin: `33AAB${'CFP'[i % 3]}${'ABCDEFGHIJKLMNO'[Math.floor(i / 3)]}${1000 + i}K1Z${i % 10}` }) };
    const product: Photographed = type === 'SMALL_SELLER' ? { name: '20 litre water jar', category: 'water-jars', type: 'WATER_JAR', sku: `${code}-JAR`, variant: '20 litre', mrp: '60', price: String(42 + i % 9), jar: true, deposit: '150', volumeMl: 20000, stock: 120, art: 'jar', description: 'Returnable jar. The deposit comes back with the jar.' }
      : type === 'RETAILER' ? { name: 'Filter jug, 2.5 litre', category: 'dispensers', type: 'ACCESSORY', sku: `${code}-JUG`, variant: '2.5 litre', mrp: '1299', price: String(949 + i), gst: '18', hsn: '8421', stock: 30, art: 'jug', description: 'Fill it at the tap and keep it in the fridge. One filter lasts a month.' }
        : { name: 'Spun filter, 10 inch', category: 'filters-membranes', type: 'FILTER', sku: `${code}-FLT`, variant: '10 inch', mrp: '290', price: String(200 + i), gst: '18', stock: 40, art: 'filter', description: 'Change it every six months.' };
    const b = await w.business(spec, [product]); await photo(b.owner, b.products[0].id, product);
    if (type === 'RO_SERVICE_PROVIDER') for (const [category, title, kind, price, visit, mins, text] of SERVICES) await w.service(b.owner, { category, name: title, type: kind, price, visit, mins, description: text });
  }, 3));

  await step('orders and deliveries', async () => {
    const lanes: [Shop, Worker, Product[]][] = [[maker, people.rider, more[0]], [water, people.waterRider, more[1]], [ravi, people.raviRider, more[2]]];
    // Every shop works through its own queue. A customer has one basket, so their orders wait for each other.
    const turn = new Map<string, Promise<void>>();
    await Promise.all(lanes.map(async ([shop, rider, extra], n) => {
      const mine = customers.map((_, k) => (k + n * 20) % customers.length).filter((i) => n < 2 || [0, 3].includes(i % 5)); // Ravi delivers to two areas only
      for (const again of n === 2 ? [0, 1, 2] : [0]) for (const i of mine) {
        const c = customers[i];
        const job = (turn.get(c.id) ?? Promise.resolve()).then(async () => {
          const o = await w.order(c, [[shop.products[0].variantId, 1 + (i + again) % 4], [extra[(i + again * 7) % extra.length].variantId, 1 + i % 3]], i % 3 ? 'ONLINE' : 'COD');
          const vo = o.vendorOrders[0].id;
          if (i % 6 === 5 && !again) { if (i % 12 === 5) await shop.owner.post(`vendor-orders/${vo}/accept`); return; }
          await w.deliver(shop.owner, c.actor, o, vo, rider);
          const item = o.vendorOrders[0].orderItems[0];
          await c.actor.post(`products/${item.productId ?? shop.products[0].id}/reviews`, { orderItemId: item.id, rating: 3 + (i + n) % 3, title: 'As expected', body: PRAISE[(i + n) % PRAISE.length] }).catch(() => undefined);
        });
        turn.set(c.id, job); await job;
      }
    }));
  });

  await step('subscriptions, questions and favourites', () => each(customers, async (c, i) => {
    await c.actor.post('subscriptions', { addressId: c.addressId, items: [{ variantId: (i % 2 ? water : maker).products[0].variantId, quantity: 1 + i % 3 }], frequency: ['DAILY', 'ALTERNATE_DAY'][i % 2], startDate: addDays(today, 1 + i % 5), slot: '06:00-09:00', paymentMethod: 'COD', skipHolidays: true });
    const [subject, category, message] = TROUBLE[i % TROUBLE.length]; await c.actor.post('support/tickets', { subject, category, message });
  }));

  await step('service visits', async () => {
    const services = (await ro.owner.get('service-catalog/mine?pageSize=50').catch(() => ro.owner.get('service-catalog?pageSize=100'))).data.filter((s: any) => s.serviceType !== 'AMC_VISIT' && (!s.tenantId || s.tenantId === ro.owner.tenantId) && (!s.vendor || s.vendor.displayName === 'PureFlow RO Care'));
    const slots = ['09:00-12:00', '12:00-15:00', '15:00-18:00'];
    await each(customers, async (c, i) => {
      const day = addDays(today, 4 + Math.floor(i / 6)); const slot = slots[i % 3]; const b = await w.book(c, services[i % services.length].id, day, slot); const tech = i % 6 < 3 ? people.techA : people.techB;
      if (i % 3 === 0) { await w.doJob(ro.owner, c.actor, b.id, tech, ro.products[1].variantId); await c.actor.post(`service-bookings/${b.id}/confirm-work`); await c.actor.post(`service-bookings/${b.id}/feedback`, { rating: 4 + i % 2, comments: 'On time and tidy.' }); }
      else if (i % 3 === 1) await ro.owner.post(`service-bookings/${b.id}/confirm`);
    });
  });

  await step('bulk orders and dispatches', async () => {
    const o = maker.owner; const from = await w.warehouse(o); const first = (await metro.owner.get('distribution/partners')).data.find((r: any) => r.supplierTenantId === o.tenantId) ?? null;
    for (const buyer of [metro, coastal]) {
      let rel = buyer === metro ? first : null;
      if (!rel) rel = await buyer.owner.post('distribution/partners', { supplierTenantId: o.tenantId });
      await o.patch(`distribution/partners/${rel.id}`, { status: 'ACTIVE', creditLimit: '5000000', paymentTermsDays: 30, discountPct: '5' });
      const to = await w.warehouse(buyer.owner);
      await each(range(68), async (i) => {
        const order = await buyer.owner.post('distribution-orders', { relationshipId: rel.id, toWarehouseId: to, items: [{ variantId: maker.products[0].variantId, quantity: 5 + i % 10 }, { variantId: more[0][i % more[0].length].variantId, quantity: 1 }] });
        if (i % 10 === 9) return; // waits for approval
        await o.post(`distribution-orders/${order.id}/approve`, { fromWarehouseId: from }); if (i % 10 === 8) return;
        const full = await o.get(`distribution-orders/${order.id}`);
        const d = await o.post('dispatches', { orderId: order.id, plannedDate: today, items: full.distributionOrderItems.map((x: any) => ({ orderItemId: x.id, quantity: x.quantity })) });
        await o.post(`dispatches/${d.id}/start`); if (i % 10 === 7) return;
        await o.post(`dispatches/${d.id}/deliver`, { receivedByName: 'Store keeper' });
        const note = await buyer.owner.get(`dispatches/${d.id}`); await buyer.owner.post('goods-receipts', { dispatchId: d.id, items: note.dispatchItems.map((x: any) => ({ dispatchItemId: x.id, receivedQty: x.quantity })) });
      }, 3);
    }
  });
}
