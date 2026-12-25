export const TEMPLATE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://aquaflow:aquaflow@localhost:5432/aquaflow_test';
/** One database per Jest worker, so test files run side by side without seeing each other. */
export const workerUrl = (worker: string): string => { const u = new URL(TEMPLATE_URL); u.pathname += `_${worker}`; return u.toString(); };
