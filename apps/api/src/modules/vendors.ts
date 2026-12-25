import { Controller, Get, Injectable, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { assertTransition } from '@aquaflow/shared';
import type { BusinessType } from '@aquaflow/types';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { tenantId, userId } from '../core/auth.guard';
import { CacheService } from '../core/cache.service';
import { asSystem, ctx } from '../core/context';
import { day } from '../core/crud';
import { docNo, encryptField } from '../core/crypto';
import { Db, inTx, lock, Tx, Vendor, VendorStatus } from '../core/db';
import { badRequest, conflict, found } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { paginate } from '../core/list';
import { FileService } from './files';
import { NotificationService } from './notifications';

/** KYC a business must supply. An individual small seller proves identity instead of a company registration. */
export const requiredKyc = (type: BusinessType, individual: boolean): string[] => (individual ? ['PAN', 'IDENTITY_PROOF'] : type === 'SMALL_SELLER' ? ['PAN', 'IDENTITY_PROOF', 'ADDRESS_PROOF'] : ['PAN', 'GST_CERTIFICATE', 'BUSINESS_REGISTRATION', 'ADDRESS_PROOF']);
const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'business';
export const uniqueSlug = (name: string) => `${slugify(name)}-${docNo('x').slice(-5).toLowerCase()}`;

@Injectable()
export class VendorService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly notify: NotificationService, private readonly files: FileService, private readonly cache: CacheService) {}

  /** Creates the business account with its legal entity, head office, warehouse and owner in one step. */
  register(input: In<typeof v.vendorRegistration>) {
    return asSystem(() => inTx(this.db, async (tx) => {
      const uid = userId();
      const drafts = await tx.membership.count({ where: { userId: uid, tenant: { status: 'PENDING' } } });
      if (drafts >= 3) throw conflict('TOO_MANY_DRAFTS', 'Finish your open registrations first');
      const tenant = await tx.tenant.create({ data: { name: input.businessName, slug: uniqueSlug(input.businessName), businessType: input.businessType } });
      await tx.organization.create({ data: { ...input.organization, tenantId: tenant.id, isPrimary: true } });
      const address = await tx.address.create({ data: { ...input.address, tenantId: tenant.id } });
      const branch = await tx.branch.create({ data: { tenantId: tenant.id, name: 'Head office', code: 'HO', isHeadOffice: true, addressId: address.id, phone: input.contactPhone } });
      await tx.warehouse.create({ data: { tenantId: tenant.id, branchId: branch.id, name: 'Main warehouse', code: 'WH1', isDefault: true, addressId: address.id } });
      const vendor = await tx.vendor.create({ data: { tenantId: tenant.id, code: docNo('VEN'), displayName: input.businessName, slug: tenant.slug, businessType: input.businessType, isIndividual: input.isIndividual } });
      await tx.vendorProfile.create({ data: { tenantId: tenant.id, vendorId: vendor.id, description: input.description, contactName: input.contactName, contactPhone: input.contactPhone, contactEmail: input.contactEmail } });
      if (input.businessType === 'SMALL_SELLER') await tx.sellerAccount.create({ data: { tenantId: tenant.id, vendorId: vendor.id } });
      const role = found(await tx.role.findUnique({ where: { code: input.businessType } }), 'Role');
      await tx.membership.create({ data: { tenantId: tenant.id, userId: uid, branchId: branch.id, title: 'Owner' } });
      await tx.userRole.create({ data: { tenantId: tenant.id, userId: uid, roleId: role.id } });
      await tx.vendorServiceArea.create({ data: { tenantId: tenant.id, vendorId: vendor.id, postalCode: input.address.postalCode, city: input.address.city, kind: input.businessType === 'RO_SERVICE_PROVIDER' ? 'RO_SERVICE' : 'DELIVERY' } });
      await this.audit.record(tx, 'Vendor.register', 'Vendor', vendor.id, { after: { businessType: input.businessType }, tenantId: tenant.id });
      return { tenantId: tenant.id, vendorId: vendor.id, status: vendor.status };
    }));
  }
  async mine(tx: Tx | Db = this.db) { return found(await tx.vendor.findUnique({ where: { tenantId: tenantId() } }), 'Registration'); }

  /** What is still missing before a registration can be submitted or approved. */
  async checklist(vendor: Vendor, tx: Tx | Db = this.db) {
    const [docs, bank, reqs, compliance, tenant, org] = await Promise.all([
      tx.vendorDocument.findMany({ where: { vendorId: vendor.id } }), tx.vendorBankAccount.findFirst({ where: { vendorId: vendor.id, isPrimary: true } }),
      this.requirements(vendor, tx), tx.vendorComplianceDocument.findMany({ where: { vendorId: vendor.id, status: { in: ['SUBMITTED', 'APPROVED'] } } }),
      tx.tenant.findUnique({ where: { id: vendor.tenantId } }), tx.organization.findFirst({ where: { tenantId: vendor.tenantId, isPrimary: true } }),
    ]);
    const kyc = requiredKyc(vendor.businessType, vendor.isIndividual).map((docType) => { const d = docs.find((x) => x.docType === docType); return { kind: 'KYC' as const, code: docType, name: docType.replace(/_/g, ' ').toLowerCase(), submitted: !!d && d.status !== 'REJECTED', verified: d?.status === 'VERIFIED', status: d?.status ?? 'MISSING', note: d?.rejectionReason ?? null, documentId: d?.id ?? null, fileId: d?.fileId ?? null }; });
    const comp = reqs.filter((r) => r.mandatory).map((r) => { const d = compliance.filter((x) => x.requirementId === r.id).sort((a, b) => b.version - a.version)[0]; return { kind: 'COMPLIANCE' as const, code: r.code, name: r.name, submitted: !!d, verified: d?.status === 'APPROVED', status: d?.status ?? 'MISSING', note: r.legalReviewStatus === 'PENDING_LEGAL_REVIEW' ? 'Applicability is being confirmed by the compliance team' : null, documentId: d?.id ?? null, fileId: d?.fileId ?? null, requirementId: r.id }; });
    const items = [...kyc, ...comp, { kind: 'BANK' as const, code: 'BANK_ACCOUNT', name: 'bank account', submitted: !!bank && bank.status !== 'FAILED', verified: bank?.status === 'VERIFIED', status: bank?.status ?? 'MISSING', note: null, documentId: bank?.id ?? null, fileId: null }];
    return { status: vendor.status, statusReason: vendor.statusReason, tenantStatus: tenant?.status, legalName: org?.legalName, items, readyToSubmit: items.every((i) => i.submitted), readyToApprove: items.every((i) => i.verified) };
  }
  /** Rules for the business type; a state-specific rule replaces the country-wide rule with the same code. */
  async requirements(vendor: Pick<Vendor, 'tenantId' | 'businessType'>, tx: Tx | Db = this.db) {
    const office = await tx.branch.findFirst({ where: { tenantId: vendor.tenantId, isHeadOffice: true }, include: { address: true } });
    const rows = await tx.vendorComplianceRequirement.findMany({ where: { businessType: vendor.businessType, active: true, country: office?.address?.country ?? 'IN', state: { in: ['*', office?.address?.state ?? '*'] }, legalReviewStatus: { not: 'NOT_APPLICABLE' } }, orderBy: { code: 'asc' } });
    return rows.filter((r) => r.state !== '*' || !rows.some((x) => x.code === r.code && x.state !== '*'));
  }
  async transition(tx: Tx, vendor: Vendor, to: VendorStatus, remarks?: string, data: object = {}): Promise<Vendor> {
    assertTransition('vendor', vendor.status, to);
    const after = await tx.vendor.update({ where: { id: vendor.id }, data: { status: to, statusReason: remarks ?? null, ...data } });
    await tx.vendorApproval.create({ data: { tenantId: vendor.tenantId, vendorId: vendor.id, fromStatus: vendor.status, toStatus: to, actorId: ctx().userId, remarks } });
    await this.audit.record(tx, `Vendor.${to.toLowerCase()}`, 'Vendor', vendor.id, { before: { status: vendor.status }, after: { status: to, remarks }, tenantId: vendor.tenantId });
    await this.cache.invalidate(tx, 'vendors', 'products', 'services');
    return after;
  }
  updateProfile(input: In<typeof v.vendorProfile>) {
    return inTx(this.db, async (tx) => {
      const vendor = await this.mine(tx);
      const { displayName, ...profile } = input;
      if (displayName) await tx.vendor.update({ where: { id: vendor.id }, data: { displayName } });
      const after = await tx.vendorProfile.update({ where: { vendorId: vendor.id }, data: profile });
      await this.audit.record(tx, 'Vendor.profile', 'Vendor', vendor.id, { after: input });
      await this.cache.invalidate(tx, 'vendors', 'products');
      return after;
    });
  }
  private editable(vendor: Vendor): void { if (!['DRAFT', 'CHANGES_REQUESTED', 'REJECTED', 'APPROVED', 'ACTIVE'].includes(vendor.status)) throw conflict('UNDER_REVIEW', 'Your registration is being reviewed. You can change it after the decision.'); }
  addDocument(input: In<typeof v.vendorDocument>) {
    return inTx(this.db, async (tx) => {
      const vendor = await this.mine(tx); this.editable(vendor);
      await this.files.assertUsable(tx, input.fileId);
      const data = { docNumber: input.docNumber, fileId: input.fileId, expiresAt: input.expiresAt ? day(input.expiresAt) : null, status: 'PENDING' as const, rejectionReason: null, reviewedAt: null, reviewedById: null };
      const doc = await tx.vendorDocument.upsert({ where: { vendorId_docType: { vendorId: vendor.id, docType: input.docType } }, create: { ...data, tenantId: vendor.tenantId, vendorId: vendor.id, docType: input.docType }, update: data });
      await this.audit.record(tx, 'VendorDocument.submit', 'VendorDocument', doc.id, { after: { docType: input.docType } });
      return doc;
    });
  }
  /** A changed account is a new account: it starts unverified and payouts stay blocked until it is verified. */
  setBankAccount(input: In<typeof v.bankAccount>) {
    return inTx(this.db, async (tx) => {
      const vendor = await this.mine(tx); this.editable(vendor);
      await tx.vendorBankAccount.updateMany({ where: { vendorId: vendor.id, isPrimary: true }, data: { isPrimary: false } });
      const row = await tx.vendorBankAccount.create({ data: { tenantId: vendor.tenantId, vendorId: vendor.id, accountHolder: input.accountHolder, accountNumberEnc: encryptField(input.accountNumber), accountLast4: input.accountNumber.slice(-4), ifsc: input.ifsc, bankName: input.bankName } });
      await this.audit.record(tx, 'VendorBankAccount.change', 'VendorBankAccount', row.id, { after: { last4: row.accountLast4, ifsc: row.ifsc } });
      return row;
    });
  }
  submit() {
    return inTx(this.db, async (tx) => {
      const vendor = await this.mine(tx); await lock(tx, 'vendors', vendor.id);
      const list = await this.checklist(vendor, tx);
      if (!list.readyToSubmit) throw badRequest('INCOMPLETE', 'Complete the remaining items before you submit', list.items.filter((i) => !i.submitted).map((i) => ({ path: i.code, message: `Add ${i.name}` })));
      const after = await this.transition(tx, vendor, 'SUBMITTED', undefined, { submittedAt: new Date() });
      await this.notify.notifyPlatform(tx, 'vendors.review', 'vendor.submitted', { business: vendor.displayName }, `/vendors/${vendor.id}`);
      return after;
    });
  }
  /** Last onboarding step, taken by the business itself once approved and set up. */
  activate() {
    return inTx(this.db, async (tx) => {
      const vendor = await this.mine(tx); await lock(tx, 'vendors', vendor.id);
      assertTransition('vendor', vendor.status, 'ACTIVE');
      if (vendor.status === 'SUSPENDED') throw conflict('SUSPENDED', 'Contact AquaFlow support to lift the suspension');
      const missing: { path: string; message: string }[] = [];
      if (!(await tx.branch.count({ where: { tenantId: vendor.tenantId, active: true, addressId: { not: null } } }))) missing.push({ path: 'branch', message: 'Add a branch with an address' });
      if (vendor.businessType !== 'RO_SERVICE_PROVIDER' && !(await tx.product.count({ where: { vendorId: vendor.id, deletedAt: null } }))) missing.push({ path: 'product', message: 'Add your first product' });
      if (missing.length) throw badRequest('SETUP_INCOMPLETE', 'Finish the setup before you activate', missing);
      const after = await this.transition(tx, vendor, 'ACTIVE', undefined, { activatedAt: new Date() });
      await tx.tenant.update({ where: { id: vendor.tenantId }, data: { status: 'ACTIVE' } });
      return after;
    });
  }
  // Review -----------------------------------------------------------------------------------------
  async detail(id: string) {
    const vendor = found(await this.db.vendor.findUnique({ where: { id }, include: { vendorProfile: true, vendorDocuments: true, vendorBankAccounts: { orderBy: { createdAt: 'desc' } }, vendorServiceAreas: true, vendorApprovals: { orderBy: { createdAt: 'desc' } }, vendorComplianceDocuments: { include: { requirement: true }, orderBy: { createdAt: 'desc' } }, sellerAccount: true, tenant: { include: { organizations: true, branches: { include: { address: true } } } } } }), 'Vendor');
    return { ...vendor, checklist: await this.checklist(vendor) };
  }
  startReview(id: string) { return inTx(this.db, async (tx) => { await lock(tx, 'vendors', id); return this.transition(tx, found(await tx.vendor.findUnique({ where: { id } }), 'Vendor'), 'UNDER_REVIEW'); }); }
  decideDocument(id: string, input: In<typeof v.documentDecision>) {
    return inTx(this.db, async (tx) => {
      const doc = found(await tx.vendorDocument.findUnique({ where: { id } }), 'Document');
      const after = await tx.vendorDocument.update({ where: { id }, data: { status: input.decision, rejectionReason: input.reason ?? null, reviewedById: userId(), reviewedAt: new Date() } });
      await this.audit.record(tx, `VendorDocument.${input.decision.toLowerCase()}`, 'VendorDocument', id, { before: { status: doc.status }, after: input, tenantId: doc.tenantId });
      return after;
    });
  }
  decideBank(id: string, input: In<typeof v.bankDecision>) {
    return inTx(this.db, async (tx) => {
      const account = found(await tx.vendorBankAccount.findUnique({ where: { id } }), 'Bank account');
      if (account.status !== 'PENDING') throw conflict('ALREADY_DECIDED', 'This account was already checked');
      const after = await tx.vendorBankAccount.update({ where: { id }, data: { status: input.decision, verificationMethod: input.method, verificationRef: input.reference, verifiedById: userId(), verifiedAt: input.decision === 'VERIFIED' ? new Date() : null } });
      await this.audit.record(tx, `VendorBankAccount.${input.decision.toLowerCase()}`, 'VendorBankAccount', id, { after: input, tenantId: account.tenantId });
      return after;
    });
  }
  decide(id: string, input: In<typeof v.vendorDecision>) {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'vendors', id);
      const vendor = found(await tx.vendor.findUnique({ where: { id } }), 'Vendor');
      if (input.decision === 'APPROVED') {
        const list = await this.checklist(vendor, tx);
        if (!list.readyToApprove) throw badRequest('NOT_VERIFIED', 'Verify every mandatory item before approval', list.items.filter((i) => !i.verified).map((i) => ({ path: i.code, message: `${i.name}: ${i.status.toLowerCase()}` })));
      }
      const after = await this.transition(tx, vendor, input.decision, input.remarks, input.decision === 'APPROVED' ? { approvedAt: new Date() } : {});
      await this.notify.notifyTenant(tx, vendor.tenantId, 'vendors.register', 'vendor.decided', { business: vendor.displayName, decision: input.decision.replace('_', ' ').toLowerCase(), remarks: input.remarks }, '/onboarding');
      return after;
    });
  }
  suspend(id: string, reason: string, restore = false) {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'vendors', id);
      const vendor = found(await tx.vendor.findUnique({ where: { id } }), 'Vendor');
      if (restore && vendor.status !== 'SUSPENDED') throw conflict('NOT_SUSPENDED', 'This vendor is not suspended');
      const after = await this.transition(tx, vendor, restore ? 'ACTIVE' : 'SUSPENDED', reason);
      await tx.tenant.update({ where: { id: vendor.tenantId }, data: { status: restore ? 'ACTIVE' : 'SUSPENDED' } });
      return after;
    });
  }
  setServiceAreas(input: In<typeof v.serviceAreas>) {
    return inTx(this.db, async (tx) => {
      const vendor = await this.mine(tx);
      await tx.vendorServiceArea.deleteMany({ where: { vendorId: vendor.id, kind: input.kind } });
      await tx.vendorServiceArea.createMany({ data: [...new Set(input.postalCodes)].map((postalCode) => ({ tenantId: vendor.tenantId, vendorId: vendor.id, kind: input.kind, postalCode })) });
      await this.audit.record(tx, 'Vendor.service_areas', 'Vendor', vendor.id, { after: input });
      await this.cache.invalidate(tx, 'vendors', 'products', 'services');
      return { kind: input.kind, postalCodes: input.postalCodes };
    });
  }
}

