import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { env } from './env';

const COST = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const derive = (password: string, salt: Buffer): Promise<Buffer> => new Promise((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, COST, (e, k) => (e ? reject(e) : resolve(k))));

export async function hashPassword(password: string): Promise<string> { const salt = randomBytes(16); return `scrypt$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}`; }
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [, salt = '', hash = ''] = (stored ?? 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAA').split('$'); // same work for unknown users
  const actual = await derive(password, Buffer.from(salt, 'base64'));
  const expected = Buffer.from(hash, 'base64');
  return stored !== null && expected.length === actual.length && timingSafeEqual(expected, actual);
}
export const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
export const hmac = (value: string | Buffer, secret = env().JWT_REFRESH_SECRET): string => createHmac('sha256', secret).update(value).digest('hex');
export const safeEqual = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const randomToken = (): string => randomBytes(32).toString('base64url');
export const randomCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');
/** Handover codes are derived, not stored: only the customer endpoints and this check can compute them. */
export const handoverCode = (kind: 'delivery' | 'service', id: string): string => String(parseInt(hmac(`${kind}:${id}`).slice(0, 12), 16) % 1_000_000).padStart(6, '0');

export function encryptField(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(env().FIELD_ENCRYPTION_KEY, 'hex'), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${data.toString('base64url')}`;
}
export function decryptField(value: string): string {
  const [version, iv, tag, data] = value.split('.');
  if (version !== 'v1') throw new Error('Unknown encryption version');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(env().FIELD_ENCRYPTION_KEY, 'hex'), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
/** Human-readable document number, e.g. ORD-261225-7K2QXM4R. Unique indexes back it up. */
export const docNo = (prefix: string): string => `${prefix}-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Array.from(randomBytes(8), (b) => ALPHABET[b % 32]).join('')}`;
