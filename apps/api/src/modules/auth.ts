import { Controller, Delete, Get, HttpCode, Injectable, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { AuthTokens, Permission, SessionInfo } from '@aquaflow/types';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { ONBOARDING, PermissionCatalog, userId } from '../core/auth.guard';
import { asSystem, ctx } from '../core/context';
import { docNo, hashPassword, hmac, randomCode, randomToken, safeEqual, sha256, verifyPassword } from '../core/crypto';
import { Db, inTx, lock, OtpPurpose, Tx } from '../core/db';
import { env } from '../core/env';
import { badRequest, conflict, DomainError, found, unauthenticated } from '../core/errors';
import { In, Input, Route } from '../core/http';
import { MessagingProvider, TEMPLATES } from './notifications';

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const ROTATION_GRACE_MS = 20_000;
export const normaliseIdentifier = (raw: string): { email?: string; phone?: string } => (raw.includes('@') ? { email: raw.trim().toLowerCase() } : { phone: raw.replace(/[\s()-]/g, '') });

@Injectable()
export class AuthService {
  constructor(private readonly db: Db, private readonly jwt: JwtService, private readonly audit: AuditService, private readonly messaging: MessagingProvider, private readonly catalog: PermissionCatalog) {}

  async register(input: In<typeof v.register>): Promise<AuthTokens> {
    const passwordHash = await hashPassword(input.password);
    const user = await inTx(this.db, async (tx) => {
      const taken = await tx.user.findFirst({ where: { OR: [...(input.email ? [{ email: input.email }] : []), ...(input.phone ? [{ phone: input.phone }] : [])] } });
      if (taken) throw conflict('ACCOUNT_EXISTS', 'An account with this email or phone already exists. Sign in instead.');
      const created = await tx.user.create({ data: { fullName: input.fullName, email: input.email, phone: input.phone, passwordHash } });
      if (input.asCustomer) await this.createCustomer(tx, created);
      await this.audit.record(tx, 'User.register', 'User', created.id);
      return created;
    });
    return this.openSession(user.id);
  }
  async createCustomer(tx: Tx, user: { id: string; fullName: string; email: string | null; phone: string | null }) {
    const role = found(await tx.role.findUnique({ where: { code: 'CUSTOMER' } }), 'Customer role');
    const customer = await asSystem(async () => tx.customer.create({ data: { userId: user.id, code: docNo('CUS'), name: user.fullName, email: user.email, phone: user.phone } }));
    await asSystem(async () => { await tx.wallet.create({ data: { customerId: customer.id } }); await tx.cart.create({ data: { customerId: customer.id } }); await tx.userRole.create({ data: { userId: user.id, roleId: role.id } }); });
    return customer;
  }
  async login(input: In<typeof v.login>): Promise<AuthTokens> {
    const user = await this.db.user.findFirst({ where: { ...normaliseIdentifier(input.identifier), deletedAt: null } });
    if (user?.lockedUntil && user.lockedUntil > new Date()) throw new DomainError(429, 'ACCOUNT_LOCKED', `Too many failed attempts. Try again after ${LOCK_MINUTES} minutes or reset your password.`);
    const valid = await verifyPassword(input.password, user?.passwordHash ?? null);
    if (!user || !valid) {
      if (user) {
        const { failedLogins } = await this.db.user.update({ where: { id: user.id }, data: { failedLogins: { increment: 1 } } });
        if (failedLogins >= MAX_FAILURES) await this.db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } });
      }
      throw unauthenticated('The email, phone or password is not correct');
    }
    if (user.status !== 'ACTIVE') throw unauthenticated('This account is not active. Contact support.');
    await this.db.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    return this.openSession(user.id);
  }
  private async openSession(uid: string, familyId: string = randomUUID()): Promise<AuthTokens> {
    const refreshToken = randomToken();
    const c = ctx();
    await this.db.userSession.create({ data: { userId: uid, familyId, tokenHash: sha256(refreshToken), userAgent: c.userAgent, ip: c.ip, expiresAt: new Date(Date.now() + env().REFRESH_TOKEN_TTL_DAYS * 86_400_000) } });
    return { accessToken: await this.jwt.signAsync({ sub: uid, sid: familyId }), refreshToken, expiresIn: env().ACCESS_TOKEN_TTL_SECONDS };
  }
  /** Rotates the refresh token. Replaying a rotated token revokes the whole family, apart from a short grace for parallel tabs. */
  async refresh(token: string | undefined): Promise<AuthTokens> {
    if (!token) throw unauthenticated();
    const session = await this.db.userSession.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!session || session.expiresAt < new Date() || session.user.status !== 'ACTIVE') throw unauthenticated('Your session has expired. Sign in again.');
    if (session.replacedAt && Date.now() - session.replacedAt.getTime() > ROTATION_GRACE_MS) {
      await this.db.userSession.updateMany({ where: { familyId: session.familyId }, data: { revokedAt: new Date() } });
      throw unauthenticated('Your session has ended for security reasons. Sign in again.');
    }
    if (session.revokedAt) throw unauthenticated('Your session has ended. Sign in again.');
    if (!session.replacedAt) await this.db.userSession.updateMany({ where: { id: session.id, replacedAt: null }, data: { replacedAt: new Date() } });
    return this.openSession(session.userId, session.familyId);
  }
  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    const session = await this.db.userSession.findUnique({ where: { tokenHash: sha256(token) } });
    if (session) await this.db.userSession.updateMany({ where: { familyId: session.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
  async session(): Promise<SessionInfo> {
    const uid = userId();
    return asSystem(async () => {
      const user = found(await this.db.user.findUnique({ where: { id: uid }, include: { customer: true, userRoles: { include: { role: true } }, memberships: { where: { status: 'ACTIVE' }, include: { tenant: { include: { vendor: { select: { status: true } } } } } } } }), 'User');
      const permissions = async (ids: string[]) => [...(await this.catalog.forRoles(ids))];
      const platform = user.userRoles.filter((r) => r.role.scope === 'PLATFORM' && !r.tenantId);
      const customerRoles = user.userRoles.filter((r) => r.role.scope === 'CUSTOMER');
      return {
        user: { id: user.id, fullName: user.fullName, email: user.email, phone: user.phone, emailVerified: !!user.emailVerifiedAt, phoneVerified: !!user.phoneVerifiedAt },
        platform: platform.length ? { roles: platform.map((r) => r.role.code), permissions: await permissions(platform.map((r) => r.roleId)) } : null,
        customer: user.customer ? { id: user.customer.id, type: user.customer.type, permissions: await permissions(customerRoles.map((r) => r.roleId)) } : null,
        tenants: await Promise.all(user.memberships.map(async (m) => {
          const roles = user.userRoles.filter((r) => r.tenantId === m.tenantId);
          return { id: m.tenantId, name: m.tenant.name, slug: m.tenant.slug, businessType: m.tenant.businessType, status: m.tenant.status, vendorStatus: m.tenant.vendor?.status, roles: roles.map((r) => r.role.code), permissions: (await permissions(roles.map((r) => r.roleId))).filter((p) => m.tenant.status === 'ACTIVE' || ONBOARDING.has(p as Permission)) };
        })),
      };
    });
  }

  private async issueOtp(destination: string, purpose: OtpPurpose, uid?: string): Promise<{ sent: true; devCode?: string }> {
    const recent = await this.db.otpCode.count({ where: { destination, purpose, createdAt: { gt: new Date(Date.now() - 15 * 60_000) } } });
    if (recent >= 5) throw new DomainError(429, 'RATE_LIMITED', 'Too many codes requested. Try again in 15 minutes.');
    const code = randomCode();
    await this.db.otpCode.create({ data: { destination, purpose, userId: uid, codeHash: hmac(`${destination}:${purpose}:${code}`), expiresAt: new Date(Date.now() + 10 * 60_000) } });
    const t = TEMPLATES['auth.otp'];
    await this.messaging.send(destination.includes('@') ? 'EMAIL' : 'SMS', destination, t.subject, t.body.replace('{{code}}', code));
    return { sent: true, ...(env().EXPOSE_DEV_CODES && { devCode: code }) };
  }
  private async consumeOtp(destination: string, purpose: OtpPurpose, code: string): Promise<{ userId: string | null }> {
    const otp = await this.db.otpCode.findFirst({ where: { destination, purpose, consumedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    if (!otp) throw badRequest('CODE_EXPIRED', 'This code has expired. Request a new one.');
    // Count the attempt first so that parallel guesses cannot exceed the limit.
    const { count } = await this.db.otpCode.updateMany({ where: { id: otp.id, attempts: { lt: 5 }, consumedAt: null }, data: { attempts: { increment: 1 } } });
    if (!count) throw badRequest('CODE_EXPIRED', 'Too many wrong attempts. Request a new code.');
    if (!safeEqual(otp.codeHash, hmac(`${destination}:${purpose}:${code}`))) throw badRequest('CODE_INCORRECT', 'That code is not correct');
    const used = await this.db.otpCode.updateMany({ where: { id: otp.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (!used.count) throw badRequest('CODE_EXPIRED', 'This code was already used');
    return otp;
  }
  async requestVerification(input: In<typeof v.otpRequest>) {
    const user = found(await this.db.user.findUnique({ where: { id: userId() } }), 'User');
    const target = input.purpose === 'VERIFY_EMAIL' ? user.email : user.phone;
    if (!target || target !== (normaliseIdentifier(input.destination).email ?? normaliseIdentifier(input.destination).phone)) throw badRequest('DESTINATION_MISMATCH', 'Use the email or phone saved on your account');
    return this.issueOtp(target, input.purpose, user.id);
  }
  async verify(input: In<typeof v.otpVerify>) {
    const id = normaliseIdentifier(input.destination);
    const otp = await this.consumeOtp((id.email ?? id.phone)!, input.purpose, input.code);
    if (otp.userId !== userId()) throw badRequest('CODE_INCORRECT', 'That code is not correct');
    await this.db.user.update({ where: { id: userId() }, data: input.purpose === 'VERIFY_EMAIL' ? { emailVerifiedAt: new Date() } : { phoneVerifiedAt: new Date() } });
    return { verified: true };
  }
  /** The answer is the same whether or not the account exists. */
  async forgot(identifier: string) {
    const id = normaliseIdentifier(identifier);
    const user = await this.db.user.findFirst({ where: { ...id, deletedAt: null } });
    if (!user) { await hashPassword('equalise-timing'); return { sent: true }; }
    return this.issueOtp((id.email ?? id.phone)!, 'PASSWORD_RESET', user.id);
  }
  async reset(input: In<typeof v.passwordReset>) {
    const id = normaliseIdentifier(input.identifier);
    const otp = await this.consumeOtp((id.email ?? id.phone)!, 'PASSWORD_RESET', input.code);
    const passwordHash = await hashPassword(input.password);
    await inTx(this.db, async (tx) => {
      await tx.user.update({ where: { id: otp.userId! }, data: { passwordHash, failedLogins: 0, lockedUntil: null, status: 'ACTIVE', ...(id.email ? { emailVerifiedAt: new Date() } : { phoneVerifiedAt: new Date() }) } });
      await tx.userSession.updateMany({ where: { userId: otp.userId!, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(tx, 'User.password_reset', 'User', otp.userId);
    });
    return { reset: true };
  }
  async changePassword(input: In<typeof v.passwordChange>) {
    const user = found(await this.db.user.findUnique({ where: { id: userId() } }), 'User');
    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) throw badRequest('PASSWORD_INCORRECT', 'Your current password is not correct');
    const passwordHash = await hashPassword(input.password);
    await inTx(this.db, async (tx) => {
      await lock(tx, 'users', user.id);
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.userSession.updateMany({ where: { userId: user.id, revokedAt: null, familyId: { not: ctx().sessionId } }, data: { revokedAt: new Date() } });
      await this.audit.record(tx, 'User.password_change', 'User', user.id);
    });
    return { changed: true };
  }
}

/** Passwords and codes can be guessed, so those routes stay strict. A refresh token is 256 random bits and is read on every page load: a whole office behind one address must not be signed out by the strict limit. */
const Usual = () => Throttle({ default: { ttl: 60_000, limit: env().RATE_LIMIT_PER_MINUTE } });

@ApiTags('Authentication') @Controller('auth')
@Throttle({ default: { ttl: 60_000, limit: env().NODE_ENV === 'test' ? 100_000 : 30 } })
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly db: Db) {}
  private cookie(req: Request): string {
    const scope = req.header('x-aqua-scope') ?? 'customer';
    return `aqf_rt_${['platform', 'tenant', 'customer'].includes(scope) ? scope : 'customer'}`;
  }
  /** Browsers get the refresh token in an HttpOnly cookie only; native apps ask for it in the body and keep it in secure storage. */
  private deliver(req: Request, res: Response, tokens: AuthTokens): Partial<AuthTokens> {
    if (req.header('x-token-transport') === 'body') return tokens;
    res.cookie(this.cookie(req), tokens.refreshToken, { httpOnly: true, secure: env().NODE_ENV === 'production' || env().COOKIE_SAMESITE === 'none', sameSite: env().COOKIE_SAMESITE, domain: env().COOKIE_DOMAIN, path: '/api/v1/auth', maxAge: env().REFRESH_TOKEN_TTL_DAYS * 86_400_000 });
    return { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn };
  }
  private presented(req: Request, body?: string): string | undefined {
    if (body) return body;
    const cookie = req.cookies?.[this.cookie(req)];
    // A custom header forces a CORS preflight, so another origin cannot use the cookie.
    if (cookie && req.header('x-requested-with') !== 'aquaflow') throw unauthenticated();
    return cookie;
  }
  @Post('register') @Route({ summary: 'Create an account', public: true, body: v.register, returns: 'Access token; refresh token in cookie or body' })
  async register(@Input() b: In<typeof v.register>, @Req() req: Request, @Res({ passthrough: true }) res: Response) { return this.deliver(req, res, await this.auth.register(b)); }
  @Post('login') @HttpCode(200) @Route({ summary: 'Sign in with email or phone', public: true, body: v.login, returns: 'Access token; refresh token in cookie or body' })
  async login(@Input() b: In<typeof v.login>, @Req() req: Request, @Res({ passthrough: true }) res: Response) { return this.deliver(req, res, await this.auth.login(b)); }
  @Usual() @Post('refresh') @HttpCode(200) @Route({ summary: 'Rotate the refresh token', public: true, body: v.refresh })
  async refresh(@Input() b: In<typeof v.refresh>, @Req() req: Request, @Res({ passthrough: true }) res: Response) { return this.deliver(req, res, await this.auth.refresh(this.presented(req, b.refreshToken))); }
  @Usual() @Post('logout') @HttpCode(204) @Route({ summary: 'Sign out on this device', public: true, body: v.refresh })
  async logout(@Input() b: In<typeof v.refresh>, @Req() req: Request, @Res({ passthrough: true }) res: Response) { await this.auth.logout(this.presented(req, b.refreshToken)); res.clearCookie(this.cookie(req), { path: '/api/v1/auth', domain: env().COOKIE_DOMAIN }); }
  @Usual() @Get('me') @Route({ summary: 'Current user with platform, customer and business access' }) me() { return this.auth.session(); }
  @Post('otp/request') @HttpCode(200) @Route({ summary: 'Send a verification code', body: v.otpRequest, idempotent: false }) otp(@Input() b: In<typeof v.otpRequest>) { return this.auth.requestVerification(b); }
  @Post('otp/verify') @HttpCode(200) @Route({ summary: 'Verify an email or phone', body: v.otpVerify, idempotent: false }) verify(@Input() b: In<typeof v.otpVerify>) { return this.auth.verify(b); }
  @Post('password/forgot') @HttpCode(200) @Route({ summary: 'Send a password reset code', public: true, body: v.passwordForgot }) forgot(@Input() b: In<typeof v.passwordForgot>) { return this.auth.forgot(b.identifier); }
  @Post('password/reset') @HttpCode(200) @Route({ summary: 'Reset the password with a code', public: true, body: v.passwordReset }) reset(@Input() b: In<typeof v.passwordReset>) { return this.auth.reset(b); }
  @Post('password/change') @HttpCode(200) @Route({ summary: 'Change my password', body: v.passwordChange, idempotent: false }) change(@Input() b: In<typeof v.passwordChange>) { return this.auth.changePassword(b); }
  @Usual() @Get('sessions') @Route({ summary: 'List my signed-in devices', returns: 'UserSession' })
  sessions() { return this.db.userSession.findMany({ where: { userId: userId(), revokedAt: null, replacedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, familyId: true, userAgent: true, ip: true, createdAt: true, expiresAt: true }, orderBy: { createdAt: 'desc' }, take: 50 }); }
  @Delete('sessions/:id') @Route({ summary: 'Sign out another device (family id)', status: 204 })
  async revoke(@Param('id', ParseUUIDPipe) id: string) { await this.db.userSession.updateMany({ where: { familyId: id, userId: userId() }, data: { revokedAt: new Date() } }); }
}
