/** Permission catalogue. Codes are `module.action`; the API seeds these into `permissions`. */
export const PERMISSIONS = {
  'users.read': 'View users and members',
  'users.manage': 'Invite, update and suspend users or members',
  'roles.read': 'View roles and permissions',
  'roles.manage': 'Change role permissions',
  'tenants.read': 'View business accounts',
  'tenants.manage': 'Manage business accounts, branches and warehouses',
  'tenants.platform': 'Administer every business account on the platform',
  'vendors.register': 'Submit and maintain the own business registration',
  'vendors.review': 'Review vendor registrations, KYC and bank accounts',
  'compliance.read': 'View compliance status',
  'compliance.submit': 'Submit compliance documents',
  'compliance.review': 'Approve or reject compliance documents',
  'compliance.configure': 'Configure compliance requirements',
  'catalog.read': 'View the own catalogue',
  'catalog.manage': 'Manage own products, variants, prices and promotions',
  'catalog.moderate': 'Manage categories and moderate products and reviews',
  'orders.place': 'Shop, check out and manage own orders',
  'orders.read': 'View orders in scope',
  'orders.fulfil': 'Accept, pack and dispatch vendor orders',
  'orders.manage': 'Administer orders across the platform',
  'payments.read': 'View payments',
  'refunds.manage': 'Approve and process refunds',
  'commissions.manage': 'Configure commission rules',
  'settlements.read': 'View settlements, ledgers and payouts',
  'settlements.process': 'Generate settlement statements',
  'payouts.approve': 'Approve, reject or hold payouts',
  'payouts.execute': 'Execute approved payouts',
  'payouts.reconcile': 'Reconcile payouts with the provider',
  'production.read': 'View production',
  'production.manage': 'Manage production units, lines and batches',
  'quality.read': 'View quality records',
  'quality.manage': 'Record inspections and release or reject batches',
  'inventory.read': 'View stock',
  'inventory.manage': 'Receive, issue, transfer and adjust stock',
  'jars.read': 'View returnable jars',
  'jars.manage': 'Issue, collect and refund returnable jars',
  'subscriptions.own': 'Manage own subscriptions',
  'subscriptions.read': 'View subscriptions in scope',
  'subscriptions.manage': 'Manage subscriptions in scope',
  'deliveries.read': 'View deliveries',
  'deliveries.manage': 'Assign and manage deliveries',
  'deliveries.execute': 'Execute assigned deliveries',
  'fleet.manage': 'Manage vehicles, drivers and delivery partners',
  'distribution.read': 'View distribution orders',
  'distribution.buy': 'Raise bulk orders and receive goods',
  'distribution.supply': 'Approve and dispatch bulk orders',
  'procurement.manage': 'Manage suppliers and purchase orders',
  'services.book': 'Book RO services and decide quotations',
  'services.read': 'View service jobs in scope',
  'services.manage': 'Manage service catalogue, bookings and assignments',
  'services.execute': 'Execute assigned service jobs',
  'technicians.manage': 'Register, verify and manage technicians',
  'amc.own': 'Buy and use own AMC contracts',
  'amc.manage': 'Manage AMC plans and contracts',
  'finance.read': 'View invoices, tax and outstanding balances',
  'finance.manage': 'Manage expenses, credit notes and offline receipts',
  'reports.read': 'View reports in scope',
  'support.create': 'Raise support tickets and disputes',
  'support.manage': 'Handle support tickets and disputes',
  'notifications.manage': 'Manage notification templates',
  'platform.operate': 'Operate jobs, cache, feature flags and integrations',
  'audit.read': 'View audit logs',
} as const;
export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export type RoleScope = 'PLATFORM' | 'TENANT' | 'CUSTOMER';
export type RoleGroup = 'Platform' | 'Business' | 'Operational' | 'Customer';
export interface RoleDefinition {
  code: string;
  name: string;
  group: RoleGroup;
  scope: RoleScope;
  permissions: Permission[];
}

const businessBase: Permission[] = [
  'users.read', 'users.manage', 'roles.read', 'tenants.read', 'tenants.manage', 'vendors.register', 'compliance.read', 'compliance.submit',
  'settlements.read', 'payments.read', 'finance.read', 'finance.manage', 'reports.read', 'support.create', 'audit.read',
];
const selling: Permission[] = [
  'catalog.read', 'catalog.manage', 'orders.read', 'orders.fulfil', 'inventory.read', 'inventory.manage', 'jars.read', 'jars.manage',
  'subscriptions.read', 'subscriptions.manage', 'deliveries.read', 'deliveries.manage', 'fleet.manage',
];
const supply: Permission[] = ['distribution.read', 'distribution.buy', 'distribution.supply', 'procurement.manage'];
const making: Permission[] = ['production.read', 'production.manage', 'quality.read', 'quality.manage'];
const servicing: Permission[] = ['services.read', 'services.manage', 'technicians.manage', 'amc.manage'];
const uniq = (...lists: Permission[][]): Permission[] => [...new Set(lists.flat())];

const def = (code: string, name: string, group: RoleGroup, scope: RoleScope, permissions: Permission[]): RoleDefinition => ({ code, name, group, scope, permissions });

