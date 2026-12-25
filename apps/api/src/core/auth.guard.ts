import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import type { Permission } from '@aquaflow/types';
import { CacheService } from './cache.service';
import { ctx, Ctx } from './context';
import { Db } from './db';
import { badRequest, DomainError, forbidden, unauthenticated } from './errors';
import { META } from './http';

/** A business that is not active yet can finish onboarding and prepare its catalogue, nothing else. */
export const ONBOARDING: ReadonlySet<Permission> = new Set<Permission>(['vendors.register', 'compliance.read', 'compliance.submit', 'tenants.read', 'tenants.manage', 'users.read', 'users.manage', 'roles.read', 'catalog.read', 'catalog.manage', 'support.create', 'inventory.read', 'settlements.read', 'finance.read', 'reports.read', 'audit.read']);

@Injectable()
export class PermissionCatalog {
  constructor(private readonly db: Db, private readonly cache: CacheService) {}
  /** Role definitions are reference data and safe to share; who holds a role is always read fresh. */
  async forRoles(roleIds: string[]): Promise<Set<string>> {
    const map = await this.cache.common('roles', 'permissions', async () => {
      const rows = await this.db.rolePermission.findMany({ select: { roleId: true, permission: { select: { code: true } } } });
      const out: Record<string, string[]> = {};
      for (const r of rows) (out[r.roleId] ??= []).push(r.permission.code);
      return out;
    });
    return new Set(roleIds.flatMap((id) => map[id] ?? []));
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly jwt: JwtService, private readonly db: Db, private readonly catalog: PermissionCatalog) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const handler = context.getHandler();
    const isPublic = this.reflector.get<boolean>(META.public, handler) ?? false;
    const required = this.reflector.get<Permission[]>(META.can, handler);
    if (required === undefined && !isPublic) throw new DomainError(500, 'ROUTE_NOT_DECLARED', 'This route has no access rule'); // deny by default
    const req = context.switchToHttp().getRequest<Request>();
    const token = /^Bearer (.+)$/.exec(req.header('authorization') ?? '')?.[1];
    if (!token) { if (isPublic) return true; throw unauthenticated(); }
    const c = ctx();
    try { await this.authenticate(c, token, req); } catch (error) { if (isPublic) { Object.assign(c, { mode: 'anonymous', userId: undefined, tenantId: undefined, customerId: undefined, permissions: new Set(), roles: [] }); return true; } throw error; }
    if (required?.length && !required.some((p) => c.permissions.has(p))) throw forbidden();
    return true;
  }

  private async authenticate(c: Ctx, token: string, req: Request): Promise<void> {
    let claims: { sub: string; sid: string };
    try { claims = await this.jwt.verifyAsync(token); } catch { throw unauthenticated('Your session has expired. Sign in again.'); }
    const session = await this.db.userSession.findFirst({
      where: { familyId: claims.sid, userId: claims.sub, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { user: { select: { id: true, status: true, deletedAt: true, customer: { select: { id: true } }, userRoles: { select: { tenantId: true, roleId: true, role: { select: { code: true, scope: true } } } } } } },
    });
    const user = session?.user;
    if (!user || user.status !== 'ACTIVE' || user.deletedAt) throw unauthenticated('Your session has ended. Sign in again.');
    c.userId = user.id; c.sessionId = claims.sid;
    const scope = req.header('x-aqua-scope') ?? (req.header('x-tenant-id') ? 'tenant' : user.userRoles.some((r) => r.role.scope === 'PLATFORM') ? 'platform' : 'customer');
    const use = (roles: typeof user.userRoles) => { c.roles = roles.map((r) => r.role.code); return this.catalog.forRoles(roles.map((r) => r.roleId)); };

    if (scope === 'platform') {
      const roles = user.userRoles.filter((r) => r.role.scope === 'PLATFORM' && !r.tenantId);
      c.mode = roles.length ? 'platform' : 'customer';
      if (roles.length) { c.permissions = await use(roles); return; }
    }
    if (scope === 'tenant') {
      const tenantId = req.header('x-tenant-id');
      if (!tenantId) { c.mode = 'tenant'; return; } // identity endpoints work before a business is chosen; the data layer fails closed
      if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw badRequest('INVALID_TENANT', 'The business account is not valid');
      const membership = await this.db.membership.findUnique({ where: { tenantId_userId: { tenantId, userId: user.id } }, select: { status: true, tenant: { select: { status: true, deletedAt: true } } } });
      if (!membership || membership.status !== 'ACTIVE' || membership.tenant.deletedAt) throw forbidden('You are not a member of this business');
      if (membership.tenant.status === 'SUSPENDED' || membership.tenant.status === 'CLOSED') throw new DomainError(403, 'TENANT_SUSPENDED', 'This business account is suspended. Contact AquaFlow support.');
      const granted = await use(user.userRoles.filter((r) => r.tenantId === tenantId));
      c.permissions = membership.tenant.status === 'ACTIVE' ? granted : new Set([...granted].filter((p) => ONBOARDING.has(p as Permission)));
      c.tenantId = tenantId;
      c.mode = 'tenant'; // only now: the data layer returns nothing in tenant mode without a tenant
      return;
    }
    c.mode = 'customer';
    c.customerId = user.customer?.id;
    c.permissions = await use(user.userRoles.filter((r) => r.role.scope === 'CUSTOMER'));
  }
}
/** The tenant the caller acts for. Platform staff must name one explicitly where a single tenant is needed. */
export function tenantId(): string {
  const c = ctx();
  if (!c.tenantId) throw badRequest('TENANT_REQUIRED', 'Choose a business account first');
  return c.tenantId;
}
export function customerId(): string {
  const c = ctx();
  if (!c.customerId) throw badRequest('CUSTOMER_REQUIRED', 'Create a customer profile first');
  return c.customerId;
}
export const userId = (): string => { const id = ctx().userId; if (!id) throw unauthenticated(); return id; };
