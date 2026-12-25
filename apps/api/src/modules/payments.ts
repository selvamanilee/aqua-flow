import { Controller, Get, Headers, Injectable, Logger, Param, ParseUUIDPipe, Post, RawBodyRequest, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { randomBytes } from 'node:crypto';
import { assertTransition, fromMinor, toMinor } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { customerId } from '../core/auth.guard';
import { asSystem, ctx } from '../core/context';
import { docNo, hmac, safeEqual, sha256 } from '../core/crypto';
import { Db, inTx, lock, Payment, PaymentMethod, PaymentPurpose, Refund, Tx } from '../core/db';
import { env } from '../core/env';
import { badRequest, conflict, DomainError, forbidden, found, notFound } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { JobService } from '../core/jobs';
import { paginate } from '../core/list';
import { WalletService } from './finance';
import { NotificationService } from './notifications';

// Provider ports ------------------------------------------------------------------------------------------
export interface GatewayEvent { eventId: string; type: string; kind: 'payment.captured' | 'payment.failed' | 'refund' | 'payout' | 'other'; providerOrderId?: string; providerPaymentId?: string; providerRef?: string; amountMinor?: number; reason?: string }
export interface PaymentGateway {
  readonly name: string;
  createOrder(p: { amountMinor: number; currency: string; receipt: string }): Promise<{ providerOrderId: string; checkout: Record<string, unknown> }>;
  verifySignature(p: { providerOrderId: string; providerPaymentId: string; signature: string }): boolean;
  fetchPayment(id: string): Promise<{ captured: boolean; amountMinor: number; providerOrderId: string }>;
  refund(p: { providerPaymentId: string; amountMinor: number; reference: string }): Promise<{ id: string; status: 'pending' | 'processed' | 'failed' }>;
  fetchRefund(id: string): Promise<{ status: 'pending' | 'processed' | 'failed' }>;
  parseWebhook(raw: Buffer, signature: string | undefined): GatewayEvent;
}
export type PayoutState = 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
export interface PayoutGateway {
  readonly name: string;
  create(p: { amountMinor: number; accountHolder: string; accountNumber: string; ifsc: string; reference: string; idempotencyKey: string }): Promise<{ id: string }>;
  fetch(id: string): Promise<{ status: PayoutState; amountMinor: number; reason?: string }>;
}

/** Development adapter. No money moves; ids are prefixed `sandbox_` and production refuses to start with it. */
export class SandboxGateway implements PaymentGateway {
  readonly name = 'sandbox';
  private readonly secret = env().JWT_SECRET;
  async createOrder(p: { amountMinor: number; receipt: string }) { const providerOrderId = `sandbox_order_${p.amountMinor}_${randomBytes(6).toString('hex')}`; return { providerOrderId, checkout: { sandbox: true, providerOrderId, amountMinor: p.amountMinor } }; }
  sign(orderId: string, paymentId: string): string { return hmac(`${orderId}|${paymentId}`, this.secret); }
  verifySignature(p: { providerOrderId: string; providerPaymentId: string; signature: string }) { return safeEqual(p.signature, this.sign(p.providerOrderId, p.providerPaymentId)); }
  paymentIdFor(orderId: string): string { return `sandbox_pay_${orderId.replace('sandbox_order_', '')}`; }
  async fetchPayment(id: string) { const rest = id.replace('sandbox_pay_', ''); return { captured: true, amountMinor: Number(rest.split('_')[0]), providerOrderId: `sandbox_order_${rest}` }; }
  async refund(p: { reference: string }) { return { id: `sandbox_refund_${p.reference}`, status: 'processed' as const }; }
  async fetchRefund() { return { status: 'processed' as const }; }
  parseWebhook(raw: Buffer, signature?: string): GatewayEvent {
    if (!signature || !safeEqual(signature, hmac(raw, this.secret))) throw forbidden('Invalid webhook signature');
    return JSON.parse(raw.toString('utf8'));
  }
}
async function razorpay(method: string, path: string, body?: object, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(`https://api.razorpay.com/v1${path}`, { method, signal: AbortSignal.timeout(20_000), headers: { Authorization: `Basic ${Buffer.from(`${env().RAZORPAY_KEY_ID}:${env().RAZORPAY_KEY_SECRET}`).toString('base64')}`, 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new DomainError(res.status >= 500 ? 503 : 502, 'PROVIDER_ERROR', json?.error?.description ?? `The payment provider answered ${res.status}`);
  return json;
}
export class RazorpayGateway implements PaymentGateway {
  readonly name = 'razorpay';
  async createOrder(p: { amountMinor: number; currency: string; receipt: string }) { const o = await razorpay('POST', '/orders', { amount: p.amountMinor, currency: p.currency, receipt: p.receipt.slice(0, 40), payment_capture: 1 }); return { providerOrderId: o.id, checkout: { keyId: env().RAZORPAY_KEY_ID, providerOrderId: o.id, amountMinor: p.amountMinor, currency: p.currency } }; }
  verifySignature(p: { providerOrderId: string; providerPaymentId: string; signature: string }) { return safeEqual(p.signature, hmac(`${p.providerOrderId}|${p.providerPaymentId}`, env().RAZORPAY_KEY_SECRET!)); }
  async fetchPayment(id: string) { const p = await razorpay('GET', `/payments/${encodeURIComponent(id)}`); return { captured: p.status === 'captured' || p.status === 'refunded', amountMinor: p.amount, providerOrderId: p.order_id }; }
  async refund(p: { providerPaymentId: string; amountMinor: number; reference: string }) { const r = await razorpay('POST', `/payments/${encodeURIComponent(p.providerPaymentId)}/refund`, { amount: p.amountMinor, receipt: p.reference, notes: { reference: p.reference } }, { 'X-Refund-Idempotency': p.reference }); return { id: r.id, status: r.status }; }
  async fetchRefund(id: string) { const r = await razorpay('GET', `/refunds/${encodeURIComponent(id)}`); return { status: r.status }; }
  parseWebhook(raw: Buffer, signature?: string): GatewayEvent {
    if (!signature || !safeEqual(signature, hmac(raw, env().RAZORPAY_WEBHOOK_SECRET!))) throw forbidden('Invalid webhook signature');
    const e = JSON.parse(raw.toString('utf8'));
    const payment = e.payload?.payment?.entity; const refund = e.payload?.refund?.entity; const payout = e.payload?.payout?.entity;
    const base = { eventId: sha256(raw), type: String(e.event) };
    if (e.event === 'payment.captured' || e.event === 'order.paid') return { ...base, kind: 'payment.captured', providerOrderId: payment?.order_id, providerPaymentId: payment?.id, amountMinor: payment?.amount };
    if (e.event === 'payment.failed') return { ...base, kind: 'payment.failed', providerOrderId: payment?.order_id, providerPaymentId: payment?.id, reason: payment?.error_description };
    if (refund) return { ...base, kind: 'refund', providerRef: refund.id };
    if (payout) return { ...base, kind: 'payout', providerRef: payout.id };
    return { ...base, kind: 'other' };
  }
}
export class SandboxPayouts implements PayoutGateway {
  readonly name = 'sandbox';
  /** Accounts ending in 0000 fail, so the failure path can be exercised. The same key always yields the same payout. */
  async create(p: { amountMinor: number; accountNumber: string; idempotencyKey: string }) { return { id: `sandbox_payout_${p.accountNumber.endsWith('0000') ? 'fail' : 'ok'}_${p.amountMinor}_${sha256(p.idempotencyKey).slice(0, 12)}` }; }
  async fetch(id: string) { const [, , outcome, amount] = id.split('_'); return outcome === 'fail' ? { status: 'FAILED' as const, amountMinor: Number(amount), reason: 'Sandbox: beneficiary bank rejected the transfer' } : { status: 'SUCCEEDED' as const, amountMinor: Number(amount) }; }
}
export class RazorpayXPayouts implements PayoutGateway {
  readonly name = 'razorpayx';
  async create(p: { amountMinor: number; accountHolder: string; accountNumber: string; ifsc: string; reference: string; idempotencyKey: string }) {
    const r = await razorpay('POST', '/payouts', { account_number: env().RAZORPAYX_ACCOUNT_NUMBER, amount: p.amountMinor, currency: 'INR', mode: 'IMPS', purpose: 'vendor bill', queue_if_low_balance: true, reference_id: p.reference, fund_account: { account_type: 'bank_account', bank_account: { name: p.accountHolder, ifsc: p.ifsc, account_number: p.accountNumber }, contact: { name: p.accountHolder, type: 'vendor' } } }, { 'X-Payout-Idempotency': p.idempotencyKey });
    return { id: r.id };
  }
  async fetch(id: string) { const r = await razorpay('GET', `/payouts/${encodeURIComponent(id)}`); const status: PayoutState = r.status === 'processed' ? 'SUCCEEDED' : ['reversed', 'cancelled', 'rejected', 'failed'].includes(r.status) ? 'FAILED' : 'PROCESSING'; return { status, amountMinor: r.amount, reason: r.status_details?.description ?? r.failure_reason }; }
}

// Payments -----------------------------------------------------------------------------------------------------
type CaptureHandler = (tx: Tx, payment: Payment) => Promise<void>;
export interface NewPayment { customerId?: string; payerTenantId?: string; purpose: PaymentPurpose; referenceId: string; method: PaymentMethod; amount: string; allocations: { tenantId: string; amount: string; vendorOrderId?: string; invoiceId?: string }[] }

@Injectable()
export class PaymentService {
  readonly gateway: PaymentGateway = env().PAYMENT_PROVIDER === 'razorpay' ? new RazorpayGateway() : new SandboxGateway();
  private readonly log = new Logger('Payments');
  private readonly onCapture = new Map<PaymentPurpose, CaptureHandler>();
  private readonly refundListeners: ((tx: Tx, refund: Refund, payment: Payment) => Promise<void>)[] = [];
  private payoutHook: ((ref: string) => Promise<void>) | null = null;
  constructor(private readonly db: Db, private readonly wallet: WalletService, private readonly audit: AuditService, private readonly notify: NotificationService, private readonly jobs: JobService) {
    jobs.register('refund.process', (p) => this.processRefund(p.refundId));
    this.captured('WALLET_TOPUP', async (tx, p) => { await this.wallet.move(tx, p.customerId!, 'CREDIT', p.amount, 'Payment', p.id, 'Wallet top-up'); });
  }
  captured(purpose: PaymentPurpose, handler: CaptureHandler): void { this.onCapture.set(purpose, handler); }
  onRefunded(fn: (tx: Tx, refund: Refund, payment: Payment) => Promise<void>): void { this.refundListeners.push(fn); }
  onPayoutEvent(fn: (ref: string) => Promise<void>): void { this.payoutHook = fn; }

  async create(tx: Tx, p: NewPayment): Promise<Payment> {
    const provider = p.method === 'ONLINE' ? this.gateway.name : p.method.toLowerCase();
    const payment = await asSystem(async () => tx.payment.create({ data: { paymentNo: docNo('PAY'), customerId: p.customerId, payerTenantId: p.payerTenantId, purpose: p.purpose, referenceId: p.referenceId, method: p.method, amount: p.amount, provider } }));
    await asSystem(async () => tx.paymentAllocation.createMany({ data: p.allocations.map((a) => ({ paymentId: payment.id, ...a })) }));
    return payment;
  }
  /** Customers are narrowed by the data layer; a business may only touch payments it makes itself. */
  private async own(paymentId: string): Promise<Payment> {
    const c = ctx();
    const p = found(await this.db.payment.findUnique({ where: { id: paymentId } }), 'Payment');
    if (c.mode === 'platform' || (c.mode === 'tenant' && p.payerTenantId !== c.tenantId)) throw notFound('Payment');
    return p;
  }
  /** Opens (or re-opens) the gateway order. Called after commit: a slow provider must not hold database locks. */
  async session(paymentId: string) {
    const p = await this.own(paymentId);
    if (p.method !== 'ONLINE') throw badRequest('NOT_ONLINE', 'This payment is not made online');
    if (!['PENDING', 'FAILED'].includes(p.status)) throw conflict('PAYMENT_CLOSED', 'This payment is already completed or cancelled');
    if (p.providerOrderId && p.provider === 'sandbox') return { paymentId: p.id, amount: p.amount, provider: p.provider, checkout: { sandbox: true, providerOrderId: p.providerOrderId } };
    const order = await this.gateway.createOrder({ amountMinor: toMinor(p.amount), currency: p.currency, receipt: p.paymentNo });
    await this.db.payment.update({ where: { id: p.id }, data: { providerOrderId: order.providerOrderId, provider: this.gateway.name } });
    return { paymentId: p.id, amount: p.amount, provider: this.gateway.name, checkout: order.checkout };
  }
  /** Browser return leg: the signature proves origin, then the provider is asked for the real status and amount. */
  async confirm(paymentId: string, b: In<typeof v.paymentConfirm>) {
    const p = await this.own(paymentId);
    if (p.providerOrderId !== b.providerOrderId || !this.gateway.verifySignature(b)) throw badRequest('SIGNATURE_INVALID', 'The payment could not be verified');
    const actual = await this.gateway.fetchPayment(b.providerPaymentId);
    if (actual.providerOrderId !== b.providerOrderId) throw badRequest('SIGNATURE_INVALID', 'The payment could not be verified');
    if (!actual.captured) return { status: p.status, message: 'The bank has not confirmed the payment yet' };
    return this.capture(p.id, b.providerPaymentId, actual.amountMinor);
  }
  /** Starts a payment for something that is already saved. An outage of the provider must not lose it: the payment can be started again later. */
  async start(paymentId: string): Promise<{ paymentId: string; unavailable?: true }> { try { return await this.session(paymentId); } catch { return { paymentId, unavailable: true }; } }
  async sandboxComplete(paymentId: string, outcome: 'success' | 'failure') {
    if (!(this.gateway instanceof SandboxGateway)) throw badRequest('NOT_SANDBOX', 'The payment simulator is not available');
    const p = await this.own(paymentId);
    if (!p.providerOrderId) throw badRequest('NO_SESSION', 'Start the payment first');
    if (outcome === 'failure') return this.fail(p.id, 'Declined in the payment simulator');
    const providerPaymentId = this.gateway.paymentIdFor(p.providerOrderId);
    return this.confirm(p.id, { providerOrderId: p.providerOrderId, providerPaymentId, signature: this.gateway.sign(p.providerOrderId, providerPaymentId) });
  }
  capture(paymentId: string, providerPaymentId: string, amountMinor: number) { return asSystem(() => inTx(this.db, (tx) => this.captureTx(tx, paymentId, providerPaymentId, amountMinor))); }
  /** Exactly-once: the row lock plus the status check make webhook, browser return and retries converge. */
  async captureTx(tx: Tx, paymentId: string, providerPaymentId: string, amountMinor: number): Promise<{ status: string }> {
    await lock(tx, 'payments', paymentId);
    const p = found(await tx.payment.findUnique({ where: { id: paymentId } }), 'Payment');
    if (['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(p.status)) return { status: p.status };
    if (toMinor(p.amount) !== amountMinor) {
      await this.audit.record(tx, 'Payment.amount_mismatch', 'Payment', p.id, { after: { expected: p.amount, receivedMinor: amountMinor } });
      throw conflict('AMOUNT_MISMATCH', 'The paid amount does not match the amount due');
    }
    const late = p.status === 'CANCELLED';
    const after = await tx.payment.update({ where: { id: p.id }, data: { status: 'CAPTURED', providerPaymentId, capturedAt: new Date(), failureReason: null } });
    await tx.paymentTransaction.create({ data: { paymentId: p.id, type: 'CAPTURE', status: 'SUCCEEDED', amount: p.amount, providerRef: providerPaymentId } });
    if (late) await this.requestRefund(tx, after, { amount: p.amount.toFixed(2), reason: 'Paid after the order had expired', auto: true });
    else await this.onCapture.get(p.purpose)?.(tx, after);
    await this.audit.record(tx, 'Payment.captured', 'Payment', p.id, { after: { amount: p.amount, method: p.method } });
    return { status: 'CAPTURED' };
  }
  fail(paymentId: string, reason: string) {
    return asSystem(() => inTx(this.db, async (tx) => {
      await lock(tx, 'payments', paymentId);
      const p = found(await tx.payment.findUnique({ where: { id: paymentId } }), 'Payment');
      if (p.status !== 'PENDING') return { status: p.status };
      await tx.payment.update({ where: { id: p.id }, data: { status: 'FAILED', failureReason: reason } });
      await tx.paymentTransaction.create({ data: { paymentId: p.id, type: 'CAPTURE', status: 'FAILED', amount: p.amount, payload: { reason } } });
      if (p.purpose === 'ORDER') await tx.order.updateMany({ where: { id: p.referenceId, status: 'PENDING_PAYMENT' }, data: { status: 'PAYMENT_FAILED' } });
      return { status: 'FAILED' };
    }));
  }
  async webhook(provider: string, raw: Buffer, signature: string | undefined): Promise<{ received: true }> {
    if (provider !== this.gateway.name) throw badRequest('PROVIDER_UNKNOWN', 'This provider is not configured');
    const event = this.gateway.parseWebhook(raw, signature);
    const { count } = await this.db.webhookEvent.createMany({ data: [{ provider, eventId: event.eventId, type: event.type, payload: { ...event } }], skipDuplicates: true });
    const where = { provider_eventId: { provider, eventId: event.eventId } };
    if (!count && (await this.db.webhookEvent.findUnique({ where }))?.processedAt) return { received: true };
    try {
      await asSystem(async () => {
        if (event.kind === 'payment.captured' || event.kind === 'payment.failed') {
          const p = event.providerOrderId ? await this.db.payment.findFirst({ where: { provider, providerOrderId: event.providerOrderId } }) : null;
          if (!p) this.log.warn(`Webhook for unknown order ${event.providerOrderId}`);
          else if (event.kind === 'payment.captured') await this.capture(p.id, event.providerPaymentId!, event.amountMinor!);
          else await this.fail(p.id, event.reason ?? 'Payment failed');
        } else if (event.kind === 'refund') { const r = await this.db.refund.findFirst({ where: { providerRefundId: event.providerRef } }); if (r) await this.processRefund(r.id); }
        else if (event.kind === 'payout' && event.providerRef) await this.payoutHook?.(event.providerRef);
      });
      await this.db.webhookEvent.update({ where, data: { processedAt: new Date(), error: null } });
    } catch (e: any) { await this.db.webhookEvent.update({ where, data: { error: String(e.message).slice(0, 500) } }); throw e; }
    return { received: true };
  }

  // Refunds --------------------------------------------------------------------------------------------------
  async requestRefund(tx: Tx, payment: Payment, o: { amount: string; reason: string; vendorOrderId?: string; toWallet?: boolean; auto?: boolean }) {
    await lock(tx, 'payments', payment.id);
    const p = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    if (!['CAPTURED', 'PARTIALLY_REFUNDED'].includes(p.status)) throw conflict('NOT_REFUNDABLE', 'Only a completed payment can be refunded');
    const open = await tx.refund.aggregate({ where: { paymentId: p.id, status: { in: ['REQUESTED', 'PROCESSING', 'FAILED'] } }, _sum: { amount: true } });
    const left = toMinor(p.amount) - toMinor(p.refundedAmount) - toMinor(open._sum.amount ?? 0);
    if (toMinor(o.amount) > left) throw conflict('REFUND_TOO_HIGH', `At most ${fromMinor(Math.max(0, left))} can still be refunded`);
    const refund = await asSystem(async () => tx.refund.create({ data: { paymentId: p.id, customerId: p.customerId, refundNo: docNo('RFD'), vendorOrderId: o.vendorOrderId, amount: o.amount, reason: o.reason, toWallet: p.method === 'ONLINE' ? !!o.toWallet : true, requestedById: ctx().userId } }));
    if (o.auto) await this.jobs.enqueue(tx, 'refund.process', { refundId: refund.id }, { key: `refund:${refund.id}`, maxAttempts: 10 });
    return refund;
  }
  decideRefund(id: string, b: In<typeof v.refundDecision>) {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'refunds', id);
      const r = found(await tx.refund.findUnique({ where: { id } }), 'Refund');
      if (b.decision === 'REJECT') { assertTransition('refund', r.status, 'REJECTED'); }
      else if (r.requestedById && r.requestedById === ctx().userId) throw forbidden('A refund must be approved by someone other than the person who requested it');
      const after = await tx.refund.update({ where: { id }, data: { decidedById: ctx().userId, ...(b.decision === 'REJECT' && { status: 'REJECTED', failureReason: b.remarks }) } });
      if (b.decision === 'APPROVE') await this.jobs.enqueue(tx, 'refund.process', { refundId: id }, { key: `refund:${id}:${Date.now()}`, maxAttempts: 10 });
      await this.audit.record(tx, `Refund.${b.decision.toLowerCase()}`, 'Refund', id, { after: b });
      return after;
    });
  }
  /** Safe to repeat: the refund number is the provider's idempotency reference and completion happens once. */
  async processRefund(id: string): Promise<void> {
    const r = await inTx(this.db, async (tx) => {
      await lock(tx, 'refunds', id);
      const row = found(await tx.refund.findUnique({ where: { id }, include: { payment: true } }), 'Refund');
      if (['SUCCEEDED', 'REJECTED'].includes(row.status)) return null;
      if (row.status !== 'PROCESSING') { assertTransition('refund', row.status, 'PROCESSING'); await tx.refund.update({ where: { id }, data: { status: 'PROCESSING' } }); }
      return row;
    });
    if (!r) return;
    if (r.toWallet) return this.completeRefund(id, null);
    const result = r.providerRefundId ? { id: r.providerRefundId, ...(await this.gateway.fetchRefund(r.providerRefundId)) } : await this.gateway.refund({ providerPaymentId: r.payment.providerPaymentId!, amountMinor: toMinor(r.amount), reference: r.refundNo });
    if (!r.providerRefundId) await this.db.refund.update({ where: { id }, data: { providerRefundId: result.id } });
    if (result.status === 'processed') return this.completeRefund(id, result.id);
    if (result.status === 'failed') { await this.db.refund.update({ where: { id }, data: { status: 'FAILED', failureReason: 'The provider rejected the refund' } }); return; }
    throw new Error('The provider is still processing this refund'); // retried with backoff until it settles
  }
  private completeRefund(id: string, providerRef: string | null): Promise<void> {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'refunds', id);
      const r = await tx.refund.findUniqueOrThrow({ where: { id }, include: { payment: true, customer: true } });
      if (r.status === 'SUCCEEDED') return;
      await lock(tx, 'payments', r.paymentId);
      const p = await tx.payment.findUniqueOrThrow({ where: { id: r.paymentId } });
      const refunded = toMinor(p.refundedAmount) + toMinor(r.amount);
      if (r.toWallet) await this.wallet.move(tx, r.customerId!, 'CREDIT', r.amount, 'Refund', r.id, `Refund ${r.refundNo}`);
      await tx.refund.update({ where: { id }, data: { status: 'SUCCEEDED', completedAt: new Date() } });
      await tx.payment.update({ where: { id: p.id }, data: { refundedAmount: fromMinor(refunded), status: refunded >= toMinor(p.amount) ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } });
      await tx.paymentTransaction.create({ data: { paymentId: p.id, type: 'REFUND', status: 'SUCCEEDED', amount: r.amount, providerRef: providerRef ?? undefined } });
      for (const fn of this.refundListeners) await fn(tx, r, p);
      await this.notify.notify(tx, [r.customer?.userId], 'refund.completed', { number: r.refundNo, amount: r.amount.toFixed(2) }, { link: '/orders' });
      await this.audit.record(tx, 'Refund.succeeded', 'Refund', id, { after: { amount: r.amount, toWallet: r.toWallet } });
    });
  }
}