export const ROLES: RoleDefinition[] = [
  def('SUPER_ADMIN', 'Super Admin', 'Platform', 'PLATFORM', ALL_PERMISSIONS),
  def('OPERATIONS_ADMIN', 'Operations Admin', 'Platform', 'PLATFORM', [
    'users.read', 'users.manage', 'roles.read', 'tenants.read', 'tenants.platform', 'vendors.review', 'compliance.read', 'catalog.read', 'catalog.moderate',
    'orders.read', 'orders.manage', 'payments.read', 'inventory.read', 'jars.read', 'subscriptions.read', 'subscriptions.manage', 'deliveries.read',
    'deliveries.manage', 'distribution.read', 'services.read', 'services.manage', 'production.read', 'quality.read', 'reports.read', 'support.create',
    'support.manage', 'notifications.manage', 'platform.operate', 'audit.read',
  ]),
  def('FINANCE_ADMIN', 'Finance Admin', 'Platform', 'PLATFORM', [
    'users.read', 'tenants.read', 'tenants.platform', 'orders.read', 'payments.read', 'refunds.manage', 'commissions.manage', 'settlements.read',
    'settlements.process', 'payouts.approve', 'payouts.execute', 'payouts.reconcile', 'finance.read', 'finance.manage', 'reports.read', 'audit.read',
  ]),
  def('COMPLIANCE_ADMIN', 'Compliance Admin', 'Platform', 'PLATFORM', [
    'users.read', 'tenants.read', 'tenants.platform', 'vendors.review', 'compliance.read', 'compliance.review', 'compliance.configure', 'quality.read',
    'production.read', 'reports.read', 'audit.read',
  ]),
  def('SUPPORT_ADMIN', 'Support Admin', 'Platform', 'PLATFORM', [
    'users.read', 'tenants.read', 'orders.read', 'payments.read', 'services.read', 'subscriptions.read', 'deliveries.read', 'support.create', 'support.manage',
  ]),
  def('SERVICE_MANAGER', 'Service Manager', 'Platform', 'PLATFORM', [
    'users.read', 'tenants.read', 'services.read', 'services.manage', 'technicians.manage', 'amc.manage', 'reports.read', 'support.create', 'support.manage',
  ]),
  def('DISTRIBUTION_MANAGER', 'Distribution Manager', 'Platform', 'PLATFORM', [
    'users.read', 'tenants.read', 'distribution.read', 'inventory.read', 'jars.read', 'deliveries.read', 'deliveries.manage', 'fleet.manage', 'orders.read', 'reports.read',
  ]),
  def('MANUFACTURER', 'Manufacturer', 'Business', 'TENANT', uniq(businessBase, selling, supply, making)),
  def('WATER_COMPANY', 'Water Company', 'Business', 'TENANT', uniq(businessBase, selling, supply, making)),
  def('DISTRIBUTOR', 'Distributor', 'Business', 'TENANT', uniq(businessBase, selling, supply)),
  def('WHOLESALER', 'Wholesaler', 'Business', 'TENANT', uniq(businessBase, selling, supply)),
  def('RETAILER', 'Retailer', 'Business', 'TENANT', uniq(businessBase, selling, ['distribution.read', 'distribution.buy', 'procurement.manage'])),
  def('SMALL_SELLER', 'Small Seller', 'Business', 'TENANT', uniq(businessBase, selling, ['distribution.read', 'distribution.buy'])),
  def('RO_SERVICE_PROVIDER', 'RO Service Provider', 'Business', 'TENANT', uniq(businessBase, selling, servicing, ['distribution.read', 'distribution.buy', 'procurement.manage'])),
  def('BRANCH_MANAGER', 'Branch Manager', 'Business', 'TENANT', [
    'users.read', 'tenants.read', 'compliance.read', 'catalog.read', 'orders.read', 'orders.fulfil', 'inventory.read', 'inventory.manage', 'jars.read', 'jars.manage',
    'subscriptions.read', 'deliveries.read', 'deliveries.manage', 'distribution.read', 'distribution.buy', 'services.read', 'services.manage', 'reports.read', 'support.create',
  ]),
  def('WAREHOUSE_MANAGER', 'Warehouse Manager', 'Business', 'TENANT', [
    'tenants.read', 'catalog.read', 'orders.read', 'orders.fulfil', 'inventory.read', 'inventory.manage', 'jars.read', 'jars.manage', 'distribution.read', 'distribution.buy',
    'distribution.supply', 'procurement.manage', 'deliveries.read', 'quality.read', 'production.read', 'support.create',
  ]),
  def('RO_TECHNICIAN', 'RO Technician', 'Operational', 'TENANT', ['services.execute', 'support.create']),
  def('DELIVERY_PARTNER', 'Delivery Partner', 'Operational', 'TENANT', ['deliveries.execute', 'support.create']),
  def('DRIVER', 'Driver', 'Operational', 'TENANT', ['deliveries.execute', 'support.create']),
  def('FLEET_MANAGER', 'Fleet Manager', 'Operational', 'TENANT', ['fleet.manage', 'deliveries.read', 'deliveries.manage', 'distribution.read', 'orders.read', 'support.create']),
  def('CUSTOMER', 'Individual Customer', 'Customer', 'CUSTOMER', ['orders.place', 'subscriptions.own', 'services.book', 'amc.own', 'support.create']),
  def('CORPORATE_CUSTOMER', 'Corporate Customer', 'Customer', 'CUSTOMER', ['orders.place', 'subscriptions.own', 'services.book', 'amc.own', 'support.create']),
];
export type RoleCode = (typeof ROLES)[number]['code'];
export const ROLE_BY_CODE: Record<string, RoleDefinition> = Object.fromEntries(ROLES.map((r) => [r.code, r]));

export function hasPermission(granted: Iterable<string> | undefined, ...required: Permission[]): boolean {
  if (!granted) return false;
  const set = granted instanceof Set ? granted : new Set(granted);
  return required.every((p) => set.has(p));
}
