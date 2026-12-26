import { Injectable } from '@nestjs/common';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { hmac, safeEqual } from './crypto';
import { Db } from './db';
import { env } from './env';
import { forbidden, notFound } from './errors';

const URL_TTL_SECONDS = 300;
/** The type is decided by the bytes, never by the name or the header the client sent. SVG and HTML are refused (stored XSS). */
export function sniffMime(b: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf' | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

// Not every S3-compatible provider knows the newer default checksums, so they are only sent where the protocol asks for them.
const connect = (endpoint?: string): S3Client => new S3Client({ region: env().OBJECT_STORAGE_REGION, endpoint, forcePathStyle: true, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED', credentials: { accessKeyId: env().OBJECT_STORAGE_ACCESS_KEY!, secretAccessKey: env().OBJECT_STORAGE_SECRET_KEY! } });

@Injectable()
export class StorageService {
  constructor(private readonly db: Db) {}
  private readonly s3 = env().STORAGE_DRIVER === 's3' ? connect(env().OBJECT_STORAGE_ENDPOINT) : null;
  /** Signs links only and never opens a connection: the host is part of the signature, so it must be the one the browser uses. */
  private readonly signer = this.s3 && env().OBJECT_STORAGE_PUBLIC_ENDPOINT ? connect(env().OBJECT_STORAGE_PUBLIC_ENDPOINT) : this.s3;

  private path(key: string): string {
    const root = resolve(env().STORAGE_LOCAL_DIR);
    const file = resolve(root, key);
    if (!file.startsWith(root + sep)) throw forbidden('Invalid file key');
    return file;
  }
  async put(key: string, body: Buffer, mimeType: string): Promise<void> {
    if (this.s3) { await this.s3.send(new PutObjectCommand({ Bucket: env().OBJECT_STORAGE_BUCKET, Key: key, Body: body, ContentType: mimeType })); return; }
    if (env().STORAGE_DRIVER === 'database') { await this.db.fileContent.create({ data: { key, body: new Uint8Array(body) } }); return; }
    await mkdir(dirname(this.path(key)), { recursive: true });
    await writeFile(this.path(key), body);
  }
  async url(key: string, fileName: string): Promise<string> {
    if (this.signer) return getSignedUrl(this.signer, new GetObjectCommand({ Bucket: env().OBJECT_STORAGE_BUCKET, Key: key, ResponseContentDisposition: `inline; filename="${fileName.replace(/[^\w. -]/g, '_')}"` }), { expiresIn: URL_TTL_SECONDS });
    const expires = Math.floor(Date.now() / 1000) + URL_TTL_SECONDS;
    return `${env().PUBLIC_API_URL}/api/v1/files/raw?key=${encodeURIComponent(key)}&expires=${expires}&signature=${hmac(`${key}:${expires}`)}`;
  }
  async readSigned(key: string, expires: number, signature: string): Promise<Buffer> {
    if (this.s3 || !safeEqual(signature, hmac(`${key}:${expires}`)) || expires * 1000 < Date.now()) throw forbidden('This link has expired');
    if (env().STORAGE_DRIVER !== 'database') return readFile(this.path(key));
    const file = await this.db.fileContent.findUnique({ where: { key } });
    if (!file) throw notFound('File');
    return Buffer.from(file.body);
  }
}
