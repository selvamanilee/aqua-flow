import { Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { memoryStorage } from 'multer';
import { userId } from '../core/auth.guard';
import { ctx } from '../core/context';
import { sha256 } from '../core/crypto';
import { Db, StoredFile, Tx } from '../core/db';
import { badRequest, found, notFound } from '../core/errors';
import { Route } from '../core/http';
import { sniffMime, StorageService } from '../core/storage.service';

const PURPOSES: Record<string, 'PUBLIC' | 'PRIVATE'> = { PRODUCT_IMAGE: 'PUBLIC', LOGO: 'PUBLIC', KYC: 'PRIVATE', COMPLIANCE: 'PRIVATE', SERVICE_PHOTO: 'PRIVATE', DELIVERY_PROOF: 'PRIVATE', QUALITY: 'PRIVATE', EXPENSE: 'PRIVATE', EVIDENCE: 'PRIVATE', CONTRACT: 'PRIVATE' };
const EXTENSION = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' } as const;

@Injectable()
export class FileService {
  constructor(private readonly db: Db, private readonly storage: StorageService) {}
  async store(file: Express.Multer.File | undefined, purpose: string): Promise<StoredFile> {
    if (!file?.buffer?.length) throw badRequest('FILE_REQUIRED', 'Choose a file to upload');
    const visibility = PURPOSES[purpose];
    if (!visibility) throw badRequest('PURPOSE_UNKNOWN', 'The upload purpose is not valid');
    const mimeType = sniffMime(file.buffer);
    if (!mimeType || (visibility === 'PUBLIC' && mimeType === 'application/pdf')) throw badRequest('FILE_TYPE', visibility === 'PUBLIC' ? 'Upload a PNG, JPEG or WebP image' : 'Upload a PDF, PNG, JPEG or WebP file');
    const c = ctx();
    const id = randomUUID();
    const key = `${c.tenantId ? `tenants/${c.tenantId}` : `users/${userId()}`}/${purpose.toLowerCase()}/${id}.${EXTENSION[mimeType]}`;
    await this.storage.put(key, file.buffer, mimeType);
    return this.db.storedFile.create({ data: { id, key, ownerId: userId(), tenantId: c.tenantId, fileName: file.originalname.replace(/[^\w. -]/g, '_').slice(-120), mimeType, sizeBytes: file.size, sha256: sha256(file.buffer), purpose, visibility } });
  }
  /** A file may be attached to a record only by its uploader or their business. */
  async assertUsable(tx: Tx, fileId: string | null | undefined): Promise<void> {
    if (!fileId) return;
    const c = ctx();
    const file = await tx.storedFile.findUnique({ where: { id: fileId } });
    if (!file || !(file.ownerId === c.userId || (c.tenantId && file.tenantId === c.tenantId))) throw badRequest('FILE_NOT_FOUND', 'Upload the file again');
  }
  async open(id: string): Promise<{ url: string; fileName: string; mimeType: string }> {
    const file = found(await this.db.storedFile.findUnique({ where: { id } }), 'File');
    if (file.visibility !== 'PUBLIC' && !(await this.mayRead(file))) throw notFound('File');
    return { url: await this.storage.url(file.key, file.fileName), fileName: file.fileName, mimeType: file.mimeType };
  }
  private async mayRead(file: StoredFile): Promise<boolean> {
    const c = ctx();
    if (!c.userId) return false;
    if (file.ownerId === c.userId) return true;
    if (c.mode === 'platform') {
      const needs: Record<string, string> = { KYC: 'vendors.review', COMPLIANCE: 'compliance.read', SERVICE_PHOTO: 'services.read', DELIVERY_PROOF: 'deliveries.read', QUALITY: 'quality.read', EXPENSE: 'finance.read', EVIDENCE: 'support.manage', CONTRACT: 'finance.read' };
      return c.permissions.has(needs[file.purpose]);
    }
    if (c.mode === 'tenant' && file.tenantId && file.tenantId === c.tenantId) return ![...c.permissions].every((p) => p.endsWith('.execute') || p === 'support.create');
    if (c.mode === 'customer' && c.customerId) {
      if (await this.db.servicePhoto.count({ where: { fileId: file.id, ticket: { booking: { customerId: c.customerId } } } })) return true;
      if (await this.db.deliveryProof.count({ where: { fileId: file.id, assignment: { vendorOrder: { order: { customerId: c.customerId } } } } })) return true;
    }
    return false;
  }
}

@ApiTags('Files') @Controller('files')
export class FilesController {
  constructor(private readonly files: FileService, private readonly storage: StorageService, private readonly db: Db) {}
  @Post() @ApiConsumes('multipart/form-data') @Route({ summary: 'Upload a PDF or image (max 10 MB)', returns: 'StoredFile' })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  async upload(@UploadedFile() file: Express.Multer.File, @Req() req: Request) { const f = await this.files.store(file, String(req.body?.purpose ?? '')); return { id: f.id, key: f.key, fileName: f.fileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes }; }
  @Get('raw') @Route({ summary: 'Read a file through a signed link (local storage only)', public: true })
  async raw(@Query('key') key: string, @Query('expires') expires: string, @Query('signature') signature: string, @Res() res: Response) {
    const body = await this.storage.readSigned(String(key), Number(expires), String(signature));
    res.set({ 'Content-Type': sniffMime(body) ?? 'application/octet-stream', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'private, max-age=300' }).send(body);
  }
  @Get(':id/public') @Route({ summary: 'Redirect to a public image', public: true })
  async publicFile(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const file = await this.db.storedFile.findFirst({ where: { id, visibility: 'PUBLIC' } });
    if (!file) throw notFound('File');
    res.set({ 'Cache-Control': 'public, max-age=240', 'Cross-Origin-Resource-Policy': 'cross-origin' }).redirect(302, await this.storage.url(file.key, file.fileName));
  }
  @Get(':id/url') @Route({ summary: 'Get a short-lived link to a file I may read' })
  url(@Param('id', ParseUUIDPipe) id: string) { return this.files.open(id); }
}