@ApiTags('Vendor registration') @Controller('vendor-registration')
export class VendorRegistrationController {
  constructor(private readonly vendors: VendorService, private readonly db: Db) {}
  @Post() @Route({ summary: 'Register a business', body: v.vendorRegistration }) register(@Input() b: In<typeof v.vendorRegistration>) { return this.vendors.register(b); }
  @Get('current') @Route({ summary: 'My registration with its checklist', can: ['vendors.register'], returns: 'Vendor' }) async current() { return this.vendors.detail((await this.vendors.mine()).id); }
  @Patch('profile') @Route({ summary: 'Update my business profile', can: ['vendors.register'], body: v.vendorProfile, returns: 'VendorProfile' }) profile(@Input() b: In<typeof v.vendorProfile>) { return this.vendors.updateProfile(b); }
  @Post('documents') @Route({ summary: 'Submit or replace a KYC document', can: ['vendors.register'], body: v.vendorDocument, returns: 'VendorDocument' }) document(@Input() b: In<typeof v.vendorDocument>) { return this.vendors.addDocument(b); }
  @Post('bank-account') @Route({ summary: 'Set the payout bank account', can: ['vendors.register'], body: v.bankAccount, returns: 'VendorBankAccount' }) bank(@Input() b: In<typeof v.bankAccount>) { return this.vendors.setBankAccount(b); }
  @Post('submit') @Route({ summary: 'Submit or resubmit for review', can: ['vendors.register'], returns: 'Vendor' }) submit() { return this.vendors.submit(); }
  @Post('activate') @Route({ summary: 'Go live after approval', can: ['vendors.register'], returns: 'Vendor' }) activate() { return this.vendors.activate(); }

