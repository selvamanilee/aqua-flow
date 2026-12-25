import { PERMISSIONS, ROLES } from '@aquaflow/types';
import type { BusinessType, CategoryKind, Db, ServiceType } from '../core/db';
import { hashPassword } from '../core/crypto';

const CATEGORIES: [slug: string, name: string, kind: CategoryKind, description: string][] = [
  ['packaged-water', 'Packaged water', 'WATER', 'Sealed bottles from 250 ml to 5 litres'], ['water-jars', 'Water jars', 'WATER', 'Returnable 20 litre jars'], ['bulk-water', 'Cases and bulk packs', 'WATER', 'Cases for offices, events and shops'],
  ['ro-purifiers', 'RO purifiers', 'PURIFIER', 'RO, UV and UF purifiers'], ['filters-membranes', 'Filters and membranes', 'SPARE_PART', 'Cartridges and membranes'], ['spare-parts', 'Spare parts', 'SPARE_PART', 'Pumps, taps, valves and adapters'], ['dispensers', 'Dispensers and accessories', 'ACCESSORY', 'Stands, pumps and dispensers'],
];
const SERVICES: [slug: string, name: string, type: ServiceType, description: string][] = [
  ['ro-installation', 'Installation', 'INSTALLATION', 'New purifier installed and tested'], ['ro-repair', 'Repair', 'REPAIR', 'Leaks, low flow, noise and electrical faults'], ['filter-replacement', 'Filter replacement', 'FILTER_REPLACEMENT', 'Cartridge and membrane changes'],
  ['ro-maintenance', 'Preventive service', 'MAINTENANCE', 'Cleaning, sanitising and checks'], ['water-testing', 'Water testing and inspection', 'INSPECTION', 'TDS, pH and pressure tested at home'], ['amc-visits', 'AMC visits', 'AMC_VISIT', 'Visits that belong to a maintenance contract'],
];

interface Rule { code: string; name: string; description: string; types: BusinessType[]; mandatory: boolean; validityMonths?: number; legalBasis: string }
const MAKERS: BusinessType[] = ['MANUFACTURER', 'WATER_COMPANY'];
const TRADERS: BusinessType[] = ['DISTRIBUTOR', 'WHOLESALER', 'RETAILER'];
/**
 * A starting point for the compliance team, not legal advice. Every rule is created as PENDING_LEGAL_REVIEW and can be
 * changed, confirmed or switched off per business type and state in the admin console. Existing rules are never overwritten.
 */
const RULES: Rule[] = [
  { code: 'GST', name: 'GST registration', description: 'Registration certificate (REG-06). Small businesses below the turnover threshold may be exempt.', types: [...MAKERS, ...TRADERS, 'RO_SERVICE_PROVIDER'], mandatory: true, legalBasis: 'Central Goods and Services Tax Act, 2017. Confirm the threshold and exemptions.' },
  { code: 'FSSAI', name: 'FSSAI licence', description: 'Food business licence for making, storing or selling packaged drinking water.', types: [...MAKERS, 'DISTRIBUTOR', 'WHOLESALER'], mandatory: true, validityMonths: 12, legalBasis: 'Food Safety and Standards Act, 2006. Confirm the licence class and validity.' },
  { code: 'FSSAI', name: 'FSSAI registration or licence', description: 'Basic registration may be enough for a small food business.', types: ['RETAILER', 'SMALL_SELLER'], mandatory: false, validityMonths: 12, legalBasis: 'Food Safety and Standards Act, 2006. Confirm the turnover limits.' },
  { code: 'BIS', name: 'BIS certification', description: 'IS 14543 for packaged drinking water, IS 13428 for natural mineral water.', types: MAKERS, mandatory: false, validityMonths: 12, legalBasis: 'Bureau of Indian Standards Act, 2016. The rules for packaged water have changed over time: confirm the current position.' },
  { code: 'LEGAL_METROLOGY', name: 'Legal Metrology registration', description: 'Registration as manufacturer or packer of pre-packaged goods.', types: MAKERS, mandatory: true, legalBasis: 'Legal Metrology (Packaged Commodities) Rules, 2011' },
  { code: 'WATER_TEST', name: 'Water test report', description: 'Recent report from an accredited laboratory.', types: MAKERS, mandatory: true, validityMonths: 6, legalBasis: 'Platform policy. Confirm the interval required by the food licence.' },
  { code: 'GROUNDWATER_NOC', name: 'Groundwater abstraction permission', description: 'Only for plants that draw groundwater.', types: MAKERS, mandatory: false, validityMonths: 36, legalBasis: 'Central or state groundwater authority. Applicability depends on the state and the source of water.' },
  { code: 'POLLUTION_CONSENT', name: 'Pollution board consent to operate', description: 'Consent from the state pollution control board.', types: MAKERS, mandatory: false, validityMonths: 60, legalBasis: 'Water Act, 1974 and Air Act, 1981. Confirm the category in each state.' },
  { code: 'TRADE_LICENCE', name: 'Trade licence', description: 'Licence from the municipal body.', types: [...MAKERS, ...TRADERS, 'RO_SERVICE_PROVIDER', 'SMALL_SELLER'], mandatory: false, validityMonths: 12, legalBasis: 'Municipal law of the city' },
];
const FLAGS: [key: string, description: string, enabled: boolean][] = [['cod', 'Cash on delivery', true], ['subscriptions', 'Water subscriptions', true], ['corporate_credit', 'Orders on corporate credit', true], ['live_tracking', 'Live delivery tracking', true]];

