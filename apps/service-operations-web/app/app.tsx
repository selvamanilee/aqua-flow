'use client';
import { Console, ConsoleApp } from '@aquaflow/ui';
import { business as b, finance, platformScreens as p, sales, service, supply } from '@aquaflow/ui/screens';

const config: ConsoleApp = {
  product: 'Service desk', scope: 'tenant', photo: 'care', promise: 'The right technician, at the right door, with the right filter in the bag.', register: true,
  acceptTenant: (t) => t.businessType === 'RO_SERVICE_PROVIDER', onboarding: () => <b.RegistrationWizard types={['RO_SERVICE_PROVIDER']} />, banner: () => <b.RegistrationBanner />,
  quick: [{ href: '/bookings', label: 'Open bookings', icon: 'pi-wrench' }, { href: '/schedule', label: 'Schedule', icon: 'pi-calendar-clock' }],
  screens: [
    service.bookings, service.quotations, service.workOrders, service.schedule, service.technicians, service.services, service.plans, service.contracts, service.warranties, sales.reviews,
    sales.products, sales.vendorOrders, supply.inventory, supply.movements, supply.transfers, supply.purchases, supply.suppliers,
    finance.invoices, finance.outstanding, finance.tax, finance.expenses, finance.creditNotes, finance.payments, finance.settlements, finance.technicianStatements, finance.ledger, finance.payouts,
    b.profile, b.team, b.branches, b.warehouses, b.areas, b.licences, b.registration, { ...p.audit, path: '/business/audit', tabs: b.team.tabs }, p.support, p.disputes,
  ],
  nav: [
    { title: 'Work', items: [{ path: '/bookings', label: 'Bookings', icon: 'pi-wrench', can: ['services.read'] }, { path: '/schedule', label: 'Schedule', icon: 'pi-calendar-clock', can: ['services.read'] }, { path: '/amc', label: 'Contracts', icon: 'pi-calendar', can: ['amc.manage'] }, { path: '/warranties', label: 'Warranties', icon: 'pi-shield', can: ['services.read'] }] },
    { title: 'Set up', items: [{ path: '/technicians', label: 'Technicians', icon: 'pi-user-edit', can: ['technicians.manage'] }, { path: '/services', label: 'Services and plans', icon: 'pi-list', can: ['services.manage'] }] },
    { title: 'Parts', items: [{ path: '/inventory', label: 'Parts in stock', icon: 'pi-box', can: ['inventory.read'] }, { path: '/products', label: 'Products', icon: 'pi-tags', can: ['catalog.read'] }, { path: '/purchases', label: 'Purchases', icon: 'pi-shopping-bag', can: ['procurement.manage'] }] },
    { title: 'Money', items: [{ path: '/finance/invoices', label: 'Invoices', icon: 'pi-file', can: ['finance.read'] }, { path: '/settlements', label: 'Earnings', icon: 'pi-book', can: ['settlements.read'] }, { path: '/payouts', label: 'Payouts', icon: 'pi-send', can: ['settlements.read'] }, { path: '/reports', label: 'Reports', icon: 'pi-chart-bar', can: ['reports.read'] }] },
    { title: 'Your business', items: [{ path: '/business', label: 'Business and team', icon: 'pi-building', can: ['tenants.read'] }, { path: '/support', label: 'Support', icon: 'pi-comments', can: ['support.create'] }] },
  ],
};
export const App = () => <Console app={config} />;