  @Get('queue') @Route({ summary: 'Registrations to review', can: ['vendors.review'], paged: true, returns: 'Vendor' })
  queue(@Filter() q: v.ListQuery) { return paginate(this.db.vendor, q, { where: { status: { not: 'DRAFT' } }, search: ['displayName', 'code'], filters: ['status', 'businessType'], sort: ['submittedAt', 'displayName'], orderBy: [{ submittedAt: 'asc' }] }); }
  @Get(':id') @Route({ summary: 'Full registration file', can: ['vendors.review'], returns: 'Vendor' }) get(@Param('id', ParseUUIDPipe) id: string) { return this.vendors.detail(id); }
  @Post(':id/start-review') @Route({ summary: 'Take a registration into review', can: ['vendors.review'], returns: 'Vendor' }) start(@Param('id', ParseUUIDPipe) id: string) { return this.vendors.startReview(id); }
  @Post('documents/:id/decision') @Route({ summary: 'Verify or reject a KYC document', can: ['vendors.review'], body: v.documentDecision, returns: 'VendorDocument' }) decideDoc(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.documentDecision>) { return this.vendors.decideDocument(id, b); }
  @Post('bank-accounts/:id/decision') @Route({ summary: 'Record the bank verification result', can: ['vendors.review'], body: v.bankDecision, returns: 'VendorBankAccount' }) decideBank(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.bankDecision>) { return this.vendors.decideBank(id, b); }
  @Post(':id/decision') @Route({ summary: 'Approve, reject or request changes', can: ['vendors.review'], body: v.vendorDecision, returns: 'Vendor' }) decide(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.vendorDecision>) { return this.vendors.decide(id, b); }
}

