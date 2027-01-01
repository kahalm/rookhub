#!/usr/bin/env node
// Alle Symbole einer eigenen Marke aus EINEM quadratischen SVG (docs/ops-eigener-name.md).
//
//   node scripts/branding-icons.mjs <logo.svg> <Zielordner>
//
// Das SVG soll die Fläche ganz füllen (Hintergrund bis zum Rand). Die maskierbaren Symbole verkleinern es auf 80 %, damit
// Android nichts Wichtiges abschneidet; dahinter liegt die Farbe der oberen Mitte. Aufruf aus src/frontend/app (Playwright).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** ICO mit einem PNG darin; jeder Browser seit Windows Vista liest das. */
export function icoFromPng(png, size) {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2);                 // Typ: Symbol
  head.writeUInt16LE(1, 4);                 // ein Bild
  head[6] = head[7] = size >= 256 ? 0 : size;
  head.writeUInt16LE(1, 10);                // Farbebenen
  head.writeUInt16LE(32, 12);               // Bit je Punkt
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}

export async function render(svgFile, outDir) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const svg = readFileSync(svgFile, 'utf8');
  mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const page = await browser.newPage();
    const png = async (size, maskable) => Buffer.from(await page.evaluate(async ([src, px, mask]) => {
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(src);
      await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: px, height: px });
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, px, px);
      if (mask) {
        const [r, green, b] = g.getImageData(px / 2, Math.round(px * 0.03), 1, 1).data;
        g.fillStyle = `rgb(${r} ${green} ${b})`;
        g.fillRect(0, 0, px, px);
        g.drawImage(img, px * 0.1, px * 0.1, px * 0.8, px * 0.8);
      }
      return c.toDataURL('image/png').split(',')[1];
    }, [svg, size, maskable]), 'base64');
    const out = (name, data) => writeFileSync(join(outDir, name), data);
    out('icon.svg', svg);
    out('app-icon.svg', svg);
    out('icon-192.png', await png(192, false));
    out('icon-512.png', await png(512, false));
    out('icon-192-maskable.png', await png(192, true));
    out('icon-512-maskable.png', await png(512, true));
    out('apple-touch-icon.png', await png(180, true));
    out('favicon.ico', icoFromPng(await png(48, false), 48));
  } finally {
    await browser.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [svg, out] = process.argv.slice(2);
  if (!svg || !out) { console.error('Aufruf: node scripts/branding-icons.mjs <logo.svg> <Zielordner>'); process.exit(1); }
  await render(svg, out);
  console.log(`Symbole in ${out}`);
}
