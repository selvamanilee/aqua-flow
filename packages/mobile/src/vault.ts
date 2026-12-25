import type { TokenStore } from '@aquaflow/api-client';
import { createIndexedDbStore, KeyValueStore } from '@aquaflow/cache';

/** The browser preview, used by the automated tests. Like the web apps it keeps the refresh token in an HttpOnly cookie. */
export const tokenStore: TokenStore | undefined = undefined;
export const createVault = (): KeyValueStore => createIndexedDbStore('aquaflow-mobile');
