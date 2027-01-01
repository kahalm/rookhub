// node --test tools/ui-sweep  — Warten vor dem Foto (waitShellReady): bereit, Ablauf mit „noch geladen“, echte Schlüssel.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { networkChanged, pageChecks, waitShellReady, stripYs, FOLD } from './checks.mjs';

function chrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const root = path.join(os.homedir(), '.cache/ms-playwright');
  for (const d of fs.existsSync(root) ? fs.readdirSync(root).filter(x => /^chromium-\d+$/.test(x)).sort().reverse() : [])
    for (const sub of ['chrome-linux64', 'chrome-linux']) { const f = path.join(root, d, sub, 'chrome'); if (fs.existsSync(f)) return f; }
  return null;
}
const pw = await import('playwright-core').catch(() => null);
const skip = !pw || !chrome() ? 'kein playwright-core/Chromium' : false;

/** Gestellte Uhr + Probe: liefert der Reihe nach die Zustände aus `seq` (der letzte bleibt stehen). */
function fake(seq) {
  let t = 0; let i = 0;
  return {
    probe: async () => seq[Math.min(i++, seq.length - 1)],
    opts: { maxMs: 1000, intervalMs: 200, sleep: async ms => { t += ms; }, now: () => t },
  };
}
const EMPTY = { keys: ['nav.help', 'legal.privacy.link'], outlet: true, routed: false };
const DONE = { keys: [], outlet: true, routed: true };

test('wartet, bis Hülle übersetzt und Seite da ist', async () => {
  const f = fake([EMPTY, EMPTY, { keys: [], outlet: true, routed: false }, DONE]);
  const r = await waitShellReady(f.probe, f.opts);
  assert.equal(r.ready, true);
  assert.equal(r.waitedMs, 600);
});

test('sofort bereit ohne Warten; Seite ohne router-outlet gilt als bereit', async () => {
  assert.equal((await waitShellReady(fake([DONE]).probe, fake([DONE]).opts)).waitedMs, 0);
  const f = fake([{ keys: [], outlet: false, routed: false }]);
  assert.equal((await waitShellReady(f.probe, f.opts)).ready, true);
});

test('Obergrenze: leere Seite → loading („noch geladen“), mit Grund', async () => {
  const f = fake([EMPTY]);
  const r = await waitShellReady(f.probe, f.opts);
  assert.equal(r.ready, false);
  assert.equal(r.loading, true);
  assert.equal(r.waitedMs, 1000);
  assert.match(r.detail, /nav\.help/);
  assert.match(r.detail, /router-outlet/);
});

test('Obergrenze: Seite steht, nur Schlüssel in der Hülle → kein loading (echter i18n-Befund)', async () => {
  const f = fake([{ keys: ['nav.gibtsnicht'], outlet: true, routed: true }]);
  const r = await waitShellReady(f.probe, f.opts);
  assert.equal(r.ready, false);
  assert.equal(r.loading, false);
});

test('Probe wirft (Navigation) → weiter versuchen, am Ende loading', async () => {
  let t = 0;
  const r = await waitShellReady(async () => { throw new Error('Execution context was destroyed'); },
    { maxMs: 400, intervalMs: 200, sleep: async ms => { t += ms; }, now: () => t });
  assert.equal(r.loading, true);
  assert.match(r.detail, /nicht prüfbar/);
});

test('networkChanged: nur der Netzwechsel des Rechners löst eine neue Aufnahme aus, kein Serverfehler', () => {
  assert.equal(networkChanged([{ console: [], failedRequests: ['GET /chunk-A.js — net::ERR_NETWORK_CHANGED'] }]), true);
  assert.equal(networkChanged([{ console: ['Failed to load resource: net::ERR_NETWORK_CHANGED'] }]), true);
  assert.equal(networkChanged([{ error: 'page.goto: net::ERR_NETWORK_CHANGED at https://example.test/' }]), true);
  assert.equal(networkChanged([{ console: ['500 (Internal Server Error)'], failedRequests: ['GET /api/x → 500', 'GET /api/y — net::ERR_ABORTED'] }]), false);
});

