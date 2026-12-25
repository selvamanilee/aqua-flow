import { workerUrl } from './database';

// Tests always run against their own local databases, never against the one in DATABASE_URL.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = workerUrl(process.env.JEST_WORKER_ID ?? '1');
process.env.EXPOSE_DEV_CODES = 'true';
process.env.SETTLEMENT_HOLD_DAYS = '0';
process.env.RATE_LIMIT_PER_MINUTE = '1000000';
process.env.AUTH_RATE_LIMIT_PER_MINUTE = '1000000';
process.env.STORAGE_LOCAL_DIR = `.storage/test-${process.env.JEST_WORKER_ID ?? '1'}`;
process.env.LOG_LEVEL ??= 'silent';
process.env.WEB_PROXY_KEY = 'new-key-for-tests-0123456789-0123456789, old-key-for-tests-0123456789-0123456789';
process.env.METRICS_TOKEN = 'metrics-token-for-tests';
