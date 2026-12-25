import { business, customer, fails, Harness, jar, start, unique } from './harness';

let h: Harness; let seller: any; let accountId: string; let finance: any;
beforeAll(async () => {
  h = await start();
  seller = await h.world.business(business('SMALL_SELLER', 'Ravi', { individual: true, gstin: undefined }), [jar({ jar: false, deposit: '0', price: '60', mrp: '60' })]);
  const rider = await h.world.deliveryPartner(seller.owner, 'Rider', unique().phone, 'PARTNER', '0'); const c = await customer(h);
  for (let i = 0; i < 2; i++) { const o = await h.world.order(c, [[seller.products[0].variantId, 5]]); await h.world.deliver(seller.owner, c.actor, o, o.vendorOrders[0].id, rider); }
  accountId = (await h.admin.get('seller-accounts?pageSize=100')).data.find((a: any) => a.vendorId === seller.owner.vendorId).id;
  const u = unique(); finance = await h.world.platformUser('Finance', u.email, u.phone, 'FINANCE_ADMIN');
});
afterAll(async () => { await h.close(); });

describe('Workflow 6: small seller payout', () => {
  it('respects the threshold and holds, needs two people, and reconciles with the bank', async () => {
    expect((await seller.owner.get('seller-settlements/balance')).balance).toBe('542.86'); // 600 less 10% of 571.43
    await h.admin.patch(`seller-accounts/${accountId}`, { minPayout: '1000' });
    expect(await h.admin.post('settlement-runs', { beneficiaryType: 'SELLER', beneficiaryIds: [accountId] })).toMatchObject({ created: [], carriedForward: 1 });
    await h.admin.patch(`seller-accounts/${accountId}`, { minPayout: '100', onHold: true, holdReason: 'Address check' });
    const run = await h.admin.post('settlement-runs', { beneficiaryType: 'SELLER', beneficiaryIds: [accountId] });
    expect(run.created[0]).toMatchObject({ amount: '542.86', status: 'ON_HOLD' });
    const payout = (await finance.get(`payout-approvals?beneficiaryId=${accountId}`)).data[0];
    await fails(finance.post(`payout-approvals/${payout.id}/decision`, { decision: 'RELEASED' }), 'PAYOUT_BLOCKED');
    await h.admin.patch(`seller-accounts/${accountId}`, { onHold: false });
    await finance.post(`payout-approvals/${payout.id}/decision`, { decision: 'RELEASED' });
    // The seller sees the statement but cannot approve it.
    await fails(seller.owner.post(`payout-approvals/${payout.id}/decision`, { decision: 'APPROVED' }), 403);
    await finance.post(`payout-approvals/${payout.id}/decision`, { decision: 'APPROVED' });
    // Changing the account after approval stops the money.
    await seller.owner.post('vendor-registration/bank-account', { accountHolder: 'Ravi', accountNumber: '501001230000', ifsc: 'HDFC0001234', bankName: 'HDFC Bank' });
    await fails(finance.post(`payout-approvals/${payout.id}/execute`), 'PAYOUT_BLOCKED');
    const bank = (await h.admin.get(`vendor-registration/${seller.owner.vendorId}`)).vendorBankAccounts[0];
    await h.admin.post(`vendor-registration/bank-accounts/${bank.id}/decision`, { decision: 'VERIFIED', method: 'Penny drop' });
    await fails(finance.post(`payout-approvals/${payout.id}/execute`), 'BANK_CHANGED');
    await finance.post(`payout-approvals/${payout.id}/decision`, { decision: 'HELD', remarks: 'New account' });
    await finance.post(`payout-approvals/${payout.id}/decision`, { decision: 'RELEASED' });
    await finance.post(`payout-approvals/${payout.id}/decision`, { decision: 'APPROVED' });
    await finance.post(`payout-approvals/${payout.id}/execute`); await h.drain();
    const failed = await finance.get(`payout-approvals/${payout.id}`);
    expect(failed).toMatchObject({ status: 'FAILED', failureReason: expect.stringContaining('rejected') });
    expect((await seller.owner.get('seller-settlements/balance')).balance).toBe('542.86'); // nothing left the ledger
    // Correct account, new attempt.
    await seller.owner.post('vendor-registration/bank-account', { accountHolder: 'Ravi', accountNumber: '501001234567', ifsc: 'HDFC0001234', bankName: 'HDFC Bank' });
    const b2 = (await h.admin.get(`vendor-registration/${seller.owner.vendorId}`)).vendorBankAccounts[0];
    await h.admin.post(`vendor-registration/bank-accounts/${b2.id}/decision`, { decision: 'VERIFIED', method: 'Penny drop' });
    await finance.post(`payout-approvals/${payout.id}/decision`, { decision: 'HELD', remarks: 'Account corrected' });
    await finance.post(`payout-approvals/${payout.id}/decision`, { decision: 'RELEASED' });
    await finance.post(`payout-approvals/${payout.id}/decision`, { decision: 'APPROVED' });
    await finance.post(`payout-approvals/${payout.id}/execute`); await h.drain();
    expect((await finance.get(`payout-approvals/${payout.id}`)).status).toBe('SUCCEEDED');
    expect((await seller.owner.get('seller-settlements/balance')).balance).toBe('0.00');
    const rec = await finance.post('payout-reconciliation/runs', {});
    expect(rec).toMatchObject({ MISMATCHED: 0, NOT_FOUND: 0 }); // other suites may have paid somebody in the same database
    const compared = (await finance.get(`payout-reconciliation?q=${payout.payoutNo}`)).data;
    expect(compared).toHaveLength(1); expect(compared[0]).toMatchObject({ payoutId: payout.id, status: 'MATCHED' });
    const statement = (await seller.owner.get('seller-settlements')).data[0];
    expect((await seller.owner.get(`seller-settlements/${statement.id}`)).status).toBe('PAID');
  });
  it('never lets the database mark a payout as paid without the provider', async () => {
    const p = await h.system(() => h.db.payoutRecord.findFirstOrThrow({ where: { status: 'SUCCEEDED' } }));
    await expect(h.system(() => h.db.payoutRecord.update({ where: { id: p.id }, data: { providerPayoutId: null } }))).rejects.toThrow();
  });
  it('keeps every ledger append-only and equal to its cached balance', async () => {
    const entry = await h.system(() => h.db.sellerLedger.findFirstOrThrow());
    await expect(h.system(() => h.db.sellerLedger.update({ where: { id: entry.id }, data: { amount: '1' } }))).rejects.toThrow(/append|immutable|cannot/i);
    await expect(h.system(() => h.db.sellerLedger.delete({ where: { id: entry.id } }))).rejects.toThrow();
    const drift = await h.system(() => h.db.$queryRaw<any[]>`SELECT a.id FROM seller_accounts a LEFT JOIN seller_ledger l ON l.seller_account_id = a.id GROUP BY a.id HAVING a.ledger_balance <> coalesce(sum(CASE WHEN l.direction = 'CREDIT' THEN l.amount ELSE -l.amount END), 0)`);
    expect(drift).toEqual([]);
  });
});
