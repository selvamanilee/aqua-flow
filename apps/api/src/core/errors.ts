import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { InvalidTransitionError } from '@aquaflow/shared';
import { ZodError } from 'zod';
import { currentCtx } from './context';

export class DomainError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) { super(message); }
}
export const badRequest = (code: string, message: string, details?: unknown) => new DomainError(400, code, message, details);
export const unauthenticated = (message = 'Sign in to continue') => new DomainError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message = 'You do not have access to this action') => new DomainError(403, 'FORBIDDEN', message);
export const notFound = (what = 'Record') => new DomainError(404, 'NOT_FOUND', `${what} was not found`);
export const conflict = (code: string, message: string, details?: unknown) => new DomainError(409, code, message, details);
export const unprocessable = (code: string, message: string, details?: unknown) => new DomainError(422, code, message, details);
export function found<T>(value: T | null | undefined, what?: string): T {
  if (value === null || value === undefined) throw notFound(what);
  return value;
}

function normalise(error: any): { status: number; code: string; message: string; details?: unknown } {
  if (error instanceof DomainError) return error;
  if (error instanceof InvalidTransitionError) return { status: 409, code: 'INVALID_STATUS', message: error.message, details: { from: error.from, to: error.to } };
  if (error instanceof ZodError) return { status: 400, code: 'VALIDATION_FAILED', message: 'Check the highlighted fields', details: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
  if (error instanceof HttpException) {
    const status = error.getStatus();
    const code = ({ 400: 'BAD_REQUEST', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 413: 'FILE_TOO_LARGE', 429: 'RATE_LIMITED' } as Record<number, string>)[status] ?? 'HTTP_ERROR';
    return { status, code, message: status === 429 ? 'Too many requests. Wait a moment and try again.' : status === 404 ? 'This address does not exist' : error.message };
  }
  if (error?.type === 'entity.parse.failed') return { status: 400, code: 'BAD_REQUEST', message: 'The request body is not valid JSON' };
  if (error?.type === 'entity.too.large') return { status: 413, code: 'FILE_TOO_LARGE', message: 'The request is too large' };
  if (error?.code === 'P2002') return { status: 409, code: 'ALREADY_EXISTS', message: 'A record with these details already exists' };
  if (error?.code === 'P2025') return { status: 404, code: 'NOT_FOUND', message: 'Record was not found' };
  if (error?.code === 'P2003') return { status: 409, code: 'IN_USE', message: 'This record is linked to other records' };
  if (error?.code === 'P2034') return { status: 409, code: 'BUSY', message: 'Someone else changed this at the same time. Try again.' };
  const text = String(error?.message ?? '');
  if (/immutable/.test(text)) return { status: 409, code: 'IMMUTABLE', message: 'This record cannot be changed' };
  if (/violates check constraint|23514/.test(text)) return { status: 409, code: 'RULE_VIOLATION', message: 'This change would break a business rule' };
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Something went wrong on our side. Try again in a moment.' };
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Error');
  catch(error: any, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, code, message, details } = normalise(error);
    if (status >= 500) this.log.error(error?.stack ?? String(error), { requestId: currentCtx()?.requestId } as any);
    if (res.headersSent) return;
    res.status(status).json({ statusCode: status, code, message, details, requestId: currentCtx()?.requestId, timestamp: new Date().toISOString() });
  }
}
