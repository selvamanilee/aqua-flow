import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { catchError, from, map, mergeMap, Observable, of, tap, throwError } from 'rxjs';
import { ctx } from './context';
import { sha256 } from './crypto';
import { Db, Prisma } from './db';
import { conflict, unprocessable } from './errors';
import { META } from './http';

/** Money leaves the API as "123.45", never as a float; bytes and BigInts never leave at all. */
export function serialise(value: any): any {
  if (value === null || value === undefined) return value;
  if (Prisma.Decimal.isDecimal(value)) return value.decimalPlaces() <= 2 ? value.toFixed(2) : value.toString();
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialise);
  if (typeof value === 'object' && !Buffer.isBuffer(value)) {
    const out: any = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined && k !== 'passwordHash' && k !== 'accountNumberEnc' && k !== 'tokenHash') out[k] = serialise(v);
    return out;
  }
  return value;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly db: Db, private readonly reflector: Reflector) {}
  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const key = req.header('idempotency-key');
    const { userId, tenantId } = ctx();
    if (req.method !== 'POST' || !key || !userId || !this.reflector.get<boolean>(META.idempotent, context.getHandler())) return next.handle();
    if (!/^[\w-]{8,100}$/.test(key)) throw unprocessable('INVALID_IDEMPOTENCY_KEY', 'The idempotency key is not valid');
    const route = `${req.method} ${req.path}`;
    const requestHash = sha256(JSON.stringify([route, tenantId, req.body ?? null]));
    const where = { userId_key: { userId, key } };
    const { count } = await this.db.idempotencyKey.createMany({ data: [{ key, userId, route, requestHash, expiresAt: new Date(Date.now() + 86_400_000) }], skipDuplicates: true });
    if (count === 0) {
      const existing = await this.db.idempotencyKey.findUnique({ where });
      if (existing && existing.requestHash !== requestHash) throw unprocessable('IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different request');
      if (!existing || existing.statusCode === null) throw conflict('REQUEST_IN_PROGRESS', 'This request is already being processed');
      res.status(existing.statusCode).setHeader('Idempotent-Replay', 'true');
      return of(existing.response ?? undefined);
    }
    return next.handle().pipe(
      mergeMap((body) => from(this.db.idempotencyKey.update({ where, data: { statusCode: res.statusCode, response: body === undefined || body === null ? Prisma.DbNull : (body as Prisma.InputJsonValue) } }).then(() => body))),
      catchError((error) => from(this.db.idempotencyKey.deleteMany({ where: { userId, key } })).pipe(mergeMap(() => throwError(() => error)))),
    );
  }
}

@Injectable()
export class SerialiseInterceptor implements NestInterceptor {
  intercept(_: ExecutionContext, next: CallHandler): Observable<unknown> { return next.handle().pipe(map(serialise)); }
}

const metrics = { requests: 0, errors: 0, buckets: new Map<string, { count: number; totalMs: number; maxMs: number }>() };
export const requestMetrics = () => ({
  requests: metrics.requests, serverErrors: metrics.errors,
  routes: [...metrics.buckets].map(([route, b]) => ({ route, count: b.count, avgMs: Math.round(b.totalMs / b.count), maxMs: b.maxMs })).sort((a, b) => b.count - a.count).slice(0, 100),
});

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly log = new Logger('Http');
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const started = Date.now();
    const route = `${req.method} ${(req.route as { path?: string } | undefined)?.path ?? req.path}`;
    const done = (status: number) => {
      const ms = Date.now() - started;
      metrics.requests++; if (status >= 500) metrics.errors++;
      const b = metrics.buckets.get(route) ?? metrics.buckets.set(route, { count: 0, totalMs: 0, maxMs: 0 }).get(route)!;
      b.count++; b.totalMs += ms; b.maxMs = Math.max(b.maxMs, ms);
      const c = ctx();
      this.log.log({ message: 'request', route, status, ms, requestId: c.requestId, userId: c.userId, tenantId: c.tenantId, mode: c.mode });
    };
    return next.handle().pipe(tap({ complete: () => done(res.statusCode), error: (e) => done(e?.status ?? e?.getStatus?.() ?? 500) }));
  }
}
