import { Controller, Get, Injectable, Param, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { addDays, fromMinor, isoDate, parseDate, todayIn, toMinor } from '@aquaflow/shared';
import { Permission, REPORT_TYPES, ReportType } from '@aquaflow/types';
import * as v from '@aquaflow/validation';
import { asSystem, ctx } from '../core/context';
import { sendCsv } from '../core/csv';
import { Db, Prisma } from '../core/db';
import { forbidden, notFound } from '../core/errors';
import { Filter, In, Route } from '../core/http';

type Kind = 'text' | 'int' | 'money' | 'percent' | 'date' | 'decimal';
type Column = [key: string, label: string, kind: Kind];
interface Range { from: Date; to: Date; group: 'day' | 'month' | 'product' | 'vendor' }
interface Report { title: string; can: Permission; groups?: Range['group'][]; snapshot?: boolean; columns: Column[]; chart?: { x: string; y: string[] }; sql: (r: Range, only: (column: string) => Prisma.Sql) => Prisma.Sql }

const { sql, raw } = Prisma;
const TZ = raw(`'Asia/Kolkata'`);
const bucket = (column: string, group: string) => raw(`to_char(${column} AT TIME ZONE 'Asia/Kolkata', '${group === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD'}')`);

/** Raw SQL is outside the automatic tenant filter, so every query takes the tenant condition through only(). */
export const REPORTS: Record<ReportType, Report> = {
  sales: {
    title: 'Sales', can: 'orders.read', groups: ['day', 'month', 'product', 'vendor'], chart: { x: 'label', y: ['net_sales'] },
    columns: [['label', 'Period or name', 'text'], ['orders', 'Delivered orders', 'int'], ['units', 'Units', 'int'], ['gross_sales', 'Gross sales', 'money'], ['discount', 'Discount', 'money'], ['net_sales', 'Net sales', 'money']],
    sql: (r, only) => sql`SELECT ${r.group === 'product' ? raw(`oi.product_name || ' - ' || oi.variant_name`) : r.group === 'vendor' ? raw('v.display_name') : bucket('vo.delivered_at', r.group)} AS label, count(DISTINCT vo.id)::int AS orders, sum(oi.quantity)::int AS units, sum(oi.unit_price * oi.quantity) AS gross_sales, sum(oi.discount) AS discount, sum(oi.unit_price * oi.quantity - oi.discount) AS net_sales
      FROM vendor_orders vo JOIN order_items oi ON oi.vendor_order_id = vo.id JOIN vendors v ON v.id = vo.vendor_id WHERE vo.status = 'DELIVERED' AND vo.delivered_at >= ${r.from} AND vo.delivered_at < ${r.to} ${only('vo.tenant_id')} GROUP BY 1 ORDER BY ${raw(r.group === 'day' || r.group === 'month' ? '1' : '6 DESC')} LIMIT 2000`,
  },
  vendors: {
    title: 'Vendor performance', can: 'orders.read', chart: { x: 'vendor', y: ['sales'] },
    columns: [['vendor', 'Vendor', 'text'], ['business_type', 'Type', 'text'], ['orders', 'Orders', 'int'], ['delivered', 'Delivered', 'int'], ['lost', 'Cancelled, rejected or returned', 'int'], ['fulfilment', 'Fulfilment', 'percent'], ['sales', 'Delivered value', 'money'], ['commission', 'Commission', 'money'], ['rating', 'Rating', 'decimal']],
    sql: (r, only) => sql`SELECT v.display_name AS vendor, v.business_type::text AS business_type, count(vo.id)::int AS orders, count(vo.id) FILTER (WHERE vo.status = 'DELIVERED')::int AS delivered, count(vo.id) FILTER (WHERE vo.status IN ('CANCELLED','REJECTED','RETURNED'))::int AS lost,
      round(100.0 * count(vo.id) FILTER (WHERE vo.status = 'DELIVERED') / nullif(count(vo.id) FILTER (WHERE vo.status IN ('DELIVERED','CANCELLED','REJECTED','RETURNED')), 0), 1) AS fulfilment, coalesce(sum(vo.total) FILTER (WHERE vo.status = 'DELIVERED'), 0) AS sales, coalesce(sum(c.amount), 0) AS commission, round(v.rating_sum::numeric / nullif(v.rating_count, 0), 1) AS rating
      FROM vendors v LEFT JOIN vendor_orders vo ON vo.vendor_id = v.id AND vo.created_at >= ${r.from} AND vo.created_at < ${r.to} LEFT JOIN commissions c ON c.reference_type = 'VendorOrder' AND c.reference_id = vo.id WHERE true ${only('v.tenant_id')} GROUP BY v.id ORDER BY sales DESC LIMIT 2000`,
  },
  sellers: {
    title: 'Small sellers', can: 'settlements.read', chart: { x: 'seller', y: ['credits', 'debits'] },
    columns: [['seller', 'Seller', 'text'], ['credits', 'Earned', 'money'], ['debits', 'Deducted or paid', 'money'], ['paid_out', 'Paid out', 'money'], ['balance', 'Balance now', 'money'], ['schedule', 'Payout schedule', 'text'], ['held', 'On hold', 'text']],
    sql: (r, only) => sql`SELECT v.display_name AS seller, coalesce(sum(l.amount) FILTER (WHERE l.direction = 'CREDIT'), 0) AS credits, coalesce(sum(l.amount) FILTER (WHERE l.direction = 'DEBIT'), 0) AS debits, coalesce(sum(l.amount) FILTER (WHERE l.entry_type = 'PAYOUT'), 0) AS paid_out, a.ledger_balance AS balance, a.payout_schedule::text AS schedule, CASE WHEN a.on_hold THEN 'Yes' ELSE 'No' END AS held
      FROM seller_accounts a JOIN vendors v ON v.id = a.vendor_id LEFT JOIN seller_ledger l ON l.seller_account_id = a.id AND l.created_at >= ${r.from} AND l.created_at < ${r.to} WHERE true ${only('a.tenant_id')} GROUP BY a.id, v.display_name ORDER BY credits DESC LIMIT 2000`,
  },
  distribution: {
    title: 'Distribution', can: 'distribution.read', chart: { x: 'buyer', y: ['ordered_value'] },
    columns: [['supplier', 'Supplier', 'text'], ['buyer', 'Buyer', 'text'], ['orders', 'Orders', 'int'], ['ordered_units', 'Ordered', 'int'], ['received_units', 'Received', 'int'], ['damaged_units', 'Damaged', 'int'], ['short_units', 'Short', 'int'], ['ordered_value', 'Ordered value', 'money'], ['outstanding', 'Outstanding now', 'money'], ['credit_limit', 'Credit limit', 'money']],
    sql: (r, only) => sql`SELECT s.name AS supplier, b.name AS buyer, count(DISTINCT o.id)::int AS orders, coalesce(sum(i.quantity), 0)::int AS ordered_units, coalesce(sum(i.received_qty), 0)::int AS received_units, coalesce(sum(i.damaged_qty), 0)::int AS damaged_units,
      coalesce(sum((SELECT coalesce(sum(g.short_qty), 0) FROM goods_receipt_items g JOIN dispatch_items di ON di.id = g.dispatch_item_id WHERE di.order_item_id = i.id)), 0)::int AS short_units, coalesce(sum(i.line_total), 0) AS ordered_value, r.outstanding, r.credit_limit
      FROM distributor_relationships r JOIN tenants s ON s.id = r.supplier_tenant_id JOIN tenants b ON b.id = r.buyer_tenant_id LEFT JOIN distribution_orders o ON o.relationship_id = r.id AND o.status NOT IN ('REJECTED','CANCELLED') AND o.created_at >= ${r.from} AND o.created_at < ${r.to} LEFT JOIN distribution_order_items i ON i.order_id = o.id
      WHERE ${ctx().tenantId ? sql`(r.supplier_tenant_id = ${ctx().tenantId}::uuid OR r.buyer_tenant_id = ${ctx().tenantId}::uuid)` : sql`true ${only('r.supplier_tenant_id')}`} GROUP BY r.id, s.name, b.name ORDER BY ordered_value DESC LIMIT 2000`,
  },
  production: {
    title: 'Production', can: 'production.read', chart: { x: 'product', y: ['good_units', 'rejected_units'] },
    columns: [['product', 'Product', 'text'], ['line', 'Line', 'text'], ['batches', 'Batches', 'int'], ['planned_units', 'Planned', 'int'], ['good_units', 'Good', 'int'], ['rejected_units', 'Rejected', 'int'], ['yield', 'Yield', 'percent'], ['material_cost', 'Material cost', 'money']],
    sql: (r, only) => sql`SELECT p.name || ' - ' || pv.name AS product, pl.name AS line, count(*)::int AS batches, sum(b.planned_qty)::int AS planned_units, sum(b.good_qty)::int AS good_units, sum(b.rejected_qty)::int AS rejected_units, round(100.0 * sum(b.good_qty) / nullif(sum(b.good_qty + b.rejected_qty), 0), 1) AS yield,
      coalesce(sum((SELECT sum(round(i.quantity * i.unit_cost, 2)) FROM production_inputs i WHERE i.batch_id = b.id)), 0) AS material_cost FROM production_batches b JOIN production_lines pl ON pl.id = b.line_id JOIN product_variants pv ON pv.id = b.variant_id JOIN products p ON p.id = pv.product_id
      WHERE b.status <> 'CANCELLED' AND b.created_at >= ${r.from} AND b.created_at < ${r.to} ${only('b.tenant_id')} GROUP BY 1, 2 ORDER BY good_units DESC LIMIT 2000`,
  },
  quality: {
    title: 'Water quality', can: 'quality.read', chart: { x: 'parameter', y: ['failed'] },
    columns: [['parameter', 'Parameter', 'text'], ['unit', 'Unit', 'text'], ['tests', 'Tests', 'int'], ['failed', 'Out of limits', 'int'], ['pass_rate', 'Pass rate', 'percent'], ['lowest', 'Lowest', 'decimal'], ['average', 'Average', 'decimal'], ['highest', 'Highest', 'decimal']],
    sql: (r, only) => sql`SELECT q.name AS parameter, q.unit, count(*)::int AS tests, count(*) FILTER (WHERE NOT m.passed)::int AS failed, round(100.0 * count(*) FILTER (WHERE m.passed) / count(*), 1) AS pass_rate, min(m.value) AS lowest, round(avg(m.value), 3) AS average, max(m.value) AS highest
      FROM quality_measurements m JOIN quality_inspections i ON i.id = m.inspection_id JOIN quality_parameters q ON q.id = m.parameter_id WHERE i.inspected_at >= ${r.from} AND i.inspected_at < ${r.to} ${only('i.tenant_id')} GROUP BY q.name, q.unit ORDER BY failed DESC, 1 LIMIT 2000`,
  },
  inventory: {
    title: 'Inventory', can: 'inventory.read', snapshot: true, chart: { x: 'product', y: ['available'] },
    columns: [['product', 'Product', 'text'], ['sku', 'SKU', 'text'], ['warehouse', 'Warehouse', 'text'], ['on_hand', 'On hand', 'int'], ['reserved', 'Reserved', 'int'], ['available', 'Available', 'int'], ['damaged', 'Damaged', 'int'], ['reorder_level', 'Reorder level', 'int'], ['state', 'State', 'text']],
    sql: (_r, only) => sql`SELECT p.name || ' - ' || pv.name AS product, pv.sku, w.name AS warehouse, i.on_hand, i.reserved, i.on_hand - i.reserved AS available, i.damaged, i.reorder_level, CASE WHEN i.on_hand - i.reserved <= 0 THEN 'Out of stock' WHEN i.reorder_level > 0 AND i.on_hand - i.reserved <= i.reorder_level THEN 'Low' ELSE 'OK' END AS state
      FROM inventory i JOIN product_variants pv ON pv.id = i.variant_id JOIN products p ON p.id = pv.product_id JOIN warehouses w ON w.id = i.warehouse_id WHERE true ${only('i.tenant_id')} ORDER BY available, 1 LIMIT 5000`,
  },
  services: {
    title: 'RO services', can: 'services.read', chart: { x: 'service', y: ['revenue'] },
    columns: [['service', 'Service', 'text'], ['provider', 'Provider', 'text'], ['bookings', 'Bookings', 'int'], ['completed', 'Completed', 'int'], ['cancelled', 'Cancelled', 'int'], ['revenue', 'Billed', 'money'], ['collected', 'Collected', 'money'], ['rating', 'Rating', 'decimal']],
    sql: (r, only) => sql`SELECT s.name AS service, v.display_name AS provider, count(*)::int AS bookings, count(*) FILTER (WHERE b.status = 'COMPLETED')::int AS completed, count(*) FILTER (WHERE b.status = 'CANCELLED')::int AS cancelled, coalesce(sum(b.total_amount) FILTER (WHERE b.status = 'COMPLETED'), 0) AS revenue, coalesce(sum(b.amount_paid), 0) AS collected, round(avg(f.rating), 1) AS rating
      FROM service_bookings b JOIN service_products s ON s.id = b.service_product_id JOIN vendors v ON v.id = b.vendor_id LEFT JOIN service_tickets t ON t.booking_id = b.id LEFT JOIN service_feedback f ON f.ticket_id = t.id WHERE b.created_at >= ${r.from} AND b.created_at < ${r.to} ${only('b.tenant_id')} GROUP BY 1, 2 ORDER BY revenue DESC LIMIT 2000`,
  },
  amc: {
    title: 'AMC contracts', can: 'services.read', chart: { x: 'plan', y: ['revenue'] },
    columns: [['plan', 'Plan', 'text'], ['provider', 'Provider', 'text'], ['sold', 'Sold', 'int'], ['active', 'Active', 'int'], ['expired', 'Expired', 'int'], ['renewed', 'Renewed', 'int'], ['visits_used', 'Visits done', 'int'], ['revenue', 'Contract value', 'money']],
    sql: (r, only) => sql`SELECT p.name AS plan, v.display_name AS provider, count(c.id) FILTER (WHERE c.status NOT IN ('PENDING_PAYMENT'))::int AS sold, count(c.id) FILTER (WHERE c.status = 'ACTIVE')::int AS active, count(c.id) FILTER (WHERE c.status = 'EXPIRED')::int AS expired, count(c.id) FILTER (WHERE c.status = 'RENEWED')::int AS renewed, coalesce(sum(c.visits_used), 0)::int AS visits_used, coalesce(sum(c.total) FILTER (WHERE c.status IN ('ACTIVE','EXPIRED','RENEWED')), 0) AS revenue
      FROM amc_plans p JOIN vendors v ON v.id = p.vendor_id LEFT JOIN amc_contracts c ON c.plan_id = p.id AND c.created_at >= ${r.from} AND c.created_at < ${r.to} WHERE true ${only('p.tenant_id')} GROUP BY p.id, v.display_name ORDER BY revenue DESC LIMIT 2000`,
  },
  finance: {
    title: 'Finance', can: 'finance.read', groups: ['month', 'day'], chart: { x: 'label', y: ['invoiced', 'expenses'] },
    columns: [['label', 'Period', 'text'], ['invoices', 'Invoices', 'int'], ['invoiced', 'Invoiced', 'money'], ['tax', 'GST', 'money'], ['received', 'Received', 'money'], ['credited', 'Credited', 'money'], ['open_amount', 'Open', 'money'], ['expenses', 'Expenses', 'money']],
    sql: (r, only) => {
      const fmt = raw(`'${r.group === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM'}'`);
      return sql`SELECT label, sum(invoices)::int AS invoices, sum(invoiced) AS invoiced, sum(tax) AS tax, sum(received) AS received, sum(credited) AS credited, sum(open_amount) AS open_amount, sum(expenses) AS expenses FROM (
        SELECT to_char(i.issue_date, ${fmt}) AS label, 1 AS invoices, i.total AS invoiced, i.tax_total AS tax, i.amount_paid AS received, i.amount_credited AS credited, i.total - i.amount_paid - i.amount_credited AS open_amount, 0::numeric AS expenses FROM invoices i WHERE i.status <> 'CANCELLED' AND i.issue_date >= ${r.from} AND i.issue_date < ${r.to} ${only('i.tenant_id')}
        UNION ALL SELECT to_char(e.expense_date, ${fmt}), 0, 0, 0, 0, 0, 0, e.amount + e.tax_amount FROM expenses e WHERE e.expense_date >= ${r.from} AND e.expense_date < ${r.to} ${only('e.tenant_id')}) x GROUP BY label ORDER BY label LIMIT 2000`;
    },
  },
  payouts: {
    title: 'Payouts', can: 'settlements.read', chart: { x: 'beneficiary', y: ['paid'] },
    columns: [['beneficiary', 'Beneficiary', 'text'], ['beneficiary_type', 'Type', 'text'], ['payouts', 'Payouts', 'int'], ['paid', 'Paid', 'money'], ['waiting', 'Waiting or on hold', 'money'], ['failed', 'Failed', 'money'], ['last_paid', 'Last paid', 'date']],
    sql: (r, only) => sql`SELECT p.beneficiary_name AS beneficiary, p.beneficiary_type::text AS beneficiary_type, count(*)::int AS payouts, coalesce(sum(p.amount) FILTER (WHERE p.status = 'SUCCEEDED'), 0) AS paid, coalesce(sum(p.amount) FILTER (WHERE p.status IN ('PENDING_APPROVAL','ON_HOLD','APPROVED','PROCESSING')), 0) AS waiting, coalesce(sum(p.amount) FILTER (WHERE p.status = 'FAILED'), 0) AS failed, to_char(max(p.completed_at) FILTER (WHERE p.status = 'SUCCEEDED') AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS last_paid
      FROM payout_records p WHERE p.created_at >= ${r.from} AND p.created_at < ${r.to} ${only('p.tenant_id')} GROUP BY p.beneficiary_id, 1, 2 ORDER BY paid DESC LIMIT 2000`,
  },
};

interface Kpi { key: string; label: string; value: string | number; kind: Kind; hint?: string; href?: string; attention?: boolean }

@Injectable()
export class ReportService {
  constructor(private readonly db: Db) {}
  private tenantOnly(column: string): Prisma.Sql {
    const c = ctx();
    if (c.mode === 'platform' && !c.tenantId) return Prisma.empty;
    if (!c.tenantId) throw forbidden();
    return sql`AND ${raw(column)} = ${c.tenantId}::uuid`;
  }
  range(q: { from?: string; to?: string }) {
    const to = q.to ?? todayIn(); const from = q.from ?? addDays(to, -29);
    // Day boundaries in India, where every business on the platform operates.
    return { from: new Date(`${from}T00:00:00+05:30`), to: new Date(`${addDays(to, 1)}T00:00:00+05:30`), label: { from, to } };
  }
  async run(type: ReportType, q: In<typeof v.reportQuery>) {
    const report = REPORTS[type];
    if (!report) throw notFound('Report');
    if (!ctx().permissions.has(report.can)) throw forbidden('Your role does not include this report');
    const { from, to, label } = this.range(q);
    const group = report.groups ? (report.groups.includes(q.group) ? q.group : report.groups[0]) : 'day';
    const rows = await this.db.$queryRaw<Record<string, any>[]>(report.sql({ from, to, group }, (c) => this.tenantOnly(c)));
    const totals: Record<string, unknown> = {};
    for (const [key, , kind] of report.columns) {
      if (kind === 'money') totals[key] = fromMinor(rows.reduce((a, r) => a + toMinor(r[key] ?? 0), 0));
      if (kind === 'int') totals[key] = rows.reduce((a, r) => a + Number(r[key] ?? 0), 0);
    }
    return { type, title: report.title, period: report.snapshot ? null : label, group, groups: report.groups ?? [], columns: report.columns.map(([key, title, kind]) => ({ key, label: title, kind })), chart: report.chart ?? null, rows, totals };
  }

  /** The first screen of every role: what needs attention, and how things are going. */
  async dashboard() {
    const c = ctx(); const can = (p: Permission) => c.permissions.has(p);
    const today = todayIn(); const month = this.range({ from: addDays(today, -29), to: today }); const before = this.range({ from: addDays(today, -59), to: addDays(today, -30) });
    const kpis: Promise<Kpi[]>[] = []; const add = (fn: () => Promise<Kpi[]>) => kpis.push(fn());
    const sum = (rows: { _sum: { amount?: any } }) => rows._sum.amount?.toFixed(2) ?? '0.00';
    let trend: { title: string; kind: Kind; points: { label: string; value: string | number }[] } | null = null;
    const db = this.db;

    if (c.mode === 'customer') {
      add(async () => { const n = await db.order.count({ where: { status: { in: ['CONFIRMED', 'PROCESSING', 'PARTIALLY_DELIVERED'] } } }); return [{ key: 'openOrders', label: 'Orders on the way', value: n, kind: 'int', href: '/orders' }]; });
      add(async () => { const [n, next] = await Promise.all([db.subscription.count({ where: { status: 'ACTIVE' } }), db.subscription.findFirst({ where: { status: 'ACTIVE', nextDeliveryDate: { not: null } }, orderBy: { nextDeliveryDate: 'asc' } })]); return [{ key: 'subscriptions', label: 'Active subscriptions', value: n, kind: 'int', hint: next?.nextDeliveryDate ? `Next delivery ${isoDate(next.nextDeliveryDate)}` : undefined, href: '/subscriptions' }]; });
      add(async () => { const [n, q] = await Promise.all([db.serviceBooking.count({ where: { status: { notIn: ['COMPLETED', 'CANCELLED'] } } }), db.serviceBooking.count({ where: { serviceTicket: { status: 'QUOTED' } } })]); return [{ key: 'services', label: 'Upcoming services', value: n, kind: 'int', hint: q ? `${q} quotation to decide` : undefined, attention: q > 0, href: '/services/bookings' }]; });
      add(async () => { const [w, jars] = await Promise.all([db.wallet.findFirst(), db.jarAllocation.aggregate({ _sum: { outstanding: true } })]); return [{ key: 'wallet', label: 'Wallet balance', value: w?.balance.toFixed(2) ?? '0.00', kind: 'money', href: '/wallet' }, { key: 'jars', label: 'Jars with me', value: jars._sum.outstanding ?? 0, kind: 'int', href: '/jars' }]; });
      return { kpis: (await Promise.all(kpis)).flat(), trend };
    }
    if (can('vendors.review')) add(async () => { const n = await db.vendor.count({ where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } }); return [{ key: 'registrations', label: 'Registrations to review', value: n, kind: 'int', attention: n > 0, href: '/vendors/queue' }]; });
    if (can('compliance.review')) add(async () => { const [n, e] = await Promise.all([db.vendorComplianceDocument.count({ where: { status: 'SUBMITTED' } }), db.vendorComplianceDocument.count({ where: { status: 'APPROVED', expiresAt: { lte: parseDate(addDays(today, 30)) } } })]); return [{ key: 'complianceQueue', label: 'Compliance documents to check', value: n, kind: 'int', attention: n > 0, href: '/compliance/documents' }, { key: 'complianceExpiring', label: 'Certificates expiring in 30 days', value: e, kind: 'int', href: '/compliance/documents' }]; });
    if (can('compliance.submit')) add(async () => { const n = await db.vendorComplianceDocument.count({ where: { status: 'APPROVED', expiresAt: { lte: parseDate(addDays(today, 30)) } } }); return [{ key: 'myExpiring', label: 'My certificates expiring soon', value: n, kind: 'int', attention: n > 0, href: '/compliance' }]; });
    if (can('catalog.moderate')) add(async () => { const n = await db.product.count({ where: { status: 'PENDING_REVIEW' } }); return [{ key: 'moderation', label: 'Products to approve', value: n, kind: 'int', attention: n > 0, href: '/catalogue/moderation' }]; });
    if (can('orders.fulfil')) add(async () => { const [a, b] = await Promise.all([db.vendorOrder.count({ where: { status: 'PENDING', order: { status: { in: ['CONFIRMED', 'PROCESSING', 'PARTIALLY_DELIVERED'] } } } }), db.vendorOrder.count({ where: { status: { in: ['ACCEPTED', 'PACKED'] } } })]); return [{ key: 'newOrders', label: 'New orders to accept', value: a, kind: 'int', attention: a > 0, href: '/orders?status=PENDING' }, { key: 'toDispatch', label: 'Orders to pack or dispatch', value: b, kind: 'int', href: '/orders?status=ACCEPTED' }]; });
    if (can('orders.read')) add(async () => {
      const where = (r: { from: Date; to: Date }) => ({ status: 'DELIVERED' as const, deliveredAt: { gte: r.from, lt: r.to } });
      const [now, prev, days] = await Promise.all([db.vendorOrder.aggregate({ where: where(month), _sum: { total: true }, _count: true }), db.vendorOrder.aggregate({ where: where(before), _sum: { total: true } }), db.$queryRaw<{ label: string; value: any }[]>(sql`SELECT ${bucket('delivered_at', 'day')} AS label, sum(total) AS value FROM vendor_orders vo WHERE status = 'DELIVERED' AND delivered_at >= ${month.from} AND delivered_at < ${month.to} ${this.tenantOnly('vo.tenant_id')} GROUP BY 1`)]);
      const byDay = new Map(days.map((d) => [d.label, d.value.toFixed(2)]));
      trend = { title: 'Delivered sales, last 30 days', kind: 'money', points: Array.from({ length: 30 }, (_, i) => addDays(today, i - 29)).map((d) => ({ label: d, value: byDay.get(d) ?? '0.00' })) };
      const a = toMinor(now._sum.total ?? 0); const b = toMinor(prev._sum.total ?? 0);
      return [{ key: 'sales30', label: 'Delivered sales, 30 days', value: fromMinor(a), kind: 'money', hint: b ? `${a >= b ? '+' : ''}${(((a - b) * 100) / b).toFixed(0)}% against the 30 days before` : 'No sales in the 30 days before', href: '/reports?type=sales' }, { key: 'delivered30', label: 'Orders delivered, 30 days', value: now._count, kind: 'int', href: '/orders' }];
    });
    if (can('deliveries.manage')) add(async () => { const [n, f] = await Promise.all([db.deliveryAssignment.count({ where: { status: 'OUT_FOR_DELIVERY' } }), db.vendorOrder.count({ where: { status: 'DELIVERY_FAILED' } })]); return [{ key: 'onRoad', label: 'Deliveries on the road', value: n, kind: 'int', href: '/deliveries' }, { key: 'failedDeliveries', label: 'Failed deliveries to resolve', value: f, kind: 'int', attention: f > 0, href: '/deliveries?status=FAILED' }]; });
    if (can('deliveries.execute') && !can('deliveries.manage')) add(async () => { const p = await db.deliveryPartner.findFirst({ where: { userId: c.userId! } }); const n = p ? await db.deliveryAssignment.count({ where: { partnerId: p.id, status: { in: ['ASSIGNED', 'ACCEPTED', 'OUT_FOR_DELIVERY'] } } }) : 0; return [{ key: 'myDeliveries', label: 'My open deliveries', value: n, kind: 'int', href: '/deliveries' }, { key: 'myBalance', label: 'My balance', value: p?.ledgerBalance.toFixed(2) ?? '0.00', kind: 'money', href: '/earnings' }]; });
    if (can('services.execute') && !can('services.manage')) add(async () => { const t = await db.technician.findFirst({ where: { userId: c.userId! } }); const n = t ? await db.serviceAssignment.count({ where: { technicianId: t.id, status: { in: ['ASSIGNED', 'ACCEPTED'] } } }) : 0; return [{ key: 'myJobs', label: 'My open jobs', value: n, kind: 'int', href: '/jobs' }, { key: 'myBalance', label: 'My balance', value: t?.ledgerBalance.toFixed(2) ?? '0.00', kind: 'money', href: '/earnings' }]; });
    if (can('inventory.manage')) add(async () => { const [r] = await db.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int AS n FROM inventory i WHERE i.reorder_level > 0 AND i.on_hand - i.reserved <= i.reorder_level ${this.tenantOnly('i.tenant_id')}`); return [{ key: 'lowStock', label: 'Products low on stock', value: r.n, kind: 'int', attention: r.n > 0, href: '/inventory' }]; });
    if (can('quality.manage')) add(async () => { const [n, q] = await Promise.all([db.productionBatch.count({ where: { status: 'QC_PENDING' } }), db.productionBatch.count({ where: { status: 'QUARANTINED' } })]); return [{ key: 'qcPending', label: 'Batches waiting for quality', value: n, kind: 'int', attention: n > 0, href: '/quality' }, { key: 'quarantine', label: 'Batches in quarantine', value: q, kind: 'int', attention: q > 0, href: '/quality' }]; });
    if (can('production.manage')) add(async () => [{ key: 'inProduction', label: 'Batches in production', value: await db.productionBatch.count({ where: { status: 'IN_PROGRESS' } }), kind: 'int', href: '/production' }]);
    if (can('services.manage')) add(async () => { const [n, t] = await Promise.all([db.serviceTicket.count({ where: { status: 'OPEN' } }), db.serviceBooking.count({ where: { scheduledDate: parseDate(today), status: { notIn: ['CANCELLED'] } } })]); return [{ key: 'unassigned', label: 'Service jobs without technician', value: n, kind: 'int', attention: n > 0, href: '/bookings' }, { key: 'visitsToday', label: 'Service visits today', value: t, kind: 'int', href: '/schedule' }]; });
    if (can('technicians.manage')) add(async () => { const n = await db.technician.count({ where: { status: 'PENDING_VERIFICATION' } }); return [{ key: 'technicians', label: 'Technicians to verify', value: n, kind: 'int', attention: n > 0, href: '/technicians' }]; });
    if (can('amc.manage')) add(async () => { const [n, e] = await Promise.all([db.amcContract.count({ where: { status: 'ACTIVE' } }), db.amcContract.count({ where: { status: 'ACTIVE', endDate: { lte: parseDate(addDays(today, 30)) } } })]); return [{ key: 'amc', label: 'Active AMC contracts', value: n, kind: 'int', hint: e ? `${e} end within 30 days` : undefined, href: '/amc' }]; });
    if (can('distribution.supply') || can('distribution.buy')) add(async () => {
      const own = c.tenantId ? { supplierTenantId: c.tenantId } : {}; const buy = c.tenantId ? { buyerTenantId: c.tenantId } : {};
      const [a, r, owe] = await Promise.all([db.distributionOrder.count({ where: { ...own, status: 'SUBMITTED' } }), db.dispatch.count({ where: { ...buy, status: { in: ['IN_TRANSIT', 'DELIVERED'] } } }), db.distributorRelationship.aggregate({ where: own, _sum: { outstanding: true } })]);
      return [...(can('distribution.supply') ? [{ key: 'bulkOrders', label: 'Bulk orders to approve', value: a, kind: 'int' as const, attention: a > 0, href: '/distribution/orders' }, { key: 'receivable', label: 'Owed by distributors', value: owe._sum.outstanding?.toFixed(2) ?? '0.00', kind: 'money' as const, href: '/distribution/partners' }] : []), ...(can('distribution.buy') ? [{ key: 'incoming', label: 'Dispatches to receive', value: r, kind: 'int' as const, attention: r > 0, href: '/distribution/dispatches' }] : [])];
    });
    if (can('subscriptions.read')) add(async () => [{ key: 'subs', label: 'Active subscriptions', value: await db.subscription.count({ where: { status: 'ACTIVE' } }), kind: 'int', href: '/subscriptions' }]);
    if (can('payouts.approve')) add(async () => { const [w, f] = await Promise.all([db.payoutRecord.aggregate({ where: { status: 'PENDING_APPROVAL' }, _sum: { amount: true }, _count: true }), db.payoutRecord.count({ where: { status: 'FAILED' } })]); return [{ key: 'payoutsWaiting', label: 'Payouts waiting for approval', value: sum(w), kind: 'money', hint: `${w._count} payouts`, attention: w._count > 0, href: '/payouts' }, { key: 'payoutsFailed', label: 'Failed payouts', value: f, kind: 'int', attention: f > 0, href: '/payouts?status=FAILED' }]; });
    if (can('refunds.manage')) add(async () => { const n = await db.refund.count({ where: { status: { in: ['REQUESTED', 'FAILED'] } } }); return [{ key: 'refunds', label: 'Refunds to decide', value: n, kind: 'int', attention: n > 0, href: '/refunds' }]; });
    if (can('settlements.read') && c.mode === 'tenant' && !can('payouts.approve')) add(async () => { const vendor = await db.vendor.findFirst({ include: { sellerAccount: true } }); return vendor ? [{ key: 'balance', label: 'My balance with AquaFlow', value: (vendor.sellerAccount?.ledgerBalance ?? vendor.ledgerBalance).toFixed(2), kind: 'money', href: '/settlements' }] : []; });
    if (can('support.manage')) add(async () => { const [n, d] = await Promise.all([db.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }), db.dispute.count({ where: { status: { in: ['OPEN', 'UNDER_REVIEW'] } } })]); return [{ key: 'support', label: 'Open support tickets', value: n, kind: 'int', attention: n > 0, href: '/support' }, { key: 'disputes', label: 'Open disputes', value: d, kind: 'int', attention: d > 0, href: '/disputes' }]; });
    if (can('platform.operate')) add(async () => { const n = await asSystem(async () => db.backgroundJob.count({ where: { status: 'DEAD' } })); return [{ key: 'deadJobs', label: 'Failed background jobs', value: n, kind: 'int', attention: n > 0, href: '/platform/jobs' }]; });
    const all = (await Promise.all(kpis)).flat();
    return { kpis: all.sort((a, b) => Number(!!b.attention) - Number(!!a.attention)), trend };
  }
}
@ApiTags('Reports') @Controller()
export class ReportsController {
  constructor(private readonly reports: ReportService) {}
  @Get('dashboard') @Route({ summary: 'Key figures and open work for my role' }) dashboard() { return this.reports.dashboard(); }
  @Get('reports') @Route({ summary: 'Reports my role may read', can: ['reports.read'] }) list() { return REPORT_TYPES.filter((t) => ctx().permissions.has(REPORTS[t].can)).map((t) => ({ type: t, title: REPORTS[t].title, groups: REPORTS[t].groups ?? [] })); }
  @Get('reports/:type') @Route({ summary: 'Run a report as JSON or CSV', can: ['reports.read'], query: v.reportQuery })
  async run(@Param('type') type: ReportType, @Filter() q: In<typeof v.reportQuery>, @Res({ passthrough: true }) res: Response) {
    const r = await this.reports.run(type, q);
    if (q.format === 'json') return r;
    return sendCsv(res, `${type}-${r.period ? `${r.period.from}-to-${r.period.to}` : todayIn()}`, r.rows.map((row) => Object.fromEntries(r.columns.map((c) => [c.label, row[c.key]]))), r.columns.map((c) => c.label));
  }
}
