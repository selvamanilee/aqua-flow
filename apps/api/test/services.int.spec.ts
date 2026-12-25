import { randomUUID } from 'node:crypto';
import { addDays, todayIn } from '@aquaflow/shared';
import { SAMPLE_PNG } from '../src/seed/world';
import { business, customer, fails, filter, Harness, start, unique } from './harness';

let h: Harness; let ro: Awaited<ReturnType<Harness['world']['business']>>; let tech: any; let install: any;
beforeAll(async () => {
  h = await start();
  ro = await h.world.business(business('RO_SERVICE_PROVIDER', 'PureFlow'), [filter()]);
  tech = await h.world.technician(ro.owner, 'Tech One', unique().phone);
  install = await h.world.service(ro.owner, { category: 'ro-installation', name: 'RO installation', type: 'INSTALLATION', price: '500', visit: '100', warranty: 180 });
});
afterAll(async () => { await h.close(); });

describe('Workflow 3: RO installation', () => {
  it('runs from booking to warranty, history and technician commission', async () => {
    const c = await customer(h);
    const b = await h.world.book(c, install.id);
    const done = await h.world.doJob(ro.owner, c.actor, b.id, tech, ro.products[0].variantId);
    expect(['COMPLETED', 'PENDING_CONFIRMATION', 'WORK_DONE']).toContain(done.status);
    expect(done.serviceTicket.status).toBe('COMPLETED');
    await c.actor.post(`service-bookings/${b.id}/confirm-work`);
    await c.actor.post(`service-bookings/${b.id}/feedback`, { rating: 5, comments: 'On time and tidy' });
    await fails(c.actor.post(`service-bookings/${b.id}/feedback`, { rating: 1 }), 409);
    const after = await c.actor.get(`service-bookings/${b.id}`);
    expect(after.invoice.invoiceNo).toBeTruthy();
    const warranties = (await c.actor.get('warranties')).data;
    expect(warranties).toHaveLength(1);
    expect(warranties[0].endDate.slice(0, 10)).toBe(addDays(todayIn(), 180));
    // The part left the provider's stock and the technician earned a share of the labour.
    expect((await ro.owner.get('inventory')).data[0].onHand).toBe(39);
    const earned = await tech.actor.get('technicians/me/earnings');
    expect(Number(earned.balance)).toBeGreaterThan(0);
    expect((await ro.owner.get('settlements/ledger')).data.map((e: any) => e.entryType)).toEqual(expect.arrayContaining(['SERVICE_INCOME', 'COMMISSION', 'JOB_EARNING']));
  });
  it('protects each step: quotation first, the right technician, the customer code', async () => {
    const c = await customer(h); const other = await customer(h);
    const b = await h.world.book(c, install.id, addDays(todayIn(), 2), '12:00-15:00');
    const ticketId = (await c.actor.get(`service-bookings/${b.id}`)).serviceTicket.id;
    if (b.status === 'REQUESTED') await ro.owner.post(`service-bookings/${b.id}/confirm`);
    const a = await ro.owner.post('service-assignments', { ticketId, technicianId: tech.id });
    const stranger = await h.world.technician(ro.owner, 'Tech Two', unique().phone);
    await fails(stranger.actor.post(`service-assignments/${a.id}/accept`), 404);
    await fails(stranger.actor.get(`service-tickets/${ticketId}`), 404);
    await fails(other.actor.get(`service-bookings/${b.id}`), 404);
    await tech.actor.post(`service-assignments/${a.id}/accept`);
    // One technician cannot be in two places in the same slot.
    const c2 = await customer(h); const b2 = await h.world.book(c2, install.id, addDays(todayIn(), 2), '12:00-15:00');
    const t2 = (await c2.actor.get(`service-bookings/${b2.id}`)).serviceTicket.id;
    if (b2.status === 'REQUESTED') await ro.owner.post(`service-bookings/${b2.id}/confirm`);
    await fails(ro.owner.post('service-assignments', { ticketId: t2, technicianId: tech.id }), 409);
    expect((await ro.owner.get(`service-tickets/${t2}/candidates`)).find((x: any) => x.id === tech.id)?.available ?? false).toBe(false);
    const visit = await tech.actor.post('service-visits', { assignmentId: a.id });
    await fails(tech.actor.post('work-orders', { ticketId }), 409);
    await tech.actor.post(`service-visits/${visit.id}/diagnosis`, { findings: 'Leak', recommendation: 'Replace' });
    const q = await tech.actor.post('service-quotations', { ticketId, items: [{ kind: 'LABOUR', description: 'Work', quantity: 1, unitPrice: '200' }] });
    await fails(tech.actor.post('work-orders', { ticketId }), 409);
    await fails(other.actor.post(`service-quotations/${q.id}/decision`, { decision: 'APPROVED' }), 404);
    await c.actor.post(`service-quotations/${q.id}/decision`, { decision: 'APPROVED' });
    const wo = await tech.actor.post('work-orders', { ticketId });
    // Completion needs evidence, then the code that only the customer sees.
    await fails(tech.actor.post(`work-orders/${wo.id}/complete`, { otp: '000000', signedByName: 'X', completionNotes: 'Done' }), 'PHOTO_REQUIRED');
    for (const kind of ['BEFORE', 'AFTER']) { const f = await tech.actor.upload('SERVICE_PHOTO', SAMPLE_PNG, 'p.png'); await tech.actor.post(`service-tickets/${ticketId}/photos`, { fileId: f.id, kind }); }
    await fails(tech.actor.post(`work-orders/${wo.id}/complete`, { otp: '000000', signedByName: 'X', completionNotes: 'Done' }), 'CODE_WRONG');
  });
  it('lets a technician look up parts and replay a visit that was recorded without a network', async () => {
    const c = await customer(h); const b = await h.world.book(c, install.id, addDays(todayIn(), 4));
    const ticketId = (await c.actor.get(`service-bookings/${b.id}`)).serviceTicket.id;
    if (b.status === 'REQUESTED') await ro.owner.post(`service-bookings/${b.id}/confirm`);
    const a = await ro.owner.post('service-assignments', { ticketId, technicianId: tech.id });
    const parts = await tech.actor.get(`service-tickets/${ticketId}/parts`);
    expect(parts.data[0]).toMatchObject({ id: ro.products[0].variantId, unitPrice: expect.stringMatching(/^\d+\.\d\d$/), available: expect.any(Number) });
    const stranger = await h.world.technician(ro.owner, 'Tech Three', unique().phone);
    await fails(stranger.actor.get(`service-tickets/${ticketId}/parts`), 404);
    // The phone names the visit and the work order itself, so that the next queued steps can refer to them.
    const [visitId, workId] = [randomUUID(), randomUUID()];
    for (let i = 0; i < 2; i++) expect((await tech.actor.post('service-visits', { id: visitId, assignmentId: a.id })).id).toBe(visitId);
    await tech.actor.post(`service-visits/${visitId}/diagnosis`, { findings: 'Ready to fit', recommendation: 'Fit the unit' });
    for (let i = 0; i < 2; i++) expect((await tech.actor.post('work-orders', { id: workId, ticketId })).id).toBe(workId);
    await fails(tech.actor.post('service-visits', { id: visitId, assignmentId: randomUUID() }), 404);
  });
  it('keeps an unverified technician away from work', async () => {
    const t = await ro.owner.post('technicians', { fullName: 'New Tech', phone: unique().phone, skills: [{ serviceType: 'INSTALLATION' }], serviceAreas: ['600017'] });
    const c = await customer(h); const b = await h.world.book(c, install.id, addDays(todayIn(), 3));
    const ticketId = (await c.actor.get(`service-bookings/${b.id}`)).serviceTicket.id;
    if (b.status === 'REQUESTED') await ro.owner.post(`service-bookings/${b.id}/confirm`);
    await fails(ro.owner.post('service-assignments', { ticketId, technicianId: t.id }), 409);
  });
});

