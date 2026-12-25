import type { ApiErrorBody, ApiScope, AuthTokens, Page, SessionInfo } from '@aquaflow/types';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown, readonly requestId?: string) { super(message); this.name = 'ApiError'; }
  get offline(): boolean { return this.status === 0; }
  /** Worth trying again later: no network, too many requests, or a failing server. */
  get temporary(): boolean { return this.status === 0 || this.status === 429 || this.status >= 500; }
}
/** Refresh tokens live in an HttpOnly cookie on the web and in secure storage on mobile; access tokens stay in memory. */
export interface TokenStore { getRefreshToken(): Promise<string | null>; setRefreshToken(token: string | null): Promise<void> }
/** A file on a phone. Expo's fetch reads its bytes; it refuses the older `{ uri }` form of React Native. */
export interface NativeFile { readonly name: string; readonly type: string; bytes(): Promise<Uint8Array> }
export interface ClientOptions { baseUrl: string; scope: ApiScope; tokenStore?: TokenStore; fetch?: typeof fetch; timeoutMs?: number; onSessionExpired?: () => void }
export type Query = Record<string, string | number | boolean | null | undefined>;
export interface RequestOptions { query?: Query; body?: unknown; idempotencyKey?: string; signal?: AbortSignal; anonymous?: boolean; headers?: Record<string, string> }