const PUBLIC_VENDOR = { id: true, displayName: true, slug: true, businessType: true, ratingSum: true, ratingCount: true, vendorProfile: { select: { description: true, logoKey: true, minOrderAmount: true, deliveryFee: true, freeDeliveryAbove: true, leadTimeHours: true, acceptsCod: true } } } as const;
@ApiTags('Vendors') @Controller('vendors')
export class VendorsController {
  constructor(private readonly db: Db, private readonly vendors: VendorService, private readonly cache: CacheService, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'Directory of active vendors', public: true, paged: true, returns: 'Vendor' })
  list(@Filter() q: v.ListQuery) { return this.cache.common('vendors', `list:${JSON.stringify(q)}`, () => asSystem(async () => paginate(this.db.vendor, q, { where: { status: 'ACTIVE', deletedAt: null }, search: ['displayName'], filters: ['businessType'], sort: ['displayName'], select: PUBLIC_VENDOR }))); }
  @Get('admin') @Route({ summary: 'All vendors with status and balances', can: ['vendors.review', 'settlements.process', 'tenants.platform'], paged: true, returns: 'Vendor' })
  admin(@Filter() q: v.ListQuery) { return paginate(this.db.vendor, q, { search: ['displayName', 'code'], filters: ['status', 'businessType'], sort: ['displayName', 'ledgerBalance'], include: { sellerAccount: { select: { id: true, ledgerBalance: true } } } }); }
  @Get('by-slug/:slug') @Route({ summary: 'Public vendor profile', public: true, returns: 'Vendor' })
  async bySlug(@Param('slug') slug: string) { return found(await this.cache.common('vendors', `slug:${slug}`, () => asSystem(async () => this.db.vendor.findFirst({ where: { slug, status: 'ACTIVE' }, select: PUBLIC_VENDOR }))), 'Vendor'); }
  @Get('service-areas') @Route({ summary: 'PIN codes I serve', can: ['tenants.read'], returns: 'VendorServiceArea' }) areas() { return this.db.vendorServiceArea.findMany({ where: { tenantId: tenantId() }, orderBy: { postalCode: 'asc' } }); }
  @Put('service-areas') @Route({ summary: 'Replace the PIN codes I serve', can: ['tenants.manage'], body: v.serviceAreas }) setAreas(@Input() b: In<typeof v.serviceAreas>) { return this.vendors.setServiceAreas(b); }
  @Post(':id/suspend') @Route({ summary: 'Suspend a vendor', can: ['vendors.review'], body: v.reason, returns: 'Vendor' }) suspend(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.vendors.suspend(id, b.reason); }
  @Post(':id/restore') @Route({ summary: 'Lift a suspension', can: ['vendors.review'], body: v.reason, returns: 'Vendor' }) restore(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.vendors.suspend(id, b.reason, true); }
  @Patch(':id/commission') @Route({ summary: 'Set a vendor-specific commission rate', can: ['commissions.manage'], body: v.vendorCommission, returns: 'Vendor' })
  commission(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.vendorCommission>) { return inTx(this.db, async (tx) => { const before = found(await tx.vendor.findUnique({ where: { id } }), 'Vendor'); const after = await tx.vendor.update({ where: { id }, data: b }); await this.audit.record(tx, 'Vendor.commission', 'Vendor', id, { before: { commissionRate: before.commissionRate }, after: b, tenantId: before.tenantId }); return after; }); }
}
