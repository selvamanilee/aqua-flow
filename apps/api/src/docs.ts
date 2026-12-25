import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createApp, openApi } from './bootstrap';

async function main(): Promise<void> {
  const root = resolve(__dirname, '../../..');
  const app = await createApp({ logger: false });
  const write = (file: string, text: string) => { const path = join(root, 'docs', file); mkdirSync(resolve(path, '..'), { recursive: true }); writeFileSync(path, text); console.log(`docs/${file}`); };
  write('api/openapi.json', JSON.stringify(openApi(app), null, 1) + '\n');
  await app.close();
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
