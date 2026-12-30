// node --test tools/ui-sweep/*.test.mjs — „ganze Kachel klickbar“ schlägt an, wo die Fläche fehlt, und bleibt sonst still.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tileChecks, TILE_KINDS } from './checks.mjs';

function chrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const root = path.join(os.homedir(), '.cache/ms-playwright');
  for (const d of fs.existsSync(root) ? fs.readdirSync(root).filter(x => /^chromium-\d+$/.test(x)).sort().reverse() : [])
    for (const sub of ['chrome-linux64', 'chrome-linux']) { const f = path.join(root, d, sub, 'chrome'); if (fs.existsSync(f)) return f; }
  return null;
}
const pw = await import('playwright-core').catch(() => null);
const skip = !pw || !chrome() ? 'kein playwright-core/Chromium' : false;

const AREA = `.rh-tile{contain:layout;width:300px;height:160px;margin:20px}.rh-tile-target::after{content:'';position:fixed;inset:0;z-index:1}
  .rh-tile .side{position:relative;z-index:2}`;
const tile = (inner = '') => `<div class="rh-tile"><p>Text</p><a class="rh-tile-target" href="#x">Öffnen</a>${inner}</div>`;
const page = (css, body) => `<!DOCTYPE html><style>body{margin:0}${css}</style>${body}`;

test('Trefferflächen der Kacheln', { skip }, async () => {
  const browser = await pw.chromium.launch({ executablePath: chrome(), args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage({ viewport: { width: 400, height: 600 } });
    const run = async html => { await p.setContent(html); return p.evaluate(tileChecks, {}); };

    let r = await run(page(AREA, tile('<button class="side" style="width:200px;height:60px">⋮</button>')));
    assert.deepEqual([r.tiles, r.findings], [1, []], 'Fläche + Nebenelement darüber');

    r = await run(page('.rh-tile{width:300px;height:160px}', tile()));
    assert.equal(r.findings.length, 1, 'nur der Link ist klickbar');
    assert.ok(TILE_KINDS[r.findings[0].kind]);
    assert.match(r.findings[0].detail, /„Öffnen“: \d+ von 26 Punkten nicht klickbar/);

    r = await run(page(AREA, tile('<div style="position:absolute;inset:0;z-index:5"></div>')));
    assert.equal(r.findings.length, 1, 'bloßer Inhalt liegt über der Fläche');

    r = await run(page(AREA, tile().replace('<a class="rh-tile-target"', '<a aria-disabled="true" class="rh-tile-target"')));
    assert.equal(r.tiles, 0, 'gesperrtes Hauptziel: Kachel zählt nicht');

    // Feste Leiste über der Kachel ist kein Befund, eine nicht feste schon.
    const bar = pos => `<div style="position:${pos};top:0;left:0;right:0;height:600px;z-index:9">Leiste</div>`;
    assert.deepEqual((await run(page(AREA, tile() + bar('fixed')))).findings, []);
    assert.equal((await run(page(AREA, tile() + bar('absolute')))).findings.length, 1);

    // Offenes Menü: die Kachel der Seite wird ohne, die Kachel im Overlay mit ihm geprüft; danach steht alles wie zuvor.
    r = await run(page(AREA + '.cdk-overlay-container{position:fixed;inset:0;z-index:99;background:#fff8}',
      '<div style="height:900px"></div>' + tile() + '<div style="height:900px"></div><div class="cdk-overlay-container">' + tile() + '</div>'));
    assert.deepEqual([r.tiles, r.findings], [2, []]);
    assert.deepEqual(await p.evaluate(() => [scrollY, document.querySelector('.cdk-overlay-container').style.display]), [0, '']);
  } finally { await browser.close(); }
});
