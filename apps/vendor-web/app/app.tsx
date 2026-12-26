'use client';
import { Console, ConsoleApp } from '@aquaflow/ui';
import { business as b, finance, platformScreens as p, sales, service, supply } from '@aquaflow/ui/screens';

const config: ConsoleApp = {
  product: 'Business', scope: 'tenant', photo: 'plant', promise: 'From the filling line to the doorstep: orders, stock, jars and earnings of your water business.', register: true,
  onboarding: () => <b.RegistrationWizard />, banner: () => <b.RegistrationBanner />,
  quick: [{ href: '/orders', label: 'Open orders', icon: 'pi-shopping-cart' }, { href: '/products', label: 'Products', icon: 'pi-tags' }],
  screens: [
    sales.vendorOrders, sales.deliveries, sales.riders, sales.vehicles, sales.subscriptions, sales.holidays, sales.products, sales.promotions, sales.coupons, sales.reviews,
    supply.inventory, supply.movements, supply.transfers, supply.jars, supply.jarRegister, supply.batches, supply.materials, supply.units, supply.lines, supply.inspections, supply.certificates, supply.limits,
    supply.bulkOrders, supply.dispatches, supply.receipts, supply.partners, supply.routes, supply.purchases, supply.suppliers,
    service.bookings, service.quotations, service.workOrders, service.schedule, service.technicians, service.services, service.plans, service.contracts, service.warranties,
    finance.invoices, finance.outstanding, finance.tax, finance.expenses, finance.creditNotes, finance.payments, finance.refunds, finance.settlements, finance.technicianStatements, finance.riderStatements, finance.ledger, finance.sellerAccounts, finance.payouts,
    b.profile, b.team, b.branches, b.warehouses, b.areas, b.licences, b.registration, { ...p.audit, path: '/business/audit', tabs: b.team.tabs }, p.support, p.disputes,
  ],
  nav: [
    { title: 'Selling', items: [{ path: '/orders', label: 'Orders', icon: 'pi-shopping-cart', can: ['orders.read'] }, { path: '/deliveries', label: 'Deliveries', icon: 'pi-truck', can: ['deliveries.read'] }, { path: '/subscriptions', label: 'Subscriptions', icon: 'pi-sync', can: ['subscriptions.read'] }, { path: '/products', label: 'Products', icon: 'pi-tags', can: ['catalog.read'] }, { path: '/promotions', label: 'Promotions', icon: 'pi-percentage', can: sales.promotions.can }, { path: '/reviews', label: 'Reviews', icon: 'pi-star', can: sales.reviews.can }] },
    { title: 'Service', items: [{ path: '/bookings', label: 'Bookings', icon: 'pi-wrench', can: ['services.read'] }, { path: '/schedule', label: 'Schedule', icon: 'pi-calendar-clock', can: ['services.read'] }, { path: '/technicians', label: 'Technicians', icon: 'pi-user-edit', can: ['technicians.manage'] }, { path: '/services', label: 'Services and plans', icon: 'pi-list', can: ['services.manage'] }, { path: '/amc', label: 'Contracts', icon: 'pi-calendar', can: ['amc.manage'] }] },
    { title: 'Stock', items: [{ path: '/inventory', label: 'Stock', icon: 'pi-box', can: ['inventory.read'] }, { path: '/jars', label: 'Jars', icon: 'pi-replay', can: ['jars.read'] }, { path: '/production', label: 'Production', icon: 'pi-cog', can: ['production.read'] }, { path: '/quality', label: 'Quality', icon: 'pi-check-square', can: ['quality.read'] }, { path: '/distribution/orders', label: 'Bulk trade', icon: 'pi-share-alt', can: supply.bulkOrders.can }, { path: '/purchases', label: 'Purchases', icon: 'pi-shopping-bag', can: ['procurement.manage'] }] },
    { title: 'Fleet', items: [{ path: '/riders', label: 'Riders and drivers', icon: 'pi-id-card', can: ['fleet.manage'] }, { path: '/vehicles', label: 'Vehicles', icon: 'pi-car', can: ['fleet.manage'] }] },
    { title: 'Money', items: [{ path: '/finance/invoices', label: 'Invoices', icon: 'pi-file', can: ['finance.read'] }, { path: '/settlements', label: 'Earnings', icon: 'pi-book', can: ['settlements.read'] }, { path: '/payouts', label: 'Payouts', icon: 'pi-send', can: ['settlements.read'] }, { path: '/reports', label: 'Reports', icon: 'pi-chart-bar', can: ['reports.read'] }] },
    { title: 'Your business', items: [{ path: '/business', label: 'Business and team', icon: 'pi-building', can: ['tenants.read'] }, { path: '/disputes', label: 'Disputes', icon: 'pi-flag', can: ['orders.read'] }, { path: '/support', label: 'Support', icon: 'pi-comments', can: ['support.create'] }] },
  ],
};
export const App = () => <Console app={config} />;
