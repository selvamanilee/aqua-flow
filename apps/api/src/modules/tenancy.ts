import { Controller, Get, Injectable, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ROLE_BY_CODE } from '@aquaflow/types';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { tenantId, userId } from '../core/auth.guard';
import { CacheService } from '../core/cache.service';
import { ctx } from '../core/context';
import { crudController } from '../core/crud';
import { Db, inTx, Tx } from '../core/db';
import { badRequest, conflict, forbidden, found } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { paginate } from '../core/list';
import { NotificationService } from './notifications';

const PUBLIC_USER = { id: true, fullName: true, email: true, phone: true, status: true, lastLoginAt: true, createdAt: true } as const;

const STAFF_ROLES = ['BRANCH_MANAGER', 'WAREHOUSE_MANAGER'];

@Injectable()
export class MemberService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly notify: NotificationService) {}

  /** Adds a person to a business, creating the login if this email or phone is new. Shared by staff, technicians and drivers. */
  async addMember(tx: Tx, tenant: string, input: { fullName: string; email?: string; phone?: string; roleCode: string; branchId?: string; title?: string }) {
    const role = found(await tx.role.findUnique({ where: { code: input.roleCode } }), 'Role');
    if (role.scope !== 'TENANT') throw badRequest('ROLE_NOT_ALLOWED', 'This role cannot be used inside a business');
    if (input.branchId) found(await tx.branch.findUnique({ where: { id: input.branchId } }), 'Branch');
    const or = [...(input.email ? [{ email: input.email }] : []), ...(input.phone ? [{ phone: input.phone }] : [])];
    const matches = await tx.user.findMany({ where: { OR: or } });
    if (matches.length > 1) throw conflict('CONTACT_CONFLICT', 'This email and phone belong to two different accounts');
    const user = matches[0] ?? (await tx.user.create({ data: { fullName: input.fullName, email: input.email, phone: input.phone, status: 'INVITED' } }));
    await tx.membership.upsert({ where: { tenantId_userId: { tenantId: tenant, userId: user.id } }, create: { tenantId: tenant, userId: user.id, branchId: input.branchId, title: input.title }, update: { status: 'ACTIVE', branchId: input.branchId, title: input.title } });
    if (!(await tx.userRole.findFirst({ where: { userId: user.id, roleId: role.id, tenantId: tenant } }))) await tx.userRole.create({ data: { userId: user.id, roleId: role.id, tenantId: tenant, grantedById: ctx().userId } });
    const business = found(await tx.tenant.findUnique({ where: { id: tenant } }), 'Business');
    await this.notify.notify(tx, [user.id], 'member.invited', { business: business.name, role: role.name }, { tenantId: tenant });
    await this.audit.record(tx, 'Membership.add', 'User', user.id, { after: { roleCode: input.roleCode }, tenantId: tenant });
    return user;
  }
  /** Nobody can hand out access they do not hold themselves. */
  assertCanGrant(codes: string[]): void {
    const mine = ctx().permissions;
    for (const code of codes) {
      const role = ROLE_BY_CODE[code];
      if (!role) throw badRequest('ROLE_UNKNOWN', `Role ${code} does not exist`);
      // Staff roles stay inside the business and hold less than its owner; one that covers a line of business it does not run grants nothing.
      const operational = role.group === 'Operational' || STAFF_ROLES.includes(code);
      if (!operational && role.permissions.some((p) => !mine.has(p))) throw forbidden(`You cannot assign the ${role.name} role`);
    }
  }
  invite(input: In<typeof v.memberInvite>) { this.assertCanGrant([input.roleCode]); return inTx(this.db, (tx) => this.addMember(tx, tenantId(), input)); }
  async update(memberId: string, input: In<typeof v.memberUpdate>) {
    if (input.roleCodes) this.assertCanGrant(input.roleCodes);
    return inTx(this.db, async (tx) => {
      const m = found(await tx.membership.findUnique({ where: { id: memberId } }), 'Member');
      if (m.userId === userId() && (input.status === 'SUSPENDED' || input.roleCodes)) throw forbidden('You cannot change your own access');
      if (input.roleCodes) {
        const roles = await tx.role.findMany({ where: { code: { in: input.roleCodes }, scope: 'TENANT' } });
        if (roles.length !== new Set(input.roleCodes).size) throw badRequest('ROLE_NOT_ALLOWED', 'One of these roles cannot be used inside a business');
        await tx.userRole.deleteMany({ where: { userId: m.userId, tenantId: m.tenantId } });
        await tx.userRole.createMany({ data: roles.map((r) => ({ userId: m.userId, roleId: r.id, tenantId: m.tenantId, grantedById: userId() })) });
      }
      const after = await tx.membership.update({ where: { id: memberId }, data: { status: input.status, title: input.title, branchId: input.branchId } });
      await this.audit.record(tx, 'Membership.update', 'User', m.userId, { before: m, after: { ...after, roleCodes: input.roleCodes } });
      return after;
    });
  }
}