describe('Workflow 4: AMC', () => {
  it('sells a contract, plans and books visits automatically, renews and refunds unused visits', async () => {
    const visit = await h.world.service(ro.owner, { category: 'amc-visits', name: 'AMC visit', type: 'AMC_VISIT', price: '0' });
    const plan = await ro.owner.post('amc-plans', { serviceProductId: visit.id, name: 'Care 4', price: '2000', visits: 4, durationMonths: 12 });
    const c = await customer(h);
    const bought = await c.actor.post('amc-contracts', { planId: plan.id, addressId: c.addressId, startDate: todayIn(), preferredSlot: '09:00-12:00', assets: [{ brand: 'AquaPure', model: 'Home 8', serialNo: 'SN1' }] });
    const id = bought.contract?.id ?? bought.id;
    expect((await c.actor.get(`amc-contracts/${id}`)).status).toBe('PENDING_PAYMENT');
    await h.world.pay(c.actor, bought.paymentId ?? bought.payment.paymentId);
    const active = await c.actor.get(`amc-contracts/${id}`);
    expect(active.status).toBe('ACTIVE');
    expect(active.amcSchedules).toHaveLength(4);
    // Bring the first visit close; the scheduler books it without anyone asking.
    await h.system(() => h.db.amcSchedule.update({ where: { id: active.amcSchedules[0].id }, data: { dueDate: new Date(`${addDays(todayIn(), 3)}T00:00:00Z`) } }));
    await h.admin.post('platform/schedules/amc.visits/run'); await h.drain();
    const booked = await c.actor.get(`amc-contracts/${id}`);
    expect(booked.amcSchedules[0].status).toBe('BOOKED');
    const booking = (await c.actor.get('service-bookings')).data[0];
    await h.world.doJob(ro.owner, c.actor, booking.id, tech, undefined);
    expect((await c.actor.get(`amc-contracts/${id}`)).amcSchedules[0].status).toBe('COMPLETED');
    const renewal = await c.actor.post(`amc-contracts/${id}/renew`, {});
    expect((renewal.contract ?? renewal).id).not.toBe(id);
    await fails(c.actor.post(`amc-contracts/${id}/cancel`, { reason: 'Moving' }), 'CONTACT_PROVIDER');
    await ro.owner.post(`amc-contracts/${id}/cancel`, { reason: 'Customer moved' });
    const refund = (await h.admin.get('refunds?sort=-createdAt')).data[0];
    expect(refund).toMatchObject({ status: 'REQUESTED', amount: '1770.00' }); // three of four visits of 2360.00
  });
});

