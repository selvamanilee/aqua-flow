/** Draws the app icons from the same kolam that the web apps use. Run: node scripts/render-icons.mjs (needs Playwright with Chromium). */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
const root = join(import.meta.dirname, '..'); const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const source = readFileSync(join(root, 'packages/ui/src/kolam.tsx'), 'utf8'); const code = source.slice(source.indexOf('type Cell'), source.indexOf('export function Kolam('));
const { diamond, kolamPaths } = await import(`data:text/javascript,${encodeURIComponent(ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText)}`);
const cells = diamond(2); const mark = `${cells.map(([x, y]) => `<circle cx="${2 * x + 1}" cy="${2 * y + 1}" r=".34" fill="#f0b43c"/>`).join('')}${kolamPaths(cells).map((d) => `<path d="${d}" fill="none" stroke="#fff" stroke-width=".34" stroke-linejoin="round"/>`).join('')}`;
const icon = (pad, radius) => { const w = 6 + 2 * pad; return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${w} ${w}"><rect x="${-pad}" y="${-pad}" width="${w}" height="${w}" rx="${(w * radius).toFixed(2)}" fill="#123f47"/>${mark}</svg>`; };
for (const app of ['customer-web', 'admin-web', 'vendor-web', 'service-operations-web', 'distribution-web']) writeFileSync(join(root, `apps/${app}/app/icon.svg`), icon(0.9, 0.2));
mkdirSync(join(root, 'apps/customer-web/public'), { recursive: true });
const browser = await chromium.launch(); const page = await browser.newPage();
const shoot = async (file, size, svg) => { await page.setViewportSize({ width: size, height: size }); await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw}</style>${svg}`); mkdirSync(join(root, file, '..'), { recursive: true }); await page.screenshot({ path: join(root, file), omitBackground: true }); };
for (const n of [192, 512]) await shoot(`apps/customer-web/public/icon-${n}.png`, n, icon(1.9, 0));
for (const app of ['delivery-mobile', 'technician-mobile']) { await shoot(`apps/${app}/assets/icon.png`, 1024, icon(1.6, 0)); await shoot(`apps/${app}/assets/adaptive-icon.png`, 1024, icon(3, 0)); await shoot(`apps/${app}/assets/splash.png`, 512, icon(1.2, 0.5)); }
await browser.close();
