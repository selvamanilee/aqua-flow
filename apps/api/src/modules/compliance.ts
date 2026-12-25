import { Controller, Get, Injectable, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { addDays, addMonths, assertTransition, diffDays, isoDate, todayIn } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { userId } from '../core/auth.guard';
import { ctx } from '../core/context';
import { crudController, day } from '../core/crud';
import { Db, inTx, Tx } from '../core/db';
import { badRequest, found } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { JobService } from '../core/jobs';
import { paginate } from '../core/list';
import { FileService } from './files';
import { NotificationService } from './notifications';
import { VendorService } from './vendors';

@Injectable()
export class ComplianceService {
  constructor(private readonly db: Db, private readonly vendors: VendorService, private readonly files: FileService, private readonly notify: NotificationService, private readonly audit: AuditService, jobs: JobService) {
    jobs.every(720, 'compliance.expiry', () => this.checkExpiry());
  }
  async status() {
    const vendor = await this.vendors.mine();
    const [requirements, documents] = await Promise.all([this.vendors.requirements(vendor), this.db.vendorComplianceDocument.findMany({ where: { vendorId: vendor.id }, include: { complianceReviews: { orderBy: { createdAt: 'desc' } } }, orderBy: { version: 'desc' } })]);
    return requirements.map((r) => {
      const history = documents.filter((d) => d.requirementId === r.id);
      const current = history.find((d) => d.status === 'APPROVED') ?? history[0] ?? null;
      const daysLeft = current?.expiresAt ? diffDays(todayIn(), isoDate(current.expiresAt)) : null;
      return { requirement: r, current, history, daysLeft, state: !current ? 'MISSING' : current.status === 'APPROVED' && daysLeft !== null && daysLeft <= Math.max(0, ...r.reminderDays) ? 'EXPIRING' : current.status };
    });
  }
  submit(input: In<typeof v.complianceSubmission>) {
    return inTx(this.db, async (tx) => {
      const vendor = await this.vendors.mine(tx);
      const requirement = (await this.vendors.requirements(vendor, tx)).find((r) => r.id === input.requirementId);
      if (!requirement) throw badRequest('NOT_APPLICABLE', 'This requirement does not apply to your business');
      await this.files.assertUsable(tx, input.fileId);
      const issued = input.issuedAt;
      const expires = input.expiresAt ?? (requirement.validityMonths && issued ? addMonths(issued, requirement.validityMonths) : undefined);
      if (requirement.validityMonths && !expires) throw badRequest('EXPIRY_REQUIRED', 'Enter the issue date or the expiry date', [{ path: 'expiresAt', message: 'Enter the expiry date' }]);
      if (expires && expires <= todayIn()) throw badRequest('ALREADY_EXPIRED', 'This document has already expired', [{ path: 'expiresAt', message: 'Upload a document that is still valid' }]);
      const last = await tx.vendorComplianceDocument.findFirst({ where: { vendorId: vendor.id, requirementId: requirement.id }, orderBy: { version: 'desc' } });
      // An approved document stays in force until its replacement is approved.
      if (last && last.status === 'SUBMITTED') await tx.vendorComplianceDocument.update({ where: { id: last.id }, data: { status: 'SUPERSEDED' } });
      const doc = await tx.vendorComplianceDocument.create({ data: { tenantId: vendor.tenantId, vendorId: vendor.id, requirementId: requirement.id, documentNumber: input.documentNumber, fileId: input.fileId, issuedAt: issued ? day(issued) : null, expiresAt: expires ? day(expires) : null, version: (last?.version ?? 0) + 1, submittedById: userId() } });
      await this.audit.record(tx, 'ComplianceDocument.submit', 'VendorComplianceDocument', doc.id, { after: { code: requirement.code, version: doc.version } });
      return doc;
    });
  }
  decide(id: string, input: In<typeof v.complianceDecision>) {
    return inTx(this.db, async (tx) => {
      const doc = found(await tx.vendorComplianceDocument.findUnique({ where: { id }, include: { requirement: true } }), 'Document');
      assertTransition('compliance', doc.status, input.decision);
      const after = await tx.vendorComplianceDocument.update({ where: { id }, data: { status: input.decision, decidedAt: new Date() } });
      await tx.complianceReview.create({ data: { tenantId: doc.tenantId, documentId: id, reviewerId: userId(), decision: input.decision, remarks: input.remarks } });
      if (input.decision === 'APPROVED') {
        const previous = await tx.vendorComplianceDocument.findMany({ where: { vendorId: doc.vendorId, requirementId: doc.requirementId, id: { not: id }, status: { in: ['APPROVED', 'EXPIRED', 'REJECTED'] } } });
        await tx.complianceRenewal.updateMany({ where: { documentId: { in: previous.map((p) => p.id) } }, data: { status: 'RENEWED' } });
        await tx.vendorComplianceDocument.updateMany({ where: { id: { in: previous.map((p) => p.id) } }, data: { status: 'SUPERSEDED' } });
        if (doc.expiresAt) await tx.complianceRenewal.create({ data: { tenantId: doc.tenantId, documentId: id, dueAt: doc.expiresAt } });
      }
      await this.notify.notifyTenant(tx, doc.tenantId, 'compliance.submit', 'compliance.decided', { name: doc.requirement.name, decision: input.decision.toLowerCase(), remarks: input.remarks }, '/compliance');
      await this.audit.record(tx, `ComplianceDocument.${input.decision.toLowerCase()}`, 'VendorComplianceDocument', id, { before: { status: doc.status }, after: input, tenantId: doc.tenantId });
      return after;
    });
  }
  /** Daily job: sends each configured reminder once and expires overdue documents. */
  async checkExpiry(today = todayIn()): Promise<{ reminded: number; expired: number }> {
    let reminded = 0; let expired = 0;
    const renewals = await this.db.complianceRenewal.findMany({ where: { status: { in: ['UPCOMING'] }, dueAt: { lte: day(addDays(today, 366)) } }, include: { document: { include: { requirement: true, vendor: true } } } });
    for (const r of renewals) {
      const left = diffDays(today, isoDate(r.dueAt));
      const due = r.document.requirement.reminderDays.filter((d) => left <= d && !r.remindersSent.includes(d));
      if (left > 0 && !due.length) continue;
      await inTx(this.db, async (tx: Tx) => {
        if (left <= 0) {
          await tx.vendorComplianceDocument.updateMany({ where: { id: r.documentId, status: 'APPROVED' }, data: { status: 'EXPIRED' } });
          await tx.complianceRenewal.update({ where: { id: r.id }, data: { status: 'OVERDUE' } });
          await this.audit.record(tx, 'ComplianceDocument.expired', 'VendorComplianceDocument', r.documentId, { tenantId: r.tenantId });
          expired++;
        } else { await tx.complianceRenewal.update({ where: { id: r.id }, data: { remindersSent: [...r.remindersSent, ...due] } }); reminded++; }
        await this.notify.notifyTenant(tx, r.tenantId, 'compliance.submit', 'compliance.expiring', { name: r.document.requirement.name, date: isoDate(r.dueAt) }, '/compliance');
      });
    }
    return { reminded, expired };
  }
  async dashboard() {
    const soon = day(addDays(todayIn(), 60));
    const [byStatus, expiring, overdue, unconfirmed] = await Promise.all([
      this.db.vendorComplianceDocument.groupBy({ by: ['status'], _count: true }),
      this.db.complianceRenewal.findMany({ where: { status: 'UPCOMING', dueAt: { lte: soon } }, include: { document: { include: { requirement: { select: { name: true, code: true } }, vendor: { select: { id: true, displayName: true } } } } }, orderBy: { dueAt: 'asc' }, take: 50 }),
      this.db.complianceRenewal.count({ where: { status: 'OVERDUE' } }),
      this.db.vendorComplianceRequirement.count({ where: { active: true, legalReviewStatus: 'PENDING_LEGAL_REVIEW' } }),
    ]);
    return { documents: Object.fromEntries(byStatus.map((s) => [s.status, s._count])), expiring, overdue, requirementsAwaitingLegalReview: ctx().mode === 'platform' ? unconfirmed : undefined };
  }
}

@ApiTags('Compliance') @Controller('compliance')
export class ComplianceController {
  constructor(private readonly service: ComplianceService, private readonly db: Db) {}
  @Get('status') @Route({ summary: 'Requirements that apply to my business and where each stands', can: ['compliance.submit'] }) status() { return this.service.status(); }
  @Post('documents') @Route({ summary: 'Submit or renew a compliance document', can: ['compliance.submit'], body: v.complianceSubmission, returns: 'VendorComplianceDocument' }) submit(@Input() b: In<typeof v.complianceSubmission>) { return this.service.submit(b); }
  @Get('documents') @Route({ summary: 'Compliance documents in scope', can: ['compliance.read'], paged: true, returns: 'VendorComplianceDocument' })
  documents(@Filter() q: v.ListQuery) { return paginate(this.db.vendorComplianceDocument, q, { search: ['vendor.displayName', 'requirement.name', 'documentNumber'], filters: ['status', 'requirement.code'], sort: ['expiresAt'], include: { requirement: true, vendor: { select: { id: true, displayName: true } }, complianceReviews: { orderBy: { createdAt: 'desc' } } } }); }
  @Post('documents/:id/decision') @Route({ summary: 'Approve or reject a document', can: ['compliance.review'], body: v.complianceDecision, returns: 'VendorComplianceDocument' }) decide(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.complianceDecision>) { return this.service.decide(id, b); }
  @Get('dashboard') @Route({ summary: 'Compliance overview with upcoming expiries', can: ['compliance.read'] }) dashboard() { return this.service.dashboard(); }
}
export const ComplianceRequirementsController = crudController({ path: 'compliance-requirements', tag: 'Compliance', model: 'VendorComplianceRequirement', label: 'compliance requirement', read: ['compliance.read'], write: ['compliance.configure'], schema: v.complianceRequirement, tenant: false, list: { search: ['code', 'name'], filters: ['businessType', 'active', 'legalReviewStatus', 'mandatory'], sort: ['code'] } });
