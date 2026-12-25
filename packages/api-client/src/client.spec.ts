import { AquaClient, ApiError } from './index';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const memory = (initial: string | null) => { let token = initial; return { getRefreshToken: async () => token, setRefreshToken: async (t: string | null) => { token = t; }, peek: () => token }; };

describe('AquaClient', () => {
  it('refreshes once for parallel 401s and replays with the same idempotency key', async () => {
    const calls: { url: string; key?: string; auth?: string }[] = [];
    const store = memory('r1');
    const client = new AquaClient({
      baseUrl: 'http://api/', scope: 'tenant', tokenStore: store,
      fetch: (async (url: string, init: any) => {
        calls.push({ url, key: init.headers['Idempotency-Key'], auth: init.headers.Authorization });
        if (url.endsWith('/auth/refresh')) return json(200, { accessToken: 'a2', refreshToken: 'r2', expiresIn: 900 });
        return init.headers.Authorization === 'Bearer a2' ? json(200, { ok: true }) : json(401, { code: 'UNAUTHENTICATED', message: 'expired' });
      }) as any,
    });
    await Promise.all([client.post('/deliveries/1/accept'), client.post('/deliveries/2/accept')]);
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh'))).toHaveLength(1);
    const first = calls.filter((c) => c.url.endsWith('/deliveries/1/accept'));
    expect(first).toHaveLength(2); expect(first[0].key).toBe(first[1].key);
    expect(store.peek()).toBe('r2');
  });
  it('surfaces API errors and network loss distinctly', async () => {
    const failing = new AquaClient({ baseUrl: 'http://api', scope: 'customer', fetch: (async () => json(409, { code: 'OUT_OF_STOCK', message: 'Only 2 left', details: { available: 2 } })) as any });
    await expect(failing.get('/x')).rejects.toMatchObject({ status: 409, code: 'OUT_OF_STOCK', details: { available: 2 } });
    const offline = new AquaClient({ baseUrl: 'http://api', scope: 'customer', fetch: (async () => { throw new TypeError('fetch failed'); }) as any });
    const error = (await offline.get('/x').catch((e: unknown) => e)) as ApiError;
    expect(error.offline).toBe(true);
  });
  it('clears the session when the refresh token is rejected', async () => {
    const store = memory('bad'); const expired = jest.fn();
    const client = new AquaClient({ baseUrl: 'http://api', scope: 'customer', tokenStore: store, onSessionExpired: expired, fetch: (async () => json(401, { code: 'UNAUTHENTICATED', message: 'no' })) as any });
    expect(await client.restore()).toBeNull(); expect(store.peek()).toBeNull(); expect(expired).not.toHaveBeenCalled();
  });
  it('keeps the session when the server is only busy or failing', async () => {
    for (const status of [429, 503]) {
      const store = memory('good'); const expired = jest.fn();
      const client = new AquaClient({ baseUrl: 'http://api', scope: 'customer', tokenStore: store, onSessionExpired: expired, fetch: (async () => json(status, { code: 'X', message: 'busy' })) as any });
      await expect(client.restore()).rejects.toMatchObject({ status, temporary: true }); expect(store.peek()).toBe('good'); expect(expired).not.toHaveBeenCalled();
    }
  });
});