describe('Workflow 7: technician payout', () => {
  it('pays only a verified account, after approval by a second person, and only when the bank confirms', async () => {
    const run = await h.admin.post('settlement-runs', { beneficiaryType: 'TECHNICIAN', beneficiaryIds: [tech.id] });
    expect(run.created).toHaveLength(1);
    const payout = (await h.admin.get(`payout-approvals?beneficiaryId=${tech.id}`)).data[0];
    expect(payout.status).toBe('PENDING_APPROVAL');
    await fails(h.admin.post(`payout-approvals/${payout.id}/decision`, { decision: 'APPROVED' }), 403);
    const u = unique(); const finance = await h.world.platformUser('Finance Admin', u.email, u.phone, 'FINANCE_ADMIN');
    await fails(h.admin.post(`payout-approvals/${payout.id}/execute`), 409);
    await finance.post(`payout-approvals/${payout.id}/decision`, { decision: 'APPROVED' });
    const sent = await finance.post(`payout-approvals/${payout.id}/execute`);
    expect(sent.status).toBe('PROCESSING');
    await h.drain();
    expect((await finance.get(`payout-approvals/${payout.id}`)).status).toBe('SUCCEEDED');
    const mine = await tech.actor.get('technicians/me/earnings');
    expect(mine.balance).toBe('0.00');
    const list = (await ro.owner.get('technician-payouts')).data;
    const csv = await (await ro.owner.raw('GET', `technician-payouts/${list[0].id}/statement.csv`)).text();
    expect(csv).toContain('PAYABLE');
  });
});
