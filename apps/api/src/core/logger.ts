import { ConsoleLogger, LoggerService } from '@nestjs/common';
import { env } from './env';

const ORDER = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 } as const;
/** One JSON object per line in production; Nest's readable format in development. */
export class JsonLogger implements LoggerService {
  private write(level: keyof typeof ORDER, message: any, rest: any[]): void {
    if (ORDER[level] < ORDER[env().LOG_LEVEL]) return;
    const context = typeof rest.at(-1) === 'string' ? rest.at(-1) : undefined;
    const extra = rest.find((r) => r && typeof r === 'object');
    process.stdout.write(JSON.stringify({ time: new Date().toISOString(), level, context, ...(typeof message === 'object' ? message : { message }), ...extra }) + '\n');
  }
  log(m: any, ...r: any[]) { this.write('info', m, r); }
  warn(m: any, ...r: any[]) { this.write('warn', m, r); }
  error(m: any, ...r: any[]) { this.write('error', m, r); }
  debug(m: any, ...r: any[]) { this.write('debug', m, r); }
  verbose(m: any, ...r: any[]) { this.write('debug', m, r); }
}
export const createLogger = (): LoggerService | false => (env().LOG_LEVEL === 'silent' ? false : env().NODE_ENV === 'production' ? new JsonLogger() : new ConsoleLogger({ logLevels: env().LOG_LEVEL === 'debug' ? ['debug', 'log', 'warn', 'error'] : env().LOG_LEVEL === 'info' ? ['log', 'warn', 'error'] : env().LOG_LEVEL === 'warn' ? ['warn', 'error'] : ['error'] }));
