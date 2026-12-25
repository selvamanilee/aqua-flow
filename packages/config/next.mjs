import { fileURLToPath } from 'node:url';

/**
 * One Next.js configuration for all five web apps.
 * API calls go through a same-origin rewrite, so the refresh cookie stays first-party and no CORS setup is needed in browsers.
 */
export function webConfig({ port, extraHeaders = [] } = {}) {
  const api = (process.env.API_ORIGIN ?? 'http://localhost:4000').replace(/\/$/, '');
  const realtime = process.env.NEXT_PUBLIC_REALTIME_URL ?? 'http://localhost:4000';
  const files = [process.env.NEXT_PUBLIC_FILES_ORIGIN ?? (/localhost/.test(api) ? api : null)].filter(Boolean);
  const dev = process.env.NODE_ENV !== 'production';
  const csp = [
    "default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''} https://checkout.razorpay.com`, "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    `img-src 'self' data: blob: https://*.razorpay.com ${files.join(' ')}`, `connect-src 'self' ${realtime} ${realtime.replace(/^http/, 'ws')} https://*.razorpay.com`,
    'frame-src https://api.razorpay.com https://checkout.razorpay.com', "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
  return {
    reactStrictMode: true, poweredByHeader: false, turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
    transpilePackages: ['@aquaflow/ui'],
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
