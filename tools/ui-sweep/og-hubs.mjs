// Vorschaubilder (1200×630) von LeagueHub und ClubHub aus den Vorlagen design/og-<hub>.html neu erzeugen.
// Lauf: `node tools/ui-sweep/og-hubs.mjs` (liegt hier, weil playwright-core hier installiert ist).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cache = path.join(process.env.HOME, '.cache/puppeteer/chrome-headless-shell');
const shell = fs.readdirSync(cache).filter(d => d.startsWith('linux-')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
const browser = await chromium.launch({ executablePath: path.join(cache, shell, 'chrome-headless-shell-linux64/chrome-headless-shell'), args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const hub of ['leaguehub', 'clubhub']) {
  await page.goto(pathToFileURL(path.join(root, `design/og-${hub}.html`)).href);
  const failed = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter(f => f.status !== 'loaded').map(f => `${f.family} ${f.weight}`);
  });
  if (failed.length) throw new Error(`${hub}: Schrift nicht geladen: ${failed.join(', ')}`);
  await page.screenshot({ path: path.join(root, `src/frontend/app/public-${hub}/og-image.png`) });
}
await browser.close();
