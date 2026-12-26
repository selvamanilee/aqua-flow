import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Client } from 'pg';
import type { Server, Socket } from 'socket.io';
import { CacheService } from './cache.service';
import { runWith } from './context';
import { Db, Tx } from './db';
import { env } from './env';
import { WorkerService } from './jobs';

/**
 * Browser and mobile clients join their own user room plus the rooms of tenants they are a member of.
 * Events carry only a hint ("order X changed"); clients then re-read through the authorised API.
 */
@WebSocketGateway({ path: '/ws', cors: { origin: (origin: string | undefined, done: (e: Error | null, ok?: boolean) => void) => done(null, !origin || env().CORS_ORIGINS.includes(origin)) } })
export class RealtimeGateway implements OnGatewayConnection {
  @WebSocketServer() server: Server;
  constructor(private readonly jwt: JwtService, private readonly db: Db) {}
  async handleConnection(socket: Socket): Promise<void> {
    try {
      const claims = await this.jwt.verifyAsync<{ sub: string; sid: string; exp: number }>(String(socket.handshake.auth?.token ?? ''));
      await runWith({ mode: 'system' }, async () => {
        const session = await this.db.userSession.findFirst({ where: { familyId: claims.sid, userId: claims.sub, revokedAt: null } });
        if (!session) throw new Error('revoked');
        const memberships = await this.db.membership.findMany({ where: { userId: claims.sub, status: 'ACTIVE' }, select: { tenantId: true } });
        await socket.join([`user:${claims.sub}`, ...memberships.map((m) => `tenant:${m.tenantId}`)]);
      });
      // The socket lives no longer than the token that opened it; clients reconnect with a fresh one.
      const timer = setTimeout(() => socket.disconnect(true), Math.max(0, claims.exp * 1000 - Date.now()));
      socket.on('disconnect', () => clearTimeout(timer));
      socket.emit('ready');
    } catch { socket.disconnect(true); }
  }
  publish(room: string, event: string, data: unknown): void { this.server?.to(room).emit(event, data); }
}

/** One LISTEN connection per process replaces a message broker for push events, cache invalidation and worker wake-ups. */
@Injectable()
export class PgBus implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('PgBus');
  private client: Client | null = null;
  private stopped = false;
  private retry = 0;
  constructor(private readonly gateway: RealtimeGateway, private readonly cache: CacheService, private readonly worker: WorkerService) {}
  get connected(): boolean { return this.client !== null; }

  static async publish(tx: Tx | Db, room: string, event: string, data: object): Promise<void> {
    await tx.$executeRaw`SELECT pg_notify('aquaflow_realtime', ${JSON.stringify({ room, event, data })})`;
  }
  async onApplicationBootstrap(): Promise<void> { if (!env().SERVERLESS) await this.connect(); }
  async onApplicationShutdown(): Promise<void> { this.stopped = true; await this.client?.end().catch(() => undefined); }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    // LISTEN needs a session-level connection, so a transaction pooler URL cannot be used here.
    const client = new Client({ connectionString: env().DIRECT_DATABASE_URL ?? env().DATABASE_URL, keepAlive: true });
    client.on('error', (e) => this.log.warn(`Listener lost: ${e.message}`));
    client.on('end', () => { if (this.client === client) this.client = null; if (!this.stopped) setTimeout(() => void this.connect(), Math.min(30_000, 500 * 2 ** this.retry++)).unref(); });
    client.on('notification', (n) => {
      if (n.channel === 'aquaflow_work') return this.worker.poke();
      if (n.channel === 'aquaflow_cache') return this.cache.onRemoteInvalidation(n.payload ?? '');
      try { const m = JSON.parse(n.payload ?? '{}'); this.gateway.publish(m.room, m.event, m.data); } catch { this.log.warn('Ignored a malformed realtime message'); }
    });
    try {
      await client.connect();
      await client.query('LISTEN aquaflow_realtime; LISTEN aquaflow_cache; LISTEN aquaflow_work');
      if (this.stopped) return void (await client.end()); // told to stop while connecting
      if (this.retry > 0) this.cache.clear(); // invalidations may have been missed while disconnected
      this.client = client; this.retry = 0;
    } catch (e: any) { this.log.warn(`Listener could not connect: ${e.message}`); await client.end().catch(() => undefined); }
  }
}
