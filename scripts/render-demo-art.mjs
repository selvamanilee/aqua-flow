// Renders the drawings that the demo catalogue uses where it has no photograph. Run it after changing packages/ui/src/art.ts.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ART } from '../packages/ui/src/art.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = new URL('../apps/api/assets/demo/', import.meta.url); mkdirSync(out, { recursive: true });
const browser = await chromium.launch(); const page = await browser.newPage();
for (const [name, body] of Object.entries(ART).filter(([name]) => ['can', 'pump', 'stand'].includes(name))) {
  const data = await page.evaluate(async (svg) => {
    const img = new Image(); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = 800; c.getContext('2d').drawImage(img, 0, 0, 800, 800); return c.toDataURL('image/webp', 0.88).split(',')[1];
  }, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="800" height="800">${body}</svg>`);
  writeFileSync(new URL(`${name}.webp`, out), Buffer.from(data, 'base64'));
}
await browser.close(); console.log(`Rendered 3 images`);
