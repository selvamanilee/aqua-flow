import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { ctx } from './context';

/** Counts per person's address. Pages rendered by the web server are not counted: they stand for many visitors, read public data and are cached there. */
@Injectable()
export class ClientThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, any>): Promise<string> { return ctx().ip ?? String(req.ip); }
  protected override async shouldSkip(): Promise<boolean> { return ctx().webServer === true; }
}