/** Data that every environment needs. Safe to run on each deployment: it adds what is missing and keeps edits made by admins. */
export async function seedReference(db: Db): Promise<void> {
  for (const [code, description] of Object.entries(PERMISSIONS)) await db.permission.upsert({ where: { code }, create: { code, description, module: code.split('.')[0] }, update: { description } });
  const permissions = new Map((await db.permission.findMany()).map((p) => [p.code, p.id]));
  for (const r of ROLES) {
    const known = await db.role.findUnique({ where: { code: r.code } });
    const role = known ?? (await db.role.create({ data: { code: r.code, name: r.name, scope: r.scope, description: `${r.group} role` } }));
    const linked = new Set((await db.rolePermission.findMany({ where: { roleId: role.id } })).map((x) => x.permissionId));
    // Customised roles keep their permissions; the super admin always holds everything.
    if (!known || r.code === 'SUPER_ADMIN') await db.rolePermission.createMany({ data: r.permissions.map((p) => permissions.get(p)!).filter((id) => !linked.has(id)).map((permissionId) => ({ roleId: role.id, permissionId })) });
  }
  for (const [i, [slug, name, kind, description]] of CATEGORIES.entries()) await db.category.upsert({ where: { slug }, create: { slug, name, kind, description, sortOrder: i }, update: {} });
  for (const [i, [slug, name, serviceType, description]] of SERVICES.entries()) await db.serviceCategory.upsert({ where: { slug }, create: { slug, name, serviceType, description, sortOrder: i }, update: {} });
  for (const { types, ...rule } of RULES) for (const businessType of types) await db.vendorComplianceRequirement.upsert({ where: { code_businessType_country_state: { code: rule.code, businessType, country: 'IN', state: '*' } }, create: { ...rule, businessType, reminderDays: [60, 30, 7] }, update: {} });
  for (const [key, description, enabled] of FLAGS) await db.featureFlag.upsert({ where: { key }, create: { key, description, enabled }, update: { description } });
}
/** The first administrator. Everyone else is added through the admin console. */
export async function seedAdmin(db: Db, email: string, password: string): Promise<void> {
  const role = await db.role.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
  const user = (await db.user.findUnique({ where: { email } })) ?? (await db.user.create({ data: { email, fullName: 'Platform administrator', passwordHash: await hashPassword(password), emailVerifiedAt: new Date() } }));
  if (!(await db.userRole.findFirst({ where: { userId: user.id, roleId: role.id, tenantId: null } }))) await db.userRole.create({ data: { userId: user.id, roleId: role.id } });
}