@ApiTags('Users') @Controller('users')
export class UsersController {
  constructor(private readonly db: Db, private readonly members: MemberService, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'List people: members of the business, or all users for platform staff', can: ['users.read'], paged: true, returns: 'User' })
  list(@Filter() q: v.ListQuery) {
    if (ctx().mode === 'platform') return paginate(this.db.user, q, { search: ['fullName', 'email', 'phone'], filters: ['status'], sort: ['fullName', 'lastLoginAt'], select: { ...PUBLIC_USER, userRoles: { select: { role: { select: { code: true, name: true } }, tenant: { select: { id: true, name: true } } } } } });
    return paginate(this.db.membership, q, { search: ['user.fullName', 'user.email', 'user.phone'], filters: ['status'], include: { branch: { select: { id: true, name: true } }, user: { select: { ...PUBLIC_USER, userRoles: { where: { tenantId: tenantId() }, select: { role: { select: { code: true, name: true } } } } } } } });
  }
  @Patch('me') @Route({ summary: 'Update my name and preferences', body: v.profileUpdate, returns: 'User' })
  async me(@Input() b: In<typeof v.profileUpdate>) {
    const current = found(await this.db.user.findUnique({ where: { id: userId() } }));
    return this.db.user.update({ where: { id: userId() }, data: { fullName: b.fullName, ...(b.preferences && { preferences: { ...(current.preferences as object), ...b.preferences } }) }, select: { ...PUBLIC_USER, preferences: true } });
  }
  @Post('members') @Route({ summary: 'Invite a member to the business', can: ['users.manage'], body: v.memberInvite, returns: 'User' })
  async invite(@Input() b: In<typeof v.memberInvite>) { const u = await this.members.invite(b); return { id: u.id, fullName: u.fullName, email: u.email, phone: u.phone, status: u.status }; }
  @Patch('members/:id') @Route({ summary: 'Change a member: roles, branch or status', can: ['users.manage'], body: v.memberUpdate, returns: 'Membership' })
  updateMember(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.memberUpdate>) { return this.members.update(id, b); }
  @Patch(':id/status') @Route({ summary: 'Suspend or reactivate a user on the platform', can: ['tenants.platform'], body: v.userStatus, returns: 'User' })
  status(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.userStatus>) {
    if (id === userId()) throw forbidden('You cannot change your own access');
    return inTx(this.db, async (tx) => {
      const target = found(await tx.user.findUnique({ where: { id }, include: { userRoles: { include: { role: true } } } }), 'User');
      if (target.userRoles.some((r) => r.role.code === 'SUPER_ADMIN') && !ctx().roles.includes('SUPER_ADMIN')) throw forbidden('Only a Super Admin can change this user');
      const user = await tx.user.update({ where: { id }, data: { status: b.status }, select: PUBLIC_USER });
      if (b.status === 'SUSPENDED') await tx.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(tx, `User.${b.status.toLowerCase()}`, 'User', id);
      return user;
    });
  }
  @Put(':id/platform-roles') @Route({ summary: 'Set the platform roles of a user', can: ['roles.manage'], body: v.platformRoles })
  platformRoles(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.platformRoles>) {
    if (id === userId()) throw forbidden('You cannot change your own access');
    return inTx(this.db, async (tx) => {
      found(await tx.user.findUnique({ where: { id } }), 'User');
      const roles = await tx.role.findMany({ where: { code: { in: b.roleCodes }, scope: 'PLATFORM' } });
      if (roles.length !== new Set(b.roleCodes).size) throw badRequest('ROLE_NOT_ALLOWED', 'Choose platform roles only');
      await tx.userRole.deleteMany({ where: { userId: id, tenantId: null, role: { scope: 'PLATFORM' } } });
      await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id, grantedById: userId() })) });
      await this.audit.record(tx, 'User.platform_roles', 'User', id, { after: b });
      return { roleCodes: b.roleCodes };
    });
  }
}