@ApiTags('Payments') @Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentService, private readonly db: Db) {}
  // Declared first: "webhooks/sandbox" would otherwise match ":id/sandbox".
  @Post('payments/webhooks/:provider') @Route({ summary: 'Signed provider notifications', public: true, status: 200 })
  webhook(@Param('provider') provider: string, @Req() req: RawBodyRequest<Request>, @Headers('x-razorpay-signature') a?: string, @Headers('x-sandbox-signature') b?: string) { return this.payments.webhook(provider, req.rawBody ?? Buffer.alloc(0), a ?? b); }
  @Get('payments') @Route({ summary: 'Payments in scope', can: ['payments.read', 'orders.place'], paged: true, returns: 'Payment' })
  list(@Filter() q: v.ListQuery) {
    const c = ctx();
    return paginate(this.db.payment, q, { where: c.mode === 'tenant' ? { paymentAllocations: { some: { tenantId: c.tenantId } } } : c.mode === 'customer' ? { customerId: customerId() } : {}, search: ['paymentNo', 'providerPaymentId'], filters: ['status', 'method', 'purpose'], sort: ['amount', 'capturedAt'], include: { customer: { select: { name: true } }, ...(c.mode === 'tenant' && { paymentAllocations: { where: { tenantId: c.tenantId } } }) } });
  }
  @Post('payments/:id/session') @Route({ summary: 'Start or retry an online payment', can: ['orders.place', 'distribution.buy'] }) session(@Param('id', ParseUUIDPipe) id: string) { return this.payments.session(id); }
  @Post('payments/:id/confirm') @Route({ summary: 'Confirm a payment returned by the gateway', can: ['orders.place', 'distribution.buy'], body: v.paymentConfirm }) confirm(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.paymentConfirm>) { return this.payments.confirm(id, b); }
  @Post('payments/:id/sandbox') @Route({ summary: 'Development only: simulate the gateway result', can: ['orders.place', 'distribution.buy'], body: v.devPayment }) sandbox(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.devPayment>) { return this.payments.sandboxComplete(id, b.outcome); }
  @Post('payments/wallet-topup') @Route({ summary: 'Add money to my wallet', can: ['orders.place'], body: v.walletTopup })
  async topup(@Input() b: In<typeof v.walletTopup>) { const p = await inTx(this.db, (tx) => this.payments.create(tx, { customerId: customerId(), purpose: 'WALLET_TOPUP', referenceId: customerId(), method: 'ONLINE', amount: b.amount, allocations: [] })); return this.payments.session(p.id); }

  @Post('payments/invoices/:id') @Route({ summary: 'Pay the open amount of an invoice online', can: ['orders.place', 'distribution.buy'] })
  async payInvoice(@Param('id', ParseUUIDPipe) id: string) {
    const c = ctx();
    const paymentId = await inTx(this.db, async (tx) => {
      const inv = found(await tx.invoice.findUnique({ where: { id } }), 'Invoice'); // narrowed to the caller
      if (c.mode === 'tenant' && inv.buyerTenantId !== c.tenantId) throw notFound('Invoice');
      await lock(tx, 'invoices', id);
      const open = fromMinor(toMinor(inv.total) - toMinor(inv.amountPaid) - toMinor(inv.amountCredited));
      if (toMinor(open) <= 0 || inv.status === 'CANCELLED') throw conflict('NOTHING_DUE', 'This invoice has nothing left to pay');
      return asSystem(async () => {
        const waiting = await tx.payment.findMany({ where: { purpose: 'INVOICE', referenceId: id, status: { in: ['PENDING', 'FAILED'] } } });
        const same = waiting.find((p) => toMinor(p.amount) === toMinor(open));
        await tx.payment.updateMany({ where: { id: { in: waiting.filter((p) => p !== same).map((p) => p.id) } }, data: { status: 'CANCELLED' } });
        return (same ?? (await this.payments.create(tx, { customerId: inv.customerId ?? undefined, payerTenantId: inv.buyerTenantId ?? undefined, purpose: 'INVOICE', referenceId: id, method: 'ONLINE', amount: open, allocations: [{ tenantId: inv.tenantId, invoiceId: id, amount: open }] }))).id;
      });
    });
    return this.payments.session(paymentId);
  }

  @Get('refunds') @Route({ summary: 'Refunds in scope', can: ['payments.read', 'orders.place'], paged: true, returns: 'Refund' })
  refunds(@Filter() q: v.ListQuery) { const c = ctx(); return paginate(this.db.refund, q, { where: c.mode === 'tenant' ? { payment: { paymentAllocations: { some: { tenantId: c.tenantId } } } } : {}, search: ['refundNo'], filters: ['status'], include: { payment: { select: { paymentNo: true, method: true } }, customer: { select: { name: true } } } }); }
  @Post('refunds') @Route({ summary: 'Request a refund', can: ['refunds.manage', 'support.manage'], body: v.refundRequest, returns: 'Refund' })
  request(@Input() b: In<typeof v.refundRequest>) { return inTx(this.db, async (tx) => this.payments.requestRefund(tx, found(await tx.payment.findUnique({ where: { id: b.paymentId } }), 'Payment'), b)); }
  @Post('refunds/:id/decision') @Route({ summary: 'Approve, retry or reject a refund', can: ['refunds.manage'], body: v.refundDecision, returns: 'Refund' }) decide(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.refundDecision>) { return this.payments.decideRefund(id, b); }
}
