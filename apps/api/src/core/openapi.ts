import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface SchemaField { name: string; type: string; list: boolean; optional: boolean; attributes: string; column: string; kind: 'scalar' | 'enum' | 'relation' }
export interface SchemaModel { name: string; table: string; file: string; fields: SchemaField[]; indexes: string[] }
const SCHEMA_DIR = join(__dirname, '../../prisma/schema');

/** Reads the Prisma schema that ships with the API. The generated client no longer carries nullability or indexes. */
export function readSchema(dir = SCHEMA_DIR): { models: SchemaModel[]; enums: Record<string, string[]> } {
  const models: SchemaModel[] = []; const enums: Record<string, string[]> = {};
  if (!existsSync(dir)) return { models, enums };
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.prisma')).sort()) {
    for (const [, kind, name, body] of readFileSync(join(dir, file), 'utf8').matchAll(/^(model|enum) (\w+) \{\n([\s\S]*?)^\}/gm)) {
      const lines = body.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
      if (kind === 'enum') { enums[name] = lines.filter((l) => !l.startsWith('@@')).map((l) => l.split(/\s/)[0]); continue; }
      const fields = lines.filter((l) => !l.startsWith('@@')).map((l): SchemaField => {
        const [, field, type, suffix, attributes] = /^(\w+)\s+(\w+)(\[\]|\?)?\s*(.*)$/.exec(l)!;
        return { name: field, type, list: suffix === '[]', optional: suffix === '?', attributes, column: /@map\("(\w+)"\)/.exec(attributes)?.[1] ?? field, kind: 'scalar' };
      });
      models.push({ name, file, table: /@@map\("(\w+)"\)/.exec(body)?.[1] ?? name, fields, indexes: lines.filter((l) => /^@@(index|unique)/.test(l)) });
    }
  }
  const names = new Set(models.map((m) => m.name));
  for (const f of models.flatMap((m) => m.fields)) f.kind = names.has(f.type) ? 'relation' : enums[f.type] ? 'enum' : 'scalar';
  return { models, enums };
}

const SECRET = new Set(['passwordHash', 'accountNumberEnc', 'tokenHash', 'codeHash']);
const TYPES: Record<string, object> = { String: { type: 'string' }, Int: { type: 'integer' }, Boolean: { type: 'boolean' }, DateTime: { type: 'string', format: 'date-time' }, Decimal: { type: 'string', description: 'Decimal amount', example: '123.45' }, Json: { type: 'object', additionalProperties: true }, BigInt: { type: 'integer' } };

/** Response schemas come straight from the data model, so documentation and database cannot drift apart. */
export function modelSchemas(): Record<string, any> {
  const out: Record<string, any> = { Error: { type: 'object', required: ['statusCode', 'code', 'message', 'requestId', 'timestamp'], properties: { statusCode: { type: 'integer', example: 409 }, code: { type: 'string', example: 'OUT_OF_STOCK' }, message: { type: 'string' }, details: { description: 'Field errors as [{ path, message }] or extra facts' }, requestId: { type: 'string' }, timestamp: { type: 'string', format: 'date-time' } } } };
  const { models, enums } = readSchema();
  for (const m of models) {
    const properties: Record<string, any> = {};
    for (const f of m.fields) {
      if (SECRET.has(f.name) || f.kind === 'relation') continue;
      const base = f.kind === 'enum' ? { type: 'string', enum: enums[f.type] } : (TYPES[f.type] ?? { type: 'string' });
      properties[f.name] = { ...(f.list ? { type: 'array', items: base } : base), ...(f.optional && { nullable: true }) };
    }
    out[m.name] = { type: 'object', properties };
  }
  return out;
}