@ApiTags('Roles') @Controller()
export class RolesController {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly cache: CacheService) {}
  @Get('roles') @Route({ summary: 'List roles with their permissions', can: ['roles.read'], returns: 'Role' })
  roles() { return this.db.role.findMany({ where: ctx().mode === 'platform' ? {} : { scope: 'TENANT' }, include: { rolePermissions: { select: { permission: { select: { code: true } } } } }, orderBy: [{ scope: 'asc' }, { name: 'asc' }] }).then((rows) => rows.map(({ rolePermissions, ...r }) => ({ ...r, permissions: rolePermissions.map((p) => p.permission.code) }))); }
  @Get('permissions') @Route({ summary: 'List the permission catalogue', can: ['roles.read'], returns: 'Permission' })
  permissions() { return this.db.permission.findMany({ orderBy: { code: 'asc' } }); }
  @Put('roles/:code/permissions') @Route({ summary: 'Replace the permissions of a role', can: ['roles.manage'], body: v.rolePermissions })
  set(@Param('code') code: string, @Input() b: In<typeof v.rolePermissions>) {
    if (code === 'SUPER_ADMIN') throw forbidden('The Super Admin role cannot be changed');
    return inTx(this.db, async (tx) => {
      const role = found(await tx.role.findUnique({ where: { code } }), 'Role');
      const rows = await tx.permission.findMany({ where: { code: { in: b.permissions } } });
      if (rows.length !== new Set(b.permissions).size) throw badRequest('PERMISSION_UNKNOWN', 'One of these permissions does not exist');
      const platformOnly = ['tenants.platform', 'vendors.review', 'compliance.review', 'compliance.configure', 'roles.manage', 'payouts.approve', 'payouts.execute', 'platform.operate', 'orders.manage', 'refunds.manage', 'commissions.manage', 'settlements.process', 'payouts.reconcile', 'catalog.moderate', 'support.manage', 'notifications.manage'];
      if (role.scope !== 'PLATFORM' && b.permissions.some((p) => platformOnly.includes(p))) throw badRequest('PERMISSION_NOT_ALLOWED', 'Platform permissions cannot be given to a business or customer role');
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      await tx.rolePermission.createMany({ data: rows.map((p) => ({ roleId: role.id, permissionId: p.id })) });
      await this.audit.record(tx, 'Role.permissions', 'Role', role.id, { after: b });
      await this.cache.invalidate(tx, 'roles');
      return { code, permissions: b.permissions };
    });
  }
}

@ApiTags('Tenants') @Controller('tenants')
export class TenantsController {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'List business accounts', can: ['tenants.platform'], paged: true, returns: 'Tenant' })
  list(@Filter() q: v.ListQuery) { return paginate(this.db.tenant, q, { search: ['name', 'slug'], filters: ['status', 'businessType'], sort: ['name'], include: { vendor: { select: { id: true, status: true, code: true } }, _count: { select: { memberships: true, branches: true, warehouses: true } } } }); }
  @Get('current') @Route({ summary: 'The business I am acting for', can: ['tenants.read'], returns: 'Tenant' })
  async current() { return found(await this.db.tenant.findUnique({ where: { id: tenantId() }, include: { organizations: true, branches: { include: { address: true } }, warehouses: { include: { address: true } }, vendor: { include: { vendorProfile: true } } } }), 'Business'); }
  @Patch(':id/status') @Route({ summary: 'Activate, suspend or close a business account', can: ['tenants.platform'], body: v.tenantStatus, returns: 'Tenant' })
  status(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.tenantStatus>) {
    return inTx(this.db, async (tx) => {
      const before = found(await tx.tenant.findUnique({ where: { id }, include: { vendor: true } }), 'Business');
      if (b.status === 'ACTIVE' && before.vendor?.status !== 'ACTIVE') throw conflict('VENDOR_NOT_ACTIVE', 'Approve and activate the registration first');
      const after = await tx.tenant.update({ where: { id }, data: { status: b.status } });
      await this.audit.record(tx, 'Tenant.status', 'Tenant', id, { before: { status: before.status }, after: b, tenantId: id });
      return after;
    });
  }
}

/** Creates or updates the embedded address and returns the foreign key. */
const withAddress = (model: 'branch' | 'warehouse') => async (tx: Tx, input: any, id?: string) => {
  const { address, ...rest } = input;
  if (rest.branchId) found(await tx.branch.findUnique({ where: { id: rest.branchId } }), 'Branch');
  if (rest.isDefault) await tx.warehouse.updateMany({ where: { tenantId: tenantId(), isDefault: true, ...(id && { id: { not: id } }) }, data: { isDefault: false } });
  if (!address) return rest;
  const current = id ? await (tx as any)[model].findUnique({ where: { id }, select: { addressId: true } }) : null;
  const saved = current?.addressId ? await tx.address.update({ where: { id: current.addressId }, data: address }) : await tx.address.create({ data: { ...address, tenantId: tenantId() } });
  return { ...rest, addressId: saved.id };
};
export const OrganizationsController = crudController({ path: 'organizations', tag: 'Tenants', model: 'Organization', label: 'organization', read: ['tenants.read'], write: ['tenants.manage'], schema: v.organization, list: { search: ['legalName', 'gstin'] }, removable: true });
export const BranchesController = crudController({ path: 'branches', tag: 'Tenants', model: 'Branch', label: 'branch', read: ['tenants.read'], write: ['tenants.manage'], schema: v.branch, list: { search: ['name', 'code'], filters: ['active'], sort: ['name', 'code'], include: { address: true } }, prepare: withAddress('branch') });
export const WarehousesController = crudController({ path: 'warehouses', tag: 'Tenants', model: 'Warehouse', label: 'warehouse', read: ['tenants.read', 'inventory.read'], write: ['tenants.manage'], schema: v.warehouse, list: { search: ['name', 'code'], filters: ['active'], sort: ['name', 'code'], include: { address: true, branch: { select: { name: true } } } }, prepare: withAddress('warehouse') });
