import { z } from 'zod';

const flag = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');
const DEV_SECRET = 'development-only-secret-change-me-0123456789';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ENV: z.enum(['development', 'preview', 'production']).default('development'),
  /** The commit this image was built from. Set by the image itself. */
  RELEASE: z.string().default('local'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().default('postgresql://aquaflow:aquaflow@localhost:5432/aquaflow'),
  DIRECT_DATABASE_URL: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(2).default(10),
  JWT_SECRET: z.string().min(32).default(DEV_SECRET),
  JWT_REFRESH_SECRET: z.string().min(32).default(DEV_SECRET + '-refresh'),
  FIELD_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'must be 32 bytes in hex').default('0'.repeat(63) + '1'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:3004,http://localhost:8081').transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
  COOKIE_DOMAIN: z.string().optional(),
  COOKIE_SAMESITE: z.enum(['lax', 'none', 'strict']).default('lax'),
  PUBLIC_API_URL: z.string().default('http://localhost:4000'),
  WEB_CUSTOMER_URL: z.string().default('http://localhost:3000'),
  TRUST_PROXY_HOPS: z.coerce.number().default(1),
  /** Shared with the web apps, which pass on the address of their visitors. While it is being changed: "new,old". */
  WEB_PROXY_KEY: z.string().default('').transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)).refine((v) => v.every((k) => k.length >= 32), 'needs at least 32 characters'),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().default(300),
  /** Sign-in, sign-up and code requests per address and minute. Raise it with care when many people share one address. */
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(30),
  CACHE_MAX_ENTRIES: z.coerce.number().default(5000),
  CACHE_TTL_SECONDS: z.coerce.number().default(300),
  CACHE_STALE_SECONDS: z.coerce.number().default(600),
  STORAGE_DRIVER: z.enum(['local', 's3', 'database']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('.storage'),
  OBJECT_STORAGE_ENDPOINT: z.string().optional(),
  /** Where browsers reach the storage, when that differs from the address the API uses (for example inside a container network). */
  OBJECT_STORAGE_PUBLIC_ENDPOINT: z.string().optional(),
  OBJECT_STORAGE_REGION: z.string().default('auto'),
  OBJECT_STORAGE_BUCKET: z.string().default('aquaflow'),
  OBJECT_STORAGE_ACCESS_KEY: z.string().optional(),
  OBJECT_STORAGE_SECRET_KEY: z.string().optional(),
  PAYMENT_PROVIDER: z.enum(['sandbox', 'razorpay']).default('sandbox'),
  PAYOUT_PROVIDER: z.enum(['sandbox', 'razorpayx']).default('sandbox'),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  RAZORPAYX_ACCOUNT_NUMBER: z.string().optional(),
  EMAIL_WEBHOOK_URL: z.string().optional(),
  SMS_WEBHOOK_URL: z.string().optional(),
  WHATSAPP_WEBHOOK_URL: z.string().optional(),
  MESSAGING_WEBHOOK_TOKEN: z.string().optional(),
  EXPOSE_DEV_CODES: flag,
  ALLOW_SANDBOX_PROVIDERS: flag,
  SETTLEMENT_HOLD_DAYS: z.coerce.number().min(0).default(2),
  DEFAULT_COMMISSION_RATE: z.string().default('10'),
  PAYMENT_EXPIRY_MINUTES: z.coerce.number().default(30),
  WORKER_CONCURRENCY: z.coerce.number().default(4),
  WORKER_POLL_MS: z.coerce.number().default(5000),
  RUN_WORKER_IN_API: flag,
  /** For hosts that run the API only while it answers (Vercel): no standing connections, jobs run after each request. For demos. */
  SERVERLESS: flag,
  WORKER_HEALTH_PORT: z.coerce.number().default(4001),
  METRICS_TOKEN: z.string().min(16).optional(),
  EXPOSE_API_DOCS: flag,
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(365).default(2555),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
});
export type Env = z.output<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const clean = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''));
  const parsed = schema.safeParse(clean);
  if (!parsed.success) throw new Error('Invalid environment:\n' + parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n'));
  const env = parsed.data;
  const problems: string[] = [];
  if (env.NODE_ENV === 'production') {
    if (env.JWT_SECRET.startsWith(DEV_SECRET) || env.JWT_REFRESH_SECRET.startsWith(DEV_SECRET)) problems.push('JWT_SECRET and JWT_REFRESH_SECRET must be set');
    if (/^0+1$/.test(env.FIELD_ENCRYPTION_KEY)) problems.push('FIELD_ENCRYPTION_KEY must be set');
    if (env.EXPOSE_DEV_CODES) problems.push('EXPOSE_DEV_CODES is not allowed');
    if (!env.ALLOW_SANDBOX_PROVIDERS && (env.PAYMENT_PROVIDER === 'sandbox' || env.PAYOUT_PROVIDER === 'sandbox')) problems.push('sandbox payment and payout providers are not allowed (set ALLOW_SANDBOX_PROVIDERS=true only for a demo)');
    if (env.APP_ENV === 'production' && env.ALLOW_SANDBOX_PROVIDERS) problems.push('ALLOW_SANDBOX_PROVIDERS is not allowed when APP_ENV=production');
    if (env.APP_ENV === 'production' && !env.WEB_PROXY_KEY.length) problems.push('WEB_PROXY_KEY must be set, here and in the web apps (without it all visitors share one rate limit)');
    if (env.STORAGE_DRIVER !== 's3' && env.APP_ENV === 'production') problems.push('STORAGE_DRIVER must be s3 (container disks are not durable, and files in the database are meant for demos)');
    if (env.SERVERLESS && env.APP_ENV === 'production') problems.push('SERVERLESS is meant for demos: it has no live updates and no steady worker');
  }
  if (env.STORAGE_DRIVER === 's3' && (!env.OBJECT_STORAGE_ACCESS_KEY || !env.OBJECT_STORAGE_SECRET_KEY)) problems.push('OBJECT_STORAGE_ACCESS_KEY and OBJECT_STORAGE_SECRET_KEY are required for s3 storage');
  if ((env.PAYMENT_PROVIDER === 'razorpay' || env.PAYOUT_PROVIDER === 'razorpayx') && (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET)) problems.push('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are required');
  if (env.PAYMENT_PROVIDER === 'razorpay' && !env.RAZORPAY_WEBHOOK_SECRET) problems.push('RAZORPAY_WEBHOOK_SECRET is required');
  if (env.PAYOUT_PROVIDER === 'razorpayx' && !env.RAZORPAYX_ACCOUNT_NUMBER) problems.push('RAZORPAYX_ACCOUNT_NUMBER is required');
  if (problems.length) throw new Error('Unsafe configuration:\n' + problems.map((p) => `  ${p}`).join('\n'));
  return env;
}
let cached: Env | undefined;
export const env = (): Env => (cached ??= loadEnv());