export const newIdempotencyKey = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
export const toQuery = (query?: Query): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export class AquaClient {
  private accessToken: string | null = null;
  private expiresAt = 0;
  private refreshing: Promise<boolean> | null = null;
  tenantId: string | null = null;
  readonly scope: ApiScope;
  constructor(private readonly options: ClientOptions) { this.scope = options.scope; }

  get baseUrl(): string { return this.options.baseUrl.replace(/\/$/, ''); }
  get authenticated(): boolean { return this.accessToken !== null; }

  get<T>(path: string, query?: Query, options: RequestOptions = {}): Promise<T> { return this.request<T>('GET', path, { ...options, query }); }
  list<T>(path: string, query?: Query): Promise<Page<T>> { return this.get<Page<T>>(path, query); }
  post<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> { return this.request<T>('POST', path, { ...options, body }); }
  patch<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> { return this.request<T>('PATCH', path, { ...options, body }); }
  put<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> { return this.request<T>('PUT', path, { ...options, body }); }
  delete<T>(path: string, options: RequestOptions = {}): Promise<T> { return this.request<T>('DELETE', path, options); }

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    // Mutations always carry a key, reused when the request is replayed after a token refresh.
    const idempotencyKey = options.idempotencyKey ?? (method === 'POST' ? newIdempotencyKey() : undefined);
    if (!options.anonymous && this.accessToken && Date.now() > this.expiresAt - 15_000) await this.refresh();
    let response = await this.send(method, path, options, idempotencyKey);
    if (response.status === 401 && !options.anonymous && (await this.refresh())) response = await this.send(method, path, options, idempotencyKey);
    if (response.ok) {
      if (response.status === 204) return undefined as T;
      const type = response.headers.get('content-type') ?? '';
      return (type.includes('json') ? await response.json() : await response.text()) as T;
    }
    const body = (await response.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError(response.status, body?.code ?? 'HTTP_ERROR', body?.message ?? `Request failed (${response.status})`, body?.details, body?.requestId);
  }

  async download(path: string, query?: Query): Promise<Blob> {
    if (this.accessToken && Date.now() > this.expiresAt - 15_000) await this.refresh();
    const response = await this.send('GET', path, { query });
    if (!response.ok) throw new ApiError(response.status, 'DOWNLOAD_FAILED', 'The file could not be downloaded');
    return response.blob();
  }

  /** Uploads through the API's file endpoint and returns the stored file reference. */
  async upload(file: Blob | NativeFile, purpose: string, name?: string, idempotencyKey?: string): Promise<{ id: string; key: string; fileName: string }> {
    const form = new FormData();
    form.append('purpose', purpose);
    if (file instanceof Blob) form.append('file', file, name ?? 'upload'); else form.append('file', file as unknown as Blob);
    return this.request('POST', '/files', { body: form, idempotencyKey });
  }

  async login(identifier: string, password: string): Promise<SessionInfo> { await this.accept(await this.request<AuthTokens>('POST', '/auth/login', { body: { identifier, password }, anonymous: true })); return this.session(); }
  async register(input: { fullName: string; email?: string; phone?: string; password: string; asCustomer?: boolean }): Promise<SessionInfo> { await this.accept(await this.request<AuthTokens>('POST', '/auth/register', { body: input, anonymous: true })); return this.session(); }
  session(): Promise<SessionInfo> { return this.get<SessionInfo>('/auth/me'); }
  /** Restores a session from the stored refresh token. */
  async restore(): Promise<SessionInfo | null> { return (await this.refresh()) ? this.session() : null; }
  async logout(): Promise<void> {
    const refreshToken = await this.options.tokenStore?.getRefreshToken();
    try { await this.request('POST', '/auth/logout', { body: { refreshToken: refreshToken ?? undefined }, anonymous: true }); } finally { await this.reset(); }
  }
  getAccessToken(): string | null { return this.accessToken; }

  private async reset(): Promise<void> { this.accessToken = null; this.expiresAt = 0; this.tenantId = null; await this.options.tokenStore?.setRefreshToken(null); }
  /** The old refresh token is already spent, so the new one must be stored before anything else happens. */
  private async accept(tokens: AuthTokens): Promise<void> {
    this.accessToken = tokens.accessToken; this.expiresAt = Date.now() + tokens.expiresIn * 1000;
    await this.options.tokenStore?.setRefreshToken(tokens.refreshToken);
  }
  /** Single-flight: refresh tokens rotate, so two parallel refreshes would look like token theft. */
  private refresh(): Promise<boolean> {
    return (this.refreshing ??= (async () => {
      const refreshToken = this.options.tokenStore ? await this.options.tokenStore.getRefreshToken() : undefined;
      if (this.options.tokenStore && !refreshToken) return false;
      const response = await this.send('POST', '/auth/refresh', { body: { refreshToken: refreshToken ?? undefined }, anonymous: true });
      if (response.ok) { await this.accept((await response.json()) as AuthTokens); return true; }
      if (response.status === 401) { const had = this.accessToken !== null; await this.reset(); if (had) this.options.onSessionExpired?.(); return false; }
      // A busy or failing server says nothing about the session. Only a 401 may end it.
      throw new ApiError(response.status, 'SESSION_UNAVAILABLE', 'The server could not confirm your session. Try again in a moment.');
    })().finally(() => { this.refreshing = null; }));
  }
  private async send(method: string, path: string, options: RequestOptions, idempotencyKey?: string): Promise<Response> {
    const form = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const headers: Record<string, string> = { Accept: 'application/json', 'X-Aqua-Scope': this.scope, 'X-Requested-With': 'aquaflow', ...options.headers };
    if (options.body !== undefined && !form) headers['Content-Type'] = 'application/json';
    if (!options.anonymous && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    if (this.tenantId) headers['X-Tenant-Id'] = this.tenantId;
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    if (this.options.tokenStore) headers['X-Token-Transport'] = 'body';
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), this.options.timeoutMs ?? 30_000);
    options.signal?.addEventListener('abort', () => timeout.abort());
    try {
      return await (this.options.fetch ?? fetch)(`${this.baseUrl}/api/v1${path}${toQuery(options.query)}`, {
        method, headers, credentials: 'include', signal: timeout.signal, body: options.body === undefined ? undefined : form ? (options.body as FormData) : JSON.stringify(options.body),
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new ApiError(0, 'NETWORK_UNAVAILABLE', 'AquaFlow could not be reached. Check your connection and try again.');
    } finally { clearTimeout(timer); }
  }
}
