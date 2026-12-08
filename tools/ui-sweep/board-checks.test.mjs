// node --test tools/ui-sweep/*.test.mjs — die Brett-Prüfung schlägt bei einem künstlichen Versatz an und bleibt sonst still.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boardChecks, BOARD_KINDS } from './board-checks.mjs';

function chrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const root = path.join(os.homedir(), '.cache/ms-playwright');
  for (const d of fs.existsSync(root) ? fs.readdirSync(root).filter(x => /^chromium-\d+$/.test(x)).sort().reverse() : [])
    for (const sub of ['chrome-linux64', 'chrome-linux']) { const f = path.join(root, d, sub, 'chrome'); if (fs.existsSync(f)) return f; }
  return null;
}
const pw = await import('playwright-core').catch(() => null);
const skip = !pw || !chrome() ? 'kein playwright-core/Chromium' : false;

// Nachbau: Hülle 400 px (durch 8 teilbar!), „chessground" rundet das Brett auf Vielfache von 8 ab; Rahmen auf h1.
// `fits` = der Rahmen rechnet gegen das gezeichnete Brett, sonst gegen die Hülle (der Fehler vor 1.120.2).
const html = fits => `<!DOCTYPE html><body style="margin:0"><app-puzzle-board style="display:block;width:400px">
  <div class="w" style="position:relative"><div class="cg-wrap" style="aspect-ratio:1"><cg-container style="display:block"><cg-board style="display:block;width:100%;height:100%"></cg-board></cg-container></div>
  <div class="o" style="position:absolute;top:0;left:0;pointer-events:none;width:100%;height:100%"><div class="current-piece-overlay" style="position:absolute;left:87.5%;top:87.5%;width:12.5%;height:12.5%"></div></div></div>
</app-puzzle-board><script>{const w=document.querySelector('.cg-wrap'),c=document.querySelector('cg-container'),o=document.querySelector('.o');
const fit=()=>{const s=Math.floor(w.getBoundingClientRect().width/8)*8+'px';c.style.width=c.style.height=s;if(${fits})o.style.width=o.style.height=s};fit();new ResizeObserver(fit).observe(w)}</script>`;

test('Rahmen gegen die Hülle → Befund (nur in der verengten Messung), gegen das Brett → keiner', { skip }, async () => {
  const browser = await pw.chromium.launch({ executablePath: chrome(), args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    for (const fits of [true, false]) {
      await page.setContent(html(fits));
      const r = await page.evaluate(boardChecks, {});
      assert.equal(r.boards, 1);
      assert.ok(r.marks >= 4);
      assert.equal(r.findings.length, fits ? 0 : 1, JSON.stringify(r.findings));
      if (!fits) { assert.ok(BOARD_KINDS[r.findings[0].kind]); assert.match(r.findings[0].detail, /current-piece-overlay: Versatz x 6\.13 y 6\.13/); }
      assert.equal(await page.evaluate(() => document.querySelector('app-puzzle-board').getAttribute('style').replace(/\s/g, '')), 'display:block;width:400px;', 'Breite wieder wie zuvor');
    }
  } finally { await browser.close(); }
});