test('pageChecks im Browser: Schlüssel in Attributen, überstehende Kante im Text', { skip }, async () => {
  const browser = await pw.chromium.launch({ executablePath: chrome(), args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 600 } });
    const run = async (body, arg = ['notifications']) => {
      await p.setContent(`<!DOCTYPE html><style>body{margin:0}.b{position:absolute;top:0;height:20px}</style>${body}`);
      return p.evaluate(pageChecks, arg);
    };
    const of = (list, kind) => list.filter(f => f.kind === kind).map(f => f.detail);

    for (const attr of ['aria-label', 'alt', 'title', 'placeholder'])
      assert.deepEqual(of(await run(`<main><input ${attr}="notifications.filter.label"></main>`), 'i18n-key'), [`notifications.filter.label (${attr})`]);
    assert.deepEqual(of(await run('<main><button aria-label="Filter">x</button><img alt="bild.png"></main>'), 'i18n-key'), [], 'Text und fremder Namensraum');
    // Hüllen-Modus (waitShellReady): nur die Hülle zählt.
    const shell = await run('<nav aria-label="notifications.title"></nav><main><p aria-label="notifications.filter.label"></p></main>', { ns: ['notifications'], shell: true });
    assert.deepEqual(shell.keys, ['notifications.title (aria-label)']);

    const box = (left, right) => `<div class="b" style="left:${left}px;width:${right - left}px"></div>`;
    const detail = async (left, right) => of(await run(box(left, right)), 'offscreen');
    assert.deepEqual(await detail(-4, 128), ['div.b beginnt bei -4px (links 4px außerhalb)']);
    assert.deepEqual(await detail(10, 420), ['div.b reicht bis 420px (Fenster 390px)']);
    assert.deepEqual(await detail(-4, 420), ['div.b beginnt bei -4px (links 4px außerhalb), reicht bis 420px (Fenster 390px)']);
    assert.deepEqual(await detail(-1, 391), [], 'Schwelle unverändert');
    // Symbolknopf bündig am linken Rand: seine unsichtbare Tippfläche (48 px um 40 px) ragt 4 px hinaus, das ist kein Befund.
    assert.deepEqual(of(await run('<button class="b" style="left:0;width:40px"><span class="mat-mdc-button-touch-target" style="position:absolute;left:-4px;width:48px;height:48px"></span></button>'), 'offscreen'), [], 'Tippfläche');
  } finally { await browser.close(); }
});

test('stripYs: Streifen erst über 2 Bildschirmen, bei --ui-scale schon knapp über einem; immer bis zum Seitenende', () => {
  const fold = (scrollHeight, vh = 640) => ({ vh, scrollHeight, screens: Math.round(scrollHeight / vh * 100) / 100 });
  assert.deepEqual(stripYs(fold(901)), [], '1,4 Bildschirme: ohne Skalierung keine Streifen');
  assert.deepEqual(stripYs(fold(901), { scaled: true }), [261], 'mit Skalierung: ein Streifen am Seitenende');
  assert.deepEqual(stripYs(fold(640), { scaled: true }), [], 'genau ein Bildschirm braucht keinen');
  assert.deepEqual(stripYs(fold(650), { scaled: true }), [], 'Rundungsrest unter 2 % zählt nicht');
  assert.deepEqual(stripYs(fold(1621), { scaled: true }), [576, 981], '90 % Schritt, letzter Streifen = Seitenende');
  assert.deepEqual(stripYs(fold(1621)), [576, 981], 'über 2 Bildschirmen unverändert');
  const many = stripYs(fold(64000), { scaled: true });
  assert.equal(many.length, FOLD.maxStrips + 1, 'Obergrenze plus Seitenende');
  assert.equal(many.at(-1), 64000 - 640);
});
