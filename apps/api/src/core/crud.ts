import { Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Type } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { Permission } from '@aquaflow/types';
import type { ListQuery } from '@aquaflow/validation';
import { AuditService } from './audit.service';
import { CacheService, CacheTag } from './cache.service';
import { tenantId } from './auth.guard';
import { ctx } from './context';
import { Db, inTx, Prisma, Tx } from './db';
import { found } from './errors';
import { Filter, IdParam, Input, Route } from './http';
import { ListOptions, paginate } from './list';

export interface CrudOptions<S extends z.ZodObject> {
  path: string; tag: string; model: Prisma.ModelName; label: string; read: Permission[]; write: Permission[]; schema: S; list: ListOptions; tenant?: boolean; cacheTag?: CacheTag;
  /** Turns validated input into columns (dates, references that must belong to the tenant, ...). */
  prepare?: (tx: Tx, input: any, id?: string) => Promise<any>;
  /** Reference data is normally deactivated, not deleted. */
  removable?: boolean;
}
const delegateOf = (client: any, model: string) => client[model[0].toLowerCase() + model.slice(1)];

/** Cross-field rules must hold for the record as it will be stored, not only for the fields that were sent. */
function checkMerged(schema: z.ZodObject, before: any, input: any): void {
  const plain = (value: any) => (value instanceof Date ? (value.getTime() % 86_400_000 ? value.toISOString() : value.toISOString().slice(0, 10)) : Prisma.Decimal.isDecimal(value) ? value.toString() : value);
  const merged = Object.fromEntries(Object.keys(schema.shape).map((k) => [k, k in input ? input[k] : plain(before[k])]).filter(([, value]) => value !== null && value !== undefined));
  const issues = schema.safeParse(merged).error?.issues.filter((i) => i.code === 'custom');
  if (issues?.length) throw new z.ZodError(issues);
}

/** Tenant-scoped maintenance of supporting records. Anything with a workflow has its own service instead. */
export function crudController<S extends z.ZodObject>(o: CrudOptions<S>): Type<unknown> {
  // Zod refuses partial() on a schema with cross-field rules; those are checked on the merged record below.
  const update = z.object(o.schema.shape).partial();
  const scoped = o.tenant !== false;

  @ApiTags(o.tag)
  @Controller(o.path)
  class GeneratedController {
    constructor(private readonly db: Db, private readonly audit: AuditService, private readonly cache: CacheService) {}

    @Get() @Route({ summary: `List ${o.label}s`, can: [...new Set([...o.read, ...o.write])], paged: true, returns: o.model })
    list(@Filter() q: ListQuery) { return paginate(delegateOf(this.db, o.model), q, o.list); }

    @Get(':id') @IdParam() @Route({ summary: `Get one ${o.label}`, can: [...new Set([...o.read, ...o.write])], returns: o.model })
    async get(@Param('id', ParseUUIDPipe) id: string) { return found(await delegateOf(this.db, o.model).findUnique({ where: { id }, ...(o.list.include && { include: o.list.include }) }), o.label); }

    @Post() @Route({ summary: `Create a ${o.label}`, can: o.write, body: o.schema, returns: o.model })
    async create(@Input() input: any) {
      return inTx(this.db, async (tx) => {
        const data = o.prepare ? await o.prepare(tx, input) : input;
        const row = await delegateOf(tx, o.model).create({ data: { ...data, ...(scoped && { tenantId: tenantId() }) } });
        await this.after(tx, 'create', row.id, undefined, row);
        return row;
      });
    }
    @Patch(':id') @IdParam() @Route({ summary: `Update a ${o.label}`, can: o.write, body: update, returns: o.model })
    async update(@Param('id', ParseUUIDPipe) id: string, @Input() input: any) {
      return inTx(this.db, async (tx) => {
        const before = found(await delegateOf(tx, o.model).findUnique({ where: { id } }), o.label);
        checkMerged(o.schema, before, input);
        const row = await delegateOf(tx, o.model).update({ where: { id }, data: o.prepare ? await o.prepare(tx, input, id) : input });
        await this.after(tx, 'update', id, before, row);
        return row;
      });
    }
    @Delete(':id') @IdParam() @Route({ summary: o.removable ? `Delete a ${o.label}` : `Deactivate a ${o.label}`, can: o.write, status: 204 })
    async remove(@Param('id', ParseUUIDPipe) id: string) {
      await inTx(this.db, async (tx) => {
        const before = found(await delegateOf(tx, o.model).findUnique({ where: { id } }), o.label);
        if (o.removable) await delegateOf(tx, o.model).delete({ where: { id } }); else await delegateOf(tx, o.model).update({ where: { id }, data: { active: false } });
        await this.after(tx, o.removable ? 'delete' : 'deactivate', id, before, undefined);
      });
    }
    private async after(tx: Tx, action: string, id: string, before: any, after: any): Promise<void> {
      await this.audit.record(tx, `${o.model}.${action}`, o.model, id, { before, after, tenantId: before?.tenantId ?? after?.tenantId ?? ctx().tenantId });
      if (o.cacheTag) await this.cache.invalidate(tx, o.cacheTag);
    }
  }
  Object.defineProperty(GeneratedController, 'name', { value: `${o.model}Controller` });
  return GeneratedController;
}
export const day = (d: string): Date => new Date(`${d}T00:00:00.000Z`);
export const optionalDay = (d: string | null | undefined): Date | null | undefined => (d ? day(d) : d === null ? null : undefined);
