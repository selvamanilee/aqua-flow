import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// One .env in the repository root for local work. On Vercel there is no such file and the project settings are used.
const local = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(local)) process.loadEnvFile(local); // never replaces a value that is already set

/**
 * One Next.js configuration for all five web apps.
 * API calls go through a same-origin rewrite, so the refresh cookie stays first-party and no CORS setup is needed in browsers.
 */
export function webConfig({ port, extraHeaders = [] } = {}) {
  // Without it every request of a live site would go to a computer that is not there. Better no release than that one.
  if (process.env.VERCEL_ENV === 'production' && !process.env.API_ORIGIN) throw new Error('Set API_ORIGIN in the Vercel project (docs/deployment/environment-variables.md)');
  const api = (process.env.API_ORIGIN ?? 'http://localhost:4000').replace(/\/$/, '');
  const realtime = process.env.NEXT_PUBLIC_REALTIME_URL ?? 'http://localhost:4000';
  const files = [process.env.NEXT_PUBLIC_FILES_ORIGIN ?? (/localhost/.test(api) ? api : null)].filter(Boolean);
  const dev = process.env.NODE_ENV !== 'production';
  const csp = [
    "default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''} https://checkout.razorpay.com`, "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    `img-src 'self' data: blob: https://*.razorpay.com ${files.join(' ')}`, `connect-src 'self' ${realtime === 'off' ? '' : `${realtime} ${realtime.replace(/^http/, 'ws')} `}https://*.razorpay.com`,
    'frame-src https://api.razorpay.com https://checkout.razorpay.com', "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
  return {
    reactStrictMode: true, poweredByHeader: false, turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
    transpilePackages: ['@aquaflow/ui'],
    // Files of up to 10 MB pass through proxy.ts together with their form. A smaller limit would cut them off silently.
    experimental: { proxyClientMaxBodySize: '12mb' },
    env: { APP_PORT: String(port ?? '') },
    async rewrites() { return [{ source: '/api/v1/:path*', destination: `${api}/api/v1/:path*` }]; },
    async headers() {
      return [{ source: '/:path*', headers: [
        { key: 'Content-Security-Policy', value: csp }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }, { key: 'Permissions-Policy', value: 'camera=(self), geolocation=(self), microphone=()' }, ...extraHeaders,
      ] }];
    },
  };
}
