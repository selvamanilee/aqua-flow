import { NextRequest, NextResponse } from 'next/server';

/**
 * Runs before /api/v1 is forwarded to the API and tells it who is asking. The API sees only the web host otherwise.
 * What a visitor sends under these names is always removed. On Vercel, X-Forwarded-For is set by Vercel and cannot be faked.
 */
export function passVisitorOn(request: NextRequest): NextResponse {
  const headers = new Headers(request.headers); headers.delete('x-web-key'); headers.delete('x-web-client');
  const key = process.env.WEB_PROXY_KEY;
  // Checked here and not in the build, because Vercel does not show secret values to a build on another machine.
  if (!key && process.env.VERCEL_ENV === 'production') return NextResponse.json({ statusCode: 503, code: 'WEB_KEY_MISSING', message: 'WEB_PROXY_KEY is not set for this web app' }, { status: 503 });
  if (key) { headers.set('x-web-key', key); headers.set('x-web-client', (headers.get('x-forwarded-for') ?? '').split(',')[0].trim()); }
  return NextResponse.next({ request: { headers } });
}
