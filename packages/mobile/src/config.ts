/** Set at build time, see eas.json. It is an address, not a secret. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
/** Names, addresses and tokens never travel unencrypted, except to a computer on the developer's desk. */
export const addressIsSafe = (url: string, dev: boolean): boolean => url.startsWith('https://') || (/^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:|\/|$)/.test(url)) || (dev && url.startsWith('http://'));
