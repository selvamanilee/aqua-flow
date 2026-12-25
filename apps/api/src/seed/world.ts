import type { BusinessType } from '../core/db';
import { addDays, todayIn } from '@aquaflow/shared';
import { Actor, idempotent } from './client';

/** Smallest valid files; the API checks content, not names. */
export const SAMPLE_PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
export const SAMPLE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

export interface BusinessSpec { name: string; type: BusinessType; email: string; owner: string; phone: string; postalCode?: string; individual?: boolean; gstin?: string; description?: string; areas?: string[] }
export interface ProductSpec { name: string; category: string; type: string; sku: string; variant: string; mrp: string; price: string; wholesale?: string; gst?: string; hsn?: string; jar?: boolean; deposit?: string; volumeMl?: number; packSize?: number; description?: string; brand?: string; stock?: number; attributes?: Record<string, string> }
export interface Product { id: string; slug: string; variantId: string; sku: string }

/** Drives complete workflows through the public API, exactly as the apps do. Nothing here writes to the database directly. */
export class World {
  private categories?: Promise<any[]>; private serviceCategories?: Promise<any[]>;
  constructor(readonly base: string, readonly admin: Actor, readonly password: string) {}
  anon(): Actor { return new Actor(this.base); }

  async person(fullName: string, email: string, phone: string, asCustomer = false): Promise<Actor> { return new Actor(this.base, fullName).register({ fullName, email, phone, password: this.password, asCustomer }); }
  /** Invited people choose their password through the reset flow; the development API returns the code. */
  async activate(identifier: string): Promise<Actor> {
    const { devCode } = await this.anon().post('auth/password/forgot', { identifier });
    if (!devCode) throw new Error('Set EXPOSE_DEV_CODES=true to activate invited people');
    await this.anon().post('auth/password/reset', { identifier, code: devCode, password: this.password });
    return new Actor(this.base, identifier).login(identifier, this.password);
  }
  async platformUser(fullName: string, email: string, phone: string, roleCode: string): Promise<Actor> {
    const a = await this.person(fullName, email, phone);
    const me = await a.get('auth/me');
    await this.admin.put(`users/${me.user.id}/platform-roles`, { roleCodes: [roleCode] });
    return a.as('platform');
  }

