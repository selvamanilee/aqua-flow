import { randomUUID } from 'node:crypto';

export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) { super(`${status} ${code}: ${message}`); }
}
type Scope = 'platform' | 'tenant' | 'customer';

/** A signed-in person talking to the real HTTP API. Shared by the demo data builder and the integration tests. */
export class Actor {
  token?: string; refreshToken?: string; tenantId?: string; vendorId?: string; scope: Scope = 'customer';
  constructor(readonly base: string, readonly name = 'anonymous') {}
  as(scope: Scope, tenantId?: string): Actor { const a = new Actor(this.base, this.name); a.token = this.token; a.refreshToken = this.refreshToken; a.scope = scope; a.tenantId = tenantId; return a; }
  async raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const form = body instanceof FormData;
    return fetch(`${this.base}${path.startsWith('/') ? path : `/api/v1/${path}`}`, {
      method, body: body === undefined ? undefined : form ? body : JSON.stringify(body),
      headers: { ...(body !== undefined && !form && { 'Content-Type': 'application/json' }), ...(this.token && { Authorization: `Bearer ${this.token}` }), 'X-Aqua-Scope': this.scope, 'X-Token-Transport': 'body', ...(this.tenantId && { 'X-Tenant-Id': this.tenantId }), ...headers },
    });
  }
  /** Set by the large demo seed: work refused with BUSY left nothing behind, so it is tried again. */
  static patient = false;
  async call<T = any>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    for (let tries = 0; ; tries++) {
      try { return await this.once<T>(method, path, body, headers); } catch (e) { if (!Actor.patient || tries > 8 || (e as ApiFailure).code !== 'BUSY') throw e; await new Promise((r) => setTimeout(r, 30 * (tries + 1))); }
    }
  }
  private async once<T = any>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    const res = await this.raw(method, path, body, headers);
    const text = await res.text();
    const data = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
    if (!res.ok) throw new ApiFailure(res.status, data?.code ?? 'HTTP', `${method} ${path}: ${data?.message ?? text.slice(0, 200)}${data?.details ? ' ' + JSON.stringify(data.details) : ''}`, data?.details);
    return data as T;
  }
  get<T = any>(path: string): Promise<T> { return this.call('GET', path); }
  post<T = any>(path: string, body: unknown = {}, headers?: Record<string, string>): Promise<T> { return this.call('POST', path, body, headers); }
  patch<T = any>(path: string, body: unknown): Promise<T> { return this.call('PATCH', path, body); }
  put<T = any>(path: string, body: unknown): Promise<T> { return this.call('PUT', path, body); }
  del(path: string): Promise<unknown> { return this.call('DELETE', path); }
  async upload(purpose: string, bytes: Buffer, fileName: string): Promise<{ id: string }> {
    const form = new FormData(); form.set('purpose', purpose); form.set('file', new Blob([new Uint8Array(bytes)]), fileName);
    return this.call('POST', `files?purpose=${purpose}`, form);
  }
  private take(t: { accessToken: string; refreshToken: string }): this { this.token = t.accessToken; this.refreshToken = t.refreshToken; return this; }
  async register(input: { fullName: string; email?: string; phone?: string; password: string; asCustomer?: boolean }): Promise<this> { return this.take(await this.post('auth/register', input)); }
  async login(identifier: string, password: string): Promise<this> { return this.take(await this.post('auth/login', { identifier, password })); }
}
export const idempotent = (): Record<string, string> => ({ 'Idempotency-Key': randomUUID() });
