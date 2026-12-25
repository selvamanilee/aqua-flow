import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuditService } from './audit.service';
import { AuthGuard, PermissionCatalog } from './auth.guard';
import { CacheService } from './cache.service';
import { ClientThrottlerGuard } from './throttler.guard';
import { createDb, Db, DbLifecycle } from './db';
import { env } from './env';
import { ErrorFilter } from './errors';
import { IdempotencyInterceptor, LoggingInterceptor, SerialiseInterceptor } from './interceptors';
import { JobService, WorkerService } from './jobs';
import { PgBus, RealtimeGateway } from './realtime';
import { StorageService } from './storage.service';

const shared = [AuditService, CacheService, JobService, WorkerService, StorageService, PermissionCatalog, RealtimeGateway, PgBus];

@Global()
@Module({
  imports: [
    JwtModule.register({ secret: env().JWT_SECRET, signOptions: { expiresIn: env().ACCESS_TOKEN_TTL_SECONDS, issuer: 'aquaflow', algorithm: 'HS256' }, verifyOptions: { issuer: 'aquaflow', algorithms: ['HS256'] } }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: env().RATE_LIMIT_PER_MINUTE }]),
  ],
  providers: [
    { provide: Db, useFactory: () => createDb() }, DbLifecycle, ...shared,
    { provide: APP_GUARD, useClass: ClientThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_INTERCEPTOR, useClass: SerialiseInterceptor },
  ],
  exports: [Db, JwtModule, ...shared],
})
export class CoreModule {}