  // Registration and compliance (workflow 1)
  async startRegistration(b: BusinessSpec): Promise<Actor> {
    const owner = await this.person(b.owner, b.email, b.phone);
    const pin = b.postalCode ?? '600017';
    const r = await owner.post('vendor-registration', {
      businessName: b.name, businessType: b.type, isIndividual: !!b.individual, description: b.description, contactName: b.owner, contactPhone: b.phone, contactEmail: b.email,
      organization: { legalName: b.individual ? b.owner : b.name, stateCode: '33', ...(b.gstin && { gstin: b.gstin, pan: b.gstin.slice(2, 12) }), email: b.email, phone: b.phone },
      address: { line1: '12 Lake View Road', city: 'Chennai', state: 'Tamil Nadu', postalCode: pin },
    });
    const t = owner.as('tenant', r.tenantId); t.vendorId = r.vendorId;
    return t;
  }
  async completeChecklist(t: Actor): Promise<void> {
    const { checklist } = await t.get('vendor-registration/current');
    const requirements = (await t.get('compliance/status')).map((r: any) => r.requirement);
    for (const item of checklist.items.filter((i: any) => !i.submitted)) {
      if (item.kind === 'BANK') { await t.post('vendor-registration/bank-account', { accountHolder: checklist.legalName, accountNumber: '50100' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), ifsc: 'HDFC0001234', bankName: 'HDFC Bank' }); continue; }
      const file = await t.upload(item.kind === 'KYC' ? 'KYC' : 'COMPLIANCE', SAMPLE_PDF, `${item.code.toLowerCase()}.pdf`);
      if (item.kind === 'KYC') await t.post('vendor-registration/documents', { docType: item.code, docNumber: `${item.code}-001`, fileId: file.id });
      else { const req = requirements.find((r: any) => r.code === item.code); await t.post('compliance/documents', { requirementId: req.id, documentNumber: `${item.code}/2026/${Math.floor(Math.random() * 1e6)}`, fileId: file.id, issuedAt: addDays(todayIn(), -30), ...(req.validityMonths && { expiresAt: addDays(todayIn(), req.validityMonths * 30 - 30) }) }); }
    }
  }
  async review(vendorId: string, vendors = this.admin, compliance = this.admin): Promise<void> {
    await vendors.post(`vendor-registration/${vendorId}/start-review`);
    const file = await vendors.get(`vendor-registration/${vendorId}`);
    for (const d of file.vendorDocuments.filter((x: any) => x.status === 'PENDING')) await vendors.post(`vendor-registration/documents/${d.id}/decision`, { decision: 'VERIFIED' });
    for (const d of file.vendorComplianceDocuments.filter((x: any) => x.status === 'SUBMITTED')) await compliance.post(`compliance/documents/${d.id}/decision`, { decision: 'APPROVED' });
    for (const a of file.vendorBankAccounts.filter((x: any) => x.status === 'PENDING')) await vendors.post(`vendor-registration/bank-accounts/${a.id}/decision`, { decision: 'VERIFIED', method: 'Penny drop', reference: `PD-${a.id.slice(0, 8)}` });
    await vendors.post(`vendor-registration/${vendorId}/decision`, { decision: 'APPROVED', remarks: 'All documents verified' });
  }
  /** Registration to an active storefront, with its first products in stock. */
  async business(b: BusinessSpec, products: ProductSpec[] = []): Promise<{ owner: Actor; products: Product[] }> {
    const owner = await this.startRegistration(b);
    await this.completeChecklist(owner);
    await owner.post('vendor-registration/submit');
    await this.review(owner.vendorId!);
    const made: Product[] = [];
    for (const p of products) made.push(await this.product(owner, p));
    await owner.post('vendor-registration/activate');
    for (const [i, p] of products.entries()) if (p.stock) await this.receive(owner, made[i].variantId, p.stock);
    await owner.put('vendors/service-areas', { kind: b.type === 'RO_SERVICE_PROVIDER' ? 'RO_SERVICE' : 'DELIVERY', postalCodes: b.areas ?? ['600017', '600020', '600041'] });
    if (b.type === 'RO_SERVICE_PROVIDER') await owner.put('vendors/service-areas', { kind: 'DELIVERY', postalCodes: b.areas ?? ['600017', '600020', '600041'] });
    return { owner, products: made };
  }
  async product(owner: Actor, p: ProductSpec, publish = true): Promise<Product> {
    const category = (await (this.categories ??= this.anon().get('categories'))).find((c) => c.slug === p.category);
    const row = await owner.post('products', {
      categoryId: category.id, name: p.name, description: p.description ?? `${p.name} by ${p.brand ?? 'our plant'}.`, brand: p.brand, productType: p.type, hsnCode: p.hsn ?? (p.type.startsWith('WATER') ? '2201' : '8421'), gstRate: p.gst ?? (p.type.startsWith('WATER') ? '5' : '18'), isReturnableJar: !!p.jar, jarDeposit: p.deposit ?? '0', attributes: p.attributes ?? {},
      variants: [{ sku: p.sku, name: p.variant, volumeMl: p.volumeMl, packSize: p.packSize ?? 1, mrp: p.mrp, prices: [{ priceType: 'RETAIL', price: p.price }, ...(p.wholesale ? [{ priceType: 'WHOLESALE', price: p.wholesale }] : [])] }],
    });
    const variantId = row.productVariants[0].id;
    if (publish) { await owner.post(`products/${row.id}/submit`); await this.admin.post(`products/${row.id}/moderate`, { decision: 'ACTIVE' }); }
    return { id: row.id, slug: row.slug, variantId, sku: p.sku };
  }
  async receive(owner: Actor, variantId: string, quantity: number): Promise<void> { await owner.post('inventory/receipts', { warehouseId: await this.warehouse(owner), variantId, quantity, remarks: 'Opening stock' }); }
  async warehouse(owner: Actor): Promise<string> { return (await owner.get('warehouses')).data.find((w: any) => w.isDefault).id; }

  // Purchase and delivery (workflow 2)
  async customer(fullName: string, email: string, phone: string, postalCode = '600017'): Promise<{ actor: Actor; addressId: string; id: string }> {
    const actor = await this.person(fullName, email, phone, true);
    const address = await actor.post('customers/me/addresses', { label: 'Home', contactName: fullName, phone, line1: '4/7 Temple Street', city: 'Chennai', state: 'Tamil Nadu', postalCode, isDefault: true });
    return { actor, addressId: address.id, id: (await actor.get('customers/me')).id };
  }
  async order(c: { actor: Actor; addressId: string }, items: [variantId: string, quantity: number][], paymentMethod = 'ONLINE', pay = true): Promise<any> {
    await c.actor.del('carts/current');
    for (const [variantId, quantity] of items) await c.actor.post('carts/current/items', { variantId, quantity });
    const quote = await c.actor.post('checkout/quote', {});
    const placed = await c.actor.post('checkout', { addressId: c.addressId, paymentMethod, deliverySlot: '09:00-12:00', expectedTotal: quote.totals.total }, idempotent());
    if (paymentMethod === 'ONLINE' && pay) await this.pay(c.actor, placed.payment.paymentId);
    return c.actor.get(`orders/${placed.order.id}`);
  }
  async pay(actor: Actor, paymentId: string, outcome: 'success' | 'failure' = 'success'): Promise<void> { await actor.post(`payments/${paymentId}/session`); await actor.post(`payments/${paymentId}/sandbox`, { outcome }); }
  async deliveryPartner(owner: Actor, fullName: string, phone: string, kind = 'PARTNER', fee = '25'): Promise<{ id: string; actor: Actor }> {
    const p = await owner.post('delivery-partners', { kind, fullName, phone, licenceNo: 'TN01 20260001234', feePerDelivery: fee });
    await owner.post(`delivery-partners/${p.id}/verification`, { status: 'VERIFIED' });
    return { id: p.id, actor: (await this.activate(phone)).as('tenant', owner.tenantId) };
  }
  async ship(owner: Actor, vendorOrderId: string, partner: { id: string; actor: Actor }): Promise<any> {
    await owner.post(`vendor-orders/${vendorOrderId}/accept`); await owner.post(`vendor-orders/${vendorOrderId}/pack`);
    const d = await owner.post('deliveries', { vendorOrderId, partnerId: partner.id, scheduledDate: todayIn(), slot: '09:00-12:00' });
    await partner.actor.post(`deliveries/${d.id}/accept`); await partner.actor.post(`deliveries/${d.id}/start`);
    return d;
  }
  async deliver(owner: Actor, customer: Actor, order: any, vendorOrderId: string, partner: { id: string; actor: Actor }, extra: object = {}): Promise<any> {
    const d = await this.ship(owner, vendorOrderId, partner);
    const vo = (await customer.get(`orders/${order.id}`)).vendorOrders.find((x: any) => x.id === vendorOrderId);
    return partner.actor.post(`deliveries/${d.id}/complete`, { otp: vo.handoverCode, receivedBy: 'Customer', codCollected: order.paymentMethod === 'COD' ? vo.total : '0', ...extra });
  }

  // RO services (workflows 3 and 4)
  async service(owner: Actor, s: { category: string; name: string; type: string; price: string; visit?: string; warranty?: number; mins?: number; description?: string }): Promise<any> {
    const category = (await (this.serviceCategories ??= this.anon().get('service-catalog/categories'))).find((c) => c.slug === s.category);
    return owner.post('service-catalog', { categoryId: category.id, name: s.name, serviceType: s.type, basePrice: s.price, visitCharge: s.visit ?? '0', warrantyDays: s.warranty ?? 90, durationMins: s.mins ?? 90, description: s.description });
  }
  async technician(owner: Actor, fullName: string, phone: string, areas = ['600017', '600020', '600041']): Promise<{ id: string; actor: Actor }> {
    const t = await owner.post('technicians', { fullName, phone, skills: ['INSTALLATION', 'REPAIR', 'MAINTENANCE', 'FILTER_REPLACEMENT', 'INSPECTION', 'AMC_VISIT'].map((serviceType) => ({ serviceType, level: 3 })), serviceAreas: areas, idDocType: 'Driving licence', idDocNumber: 'TN01 20260005678' });
    await owner.post(`technicians/${t.id}/verification`, { status: 'VERIFIED' });
    const actor = (await this.activate(phone)).as('tenant', owner.tenantId);
    await actor.post(`technicians/${t.id}/bank`, { accountHolder: fullName, accountNumber: '50100' + phone.slice(-8), ifsc: 'HDFC0001234' });
    await this.admin.post(`technicians/${t.id}/bank/verify`);
    return { id: t.id, actor };
  }
  async book(c: { actor: Actor; addressId: string }, serviceProductId: string, scheduledDate = addDays(todayIn(), 1), slot = '09:00-12:00'): Promise<any> { return c.actor.post('service-bookings', { serviceProductId, addressId: c.addressId, scheduledDate, slot, assetDetails: { brand: 'AquaPure', model: 'Home 8' }, notes: 'Ring the bell twice' }, idempotent()); }
  /** From an open ticket to a finished visit with diagnosis, approved quotation, parts, photos and the customer's code. */
  async doJob(owner: Actor, customer: Actor, bookingId: string, tech: { id: string; actor: Actor }, part?: string, slot?: { scheduledDate: string; slot: string }): Promise<any> {
    const booking = await customer.get(`service-bookings/${bookingId}`);
    const ticketId = booking.serviceTicket.id;
    if (booking.status === 'REQUESTED') await owner.post(`service-bookings/${bookingId}/confirm`);
    const a = await owner.post('service-assignments', { ticketId, technicianId: tech.id, ...slot });
    await tech.actor.post(`service-assignments/${a.id}/accept`);
    const visit = await tech.actor.post('service-visits', { assignmentId: a.id, latitude: 13.0418, longitude: 80.2341 });
    await tech.actor.post(`service-visits/${visit.id}/diagnosis`, { inputTds: 640, outputTds: 72, ph: 7.1, pressurePsi: 45, findings: 'Inlet pressure is good, TDS is high', recommendation: 'Fit the unit with a new sediment filter' });
    const q = await tech.actor.post('service-quotations', { ticketId, items: [{ kind: 'LABOUR', description: 'Fitting and testing', quantity: 1, unitPrice: '350' }, ...(part ? [{ kind: 'PART', variantId: part, description: 'Sediment filter', quantity: 1, unitPrice: '240' }] : [])] });
    await customer.post(`service-quotations/${q.id}/decision`, { decision: 'APPROVED' });
    const wo = await tech.actor.post('work-orders', { ticketId });
    for (const kind of ['BEFORE', 'AFTER']) { const f = await tech.actor.upload('SERVICE_PHOTO', SAMPLE_PNG, `${kind}.png`); await tech.actor.post(`service-tickets/${ticketId}/photos`, { fileId: f.id, kind }); }
    if (part) await tech.actor.post(`work-orders/${wo.id}/parts`, { variantId: part, quantity: 1 });
    const code = (await customer.get(`service-bookings/${bookingId}`)).handoverCode;
    await tech.actor.post(`work-orders/${wo.id}/complete`, { otp: code, signedByName: 'Customer', completionNotes: 'Installed, flushed and tested. Output TDS 72.', paymentCollected: true });
    return customer.get(`service-bookings/${bookingId}`);
  }
}
