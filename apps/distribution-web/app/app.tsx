'use client';
import { Console, ConsoleApp } from '@aquaflow/ui';
import { business as b, finance, platformScreens as p, sales, supply } from '@aquaflow/ui/screens';
import type { BusinessType } from '@aquaflow/types';

const TYPES: BusinessType[] = ['DISTRIBUTOR', 'WHOLESALER', 'MANUFACTURER', 'WATER_COMPANY'];
const config: ConsoleApp = {
  product: 'Distribution', scope: 'tenant', photo: 'route', promise: 'Full trucks, clear challans and no missing jar between the plant and the shop.', register: true,
  acceptTenant: (t) => TYPES.includes(t.businessType), onboarding: () => <b.RegistrationWizard types={TYPES} />, banner: () => <b.RegistrationBanner />,
  quick: [{ href: '/distribution/orders', label: 'Bulk orders', icon: 'pi-share-alt' }, { href: '/distribution/dispatches', label: 'Dispatches', icon: 'pi-truck' }],
  screens: [
    supply.bulkOrders, supply.dispatches, supply.receipts, supply.partners, supply.routes, sales.riders, sales.vehicles, supply.inventory, supply.movements, supply.transfers, supply.jars, supply.jarRegister, supply.purchases, supply.suppliers, supply.batches, supply.materials, supply.units, supply.lines, supply.inspections, supply.certificates, supply.limits,
    sales.vendorOrders, sales.deliveries, sales.products,
    finance.invoices, finance.outstanding, finance.tax, finance.expenses, finance.creditNotes, finance.payments, finance.settlements, finance.riderStatements, finance.ledger, finance.payouts,
    b.profile, b.team, b.branches, b.warehouses, b.areas, b.licences, b.registration, { ...p.audit, path: '/business/audit', tabs: b.team.tabs }, p.support, p.disputes,
  ],
  nav: [
    { title: 'Trade', items: [{ path: '/distribution/orders', label: 'Bulk orders', icon: 'pi-share-alt', can: supply.bulkOrders.can }, { path: '/distribution/dispatches', label: 'Dispatches', icon: 'pi-truck', can: supply.dispatches.can }, { path: '/distribution/receipts', label: 'Goods received', icon: 'pi-download', can: supply.receipts.can }, { path: '/distribution/partners', label: 'Partners and credit', icon: 'pi-users', can: supply.partners.can }] },
    { title: 'Roads', items: [{ path: '/distribution/routes', label: 'Routes', icon: 'pi-map', can: supply.routes.can }, { path: '/riders', label: 'Drivers', icon: 'pi-id-card', can: ['fleet.manage'] }, { path: '/vehicles', label: 'Vehicles', icon: 'pi-car', can: ['fleet.manage'] }] },
    { title: 'Stock', items: [{ path: '/inventory', label: 'Stock', icon: 'pi-box', can: ['inventory.read'] }, { path: '/jars', label: 'Jars', icon: 'pi-replay', can: ['jars.read'] }, { path: '/production', label: 'Production', icon: 'pi-cog', can: ['production.read'] }, { path: '/quality', label: 'Quality', icon: 'pi-check-square', can: ['quality.read'] }, { path: '/purchases', label: 'Purchases', icon: 'pi-shopping-bag', can: ['procurement.manage'] }, { path: '/products', label: 'Products', icon: 'pi-tags', can: ['catalog.read'] }] },
    { title: 'Money', items: [{ path: '/finance/invoices', label: 'Invoices', icon: 'pi-file', can: ['finance.read'] }, { path: '/finance/outstanding', label: 'Outstanding', icon: 'pi-hourglass', can: ['finance.read'] }, { path: '/reports', label: 'Reports', icon: 'pi-chart-bar', can: ['reports.read'] }] },
    { title: 'Your business', items: [{ path: '/business', label: 'Business and team', icon: 'pi-building', can: ['tenants.read'] }, { path: '/support', label: 'Support', icon: 'pi-comments', can: ['support.create'] }] },
  ],
};
export const App = () => <Console app={config} />;
