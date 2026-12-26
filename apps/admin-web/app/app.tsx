'use client';
import { Console, ConsoleApp } from '@aquaflow/ui';
import { finance, platformScreens as p, sales, service, supply } from '@aquaflow/ui/screens';

const config: ConsoleApp = {
  product: 'Admin', scope: 'platform', photo: 'street', promise: 'Every business, order and rupee on the marketplace, in one place.',
  screens: [
    p.vendorQueue, p.vendors, p.tenants, p.complianceHome, p.complianceDocuments, p.requirements, p.users, p.roles,
    sales.vendorOrders, sales.deliveries, sales.subscriptions, sales.moderation, sales.categories, sales.serviceCategories, sales.products, sales.coupons, sales.promotions, sales.reviews, sales.customers, sales.corporateAccounts, sales.corporateContracts,
    service.bookings, service.quotations, service.workOrders, service.schedule, service.technicians, service.services, service.plans, service.contracts, service.warranties,
    supply.inventory, supply.movements, supply.transfers, supply.jars, supply.jarRegister, supply.bulkOrders, supply.dispatches, supply.receipts, supply.partners, supply.routes, supply.batches, supply.materials, supply.units, supply.lines, supply.inspections, supply.certificates, supply.limits,
    finance.invoices, finance.outstanding, finance.tax, finance.expenses, finance.creditNotes, finance.payments, finance.refunds, finance.commissions, finance.commissionRules,
    finance.settlements, finance.sellerSettlements, finance.technicianStatements, finance.riderStatements, finance.ledger, finance.sellerAccounts, finance.payouts, finance.reconciliation,
    p.support, p.disputes, p.operations, p.jobs, p.schedules, p.flags, p.integrations, p.templates, p.platformAudit,
  ],
  nav: [
    { title: 'Businesses', items: [{ path: '/vendors/queue', label: 'Registrations', icon: 'pi-inbox', can: ['vendors.review'] }, { path: '/vendors', label: 'Businesses', icon: 'pi-building', can: p.vendors.can }, { path: '/compliance', label: 'Compliance', icon: 'pi-verified', can: ['compliance.read'] }, { path: '/users', label: 'People and roles', icon: 'pi-users', can: ['users.read'] }] },
    { title: 'Marketplace', items: [{ path: '/orders', label: 'Orders', icon: 'pi-shopping-cart', can: ['orders.read'] }, { path: '/deliveries', label: 'Deliveries', icon: 'pi-truck', can: ['deliveries.read'] }, { path: '/subscriptions', label: 'Subscriptions', icon: 'pi-sync', can: ['subscriptions.read'] }, { path: '/catalogue/moderation', label: 'Catalogue', icon: 'pi-tags', can: ['catalog.moderate'] }, { path: '/customers', label: 'Customers', icon: 'pi-id-card', can: ['orders.manage', 'support.manage'] }, { path: '/coupons', label: 'Coupons', icon: 'pi-ticket', can: sales.coupons.can }] },
    { title: 'Service and supply', items: [{ path: '/bookings', label: 'Service bookings', icon: 'pi-wrench', can: ['services.read'] }, { path: '/technicians', label: 'Technicians', icon: 'pi-user-edit', can: service.technicians.can }, { path: '/amc', label: 'Contracts', icon: 'pi-calendar', can: service.contracts.can }, { path: '/distribution/orders', label: 'Distribution', icon: 'pi-share-alt', can: supply.bulkOrders.can }, { path: '/inventory', label: 'Stock', icon: 'pi-box', can: ['inventory.read'] }, { path: '/jars', label: 'Jars', icon: 'pi-replay', can: ['jars.read'] }, { path: '/production', label: 'Production', icon: 'pi-cog', can: ['production.read'] }, { path: '/quality', label: 'Quality', icon: 'pi-check-square', can: ['quality.read'] }] },
    { title: 'Money', items: [{ path: '/finance/invoices', label: 'Invoices', icon: 'pi-file', can: ['finance.read'] }, { path: '/refunds', label: 'Refunds', icon: 'pi-undo', can: ['payments.read'] }, { path: '/commissions', label: 'Commissions', icon: 'pi-percentage', can: ['commissions.manage'] }, { path: '/settlements', label: 'Settlements', icon: 'pi-book', can: ['settlements.read'] }, { path: '/payouts', label: 'Payouts', icon: 'pi-send', can: finance.payouts.can }, { path: '/reports', label: 'Reports', icon: 'pi-chart-bar', can: ['reports.read'] }] },
    { title: 'Help and system', items: [{ path: '/support', label: 'Support', icon: 'pi-comments', can: p.support.can }, { path: '/disputes', label: 'Disputes', icon: 'pi-flag', can: p.disputes.can }, { path: '/platform', label: 'System', icon: 'pi-server', can: ['platform.operate'] }, { path: '/audit', label: 'Audit log', icon: 'pi-history', can: ['audit.read'] }] },
  ],
};
export const App = () => <Console app={config} />;
