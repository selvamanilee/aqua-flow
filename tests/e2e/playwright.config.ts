import { defineConfig, devices } from '@playwright/test';

/**
 * The tests use the production builds of all apps and a database of their own. `node stack.mjs` prepares and starts everything;
 * when a stack is already running on the same ports, it is used as it is (not in CI).
 */
export default defineConfig({
  testDir: '.', timeout: 60_000, expect: { timeout: 10_000 }, workers: process.env.CI ? 2 : 3, fullyParallel: false, forbidOnly: !!process.env.CI, retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { ...devices['Desktop Chrome'], actionTimeout: 10_000, trace: 'on-first-retry', screenshot: 'only-on-failure', serviceWorkers: 'block', locale: 'en-IN', timezoneId: 'Asia/Kolkata' },
  webServer: { command: 'node stack.mjs', url: 'http://localhost:3004', reuseExistingServer: !process.env.CI, timeout: 180_000, stdout: 'pipe', gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 } },
});
