import { applyDecorators, createParamDecorator, ExecutionContext, HttpCode, SetMetadata } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiExtension, ApiHeader, ApiOperation, ApiParam, ApiQuery, ApiResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import type { Permission } from '@aquaflow/types';
import { listQuery } from '@aquaflow/validation';

export const META = { can: 'aq:can', public: 'aq:public', body: 'aq:body', query: 'aq:query', idempotent: 'aq:idempotent' };
export interface RouteOptions {
  summary: string;
  /** Any one of these permissions grants access. Omit for "any signed-in user". */
  can?: Permission[];
  public?: boolean;
  body?: z.ZodType;
  query?: z.ZodType;
  /** Name of the model returned, or an inline description. */
  returns?: string;
  paged?: boolean;
  status?: number;
  /** POSTs honour Idempotency-Key unless disabled. */
  idempotent?: boolean;
}
const toJsonSchema = (schema: z.ZodType): any => z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'input', unrepresentable: 'any' });

/** Single place where a route declares its access rule, validation and OpenAPI contract. */
export function Route(o: RouteOptions): MethodDecorator {
  const list: any[] = [SetMetadata(META.can, o.can ?? []), SetMetadata(META.public, !!o.public), SetMetadata(META.idempotent, o.idempotent !== false && !o.public)];
  const access = o.public ? 'Public.' : o.can?.length ? `Requires one of: ${o.can.map((c) => `\`${c}\``).join(', ')}.` : 'Requires a signed-in user.';
  list.push(ApiOperation({ summary: o.summary, description: access }), ApiExtension('x-permissions', o.can ?? []));
  if (!o.public) list.push(ApiBearerAuth(), ApiHeader({ name: 'X-Tenant-Id', required: false, description: 'Business account to act for (tenant scope).' }));
  if (o.body) list.push(SetMetadata(META.body, o.body), ApiBody({ schema: toJsonSchema(o.body) }));
  const query = o.query ?? (o.paged ? listQuery : undefined);
  if (query) {
    list.push(SetMetadata(META.query, query));
    const props = toJsonSchema(query).properties ?? {};
    for (const [name, schema] of Object.entries<any>(props)) list.push(ApiQuery({ name, required: false, schema }));
  }
  if (o.status) list.push(HttpCode(o.status));
  const ref = o.returns && /^[A-Z]\w+$/.test(o.returns) ? { $ref: `#/components/schemas/${o.returns}` } : { type: 'object', description: o.returns ?? 'Result' };
  const meta = { type: 'object', properties: Object.fromEntries(['page', 'pageSize', 'total', 'totalPages'].map((k) => [k, { type: 'integer' }])) };
  list.push(ApiResponse({ status: '2XX' as any, description: 'Success', schema: (o.paged ? { type: 'object', properties: { data: { type: 'array', items: ref }, meta } } : ref) as any }));
  const error = { $ref: '#/components/schemas/Error' };
  list.push(ApiResponse({ status: '4XX' as any, description: 'Validation, permission, conflict or business-rule error', schema: error as any }));
  return applyDecorators(...list);
}
/** Documents path parameters for controllers created by the CRUD factory. */
export const IdParam = () => ApiParam({ name: 'id', format: 'uuid', type: String });

const validated = (key: string, pick: (r: Request) => unknown) =>
  createParamDecorator((_: unknown, context: ExecutionContext) => {
    const schema: z.ZodType | undefined = Reflect.getMetadata(key, context.getHandler());
    if (!schema) throw new Error(`Route ${context.getClass().name}.${context.getHandler().name} has no ${key} schema`);
    const request = context.switchToHttp().getRequest<Request>();
    const raw: any = pick(request) ?? {};
    const parsed: any = schema.parse(raw);
    // Zod fills defaults even in partial schemas; on PATCH only the fields that were sent may change.
    return request.method === 'PATCH' && key === META.body ? Object.fromEntries(Object.entries(parsed).filter(([k]) => k in raw)) : parsed;
  })();
export const Input = () => validated(META.body, (r) => r.body);
export const Filter = () => validated(META.query, (r) => r.query);
export type In<T extends z.ZodType> = z.output<T>;
