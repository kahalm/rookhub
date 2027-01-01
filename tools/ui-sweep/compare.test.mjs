// node --test tools/ui-sweep  — Pixelvergleich in Teilstücken (compare.mjs): Ergebnis je Bild, Protokoll, Fortsetzen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { DIFF_JOURNAL, compareWith, loadDiffJournal } from './compare.mjs';

function png(dir, file, w, h, paint = () => [20, 20, 20]) {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = paint(x, y); const i = (y * w + x) * 4;
    p.data[i] = r; p.data[i + 1] = g; p.data[i + 2] = b; p.data[i + 3] = 255;
  }
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), PNG.sync.write(p));
}
function runs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-sweep-compare-'));
  const oldDir = path.join(root, 'alt'); const runDir = path.join(root, 'neu');
  for (const d of [oldDir, runDir]) {
    png(d, 'shots/gleich.png', 40, 30);
    png(d, 'shots/anders.png', 40, 30, d === runDir ? (x) => (x < 20 ? [240, 200, 40] : [20, 20, 20]) : undefined);
  }
  png(oldDir, 'shots/groesse.png', 40, 30); png(runDir, 'shots/groesse.png', 40, 46);
  png(runDir, 'shots/neu.png', 40, 30);
  const shots = ['gleich', 'anders', 'groesse', 'neu'].map(n => ({ id: n, file: `shots/${n}.png` }));
  return { oldDir, runDir, shots: [...shots, { id: 'fehler', error: 'Timeout' }] };
}
const status = shots => Object.fromEntries(shots.map(s => [s.id, s.diff?.status]));

test('gleich, geändert, andere Größe und neu — über mehrere Kindprozesse', async () => {
  const { oldDir, runDir, shots } = runs();
  const progress = [];
  await compareWith(oldDir, runDir, shots, { chunk: 3, parallel: 1, log: (n, of) => progress.push(`${n}/${of}`) });
  assert.deepEqual(status(shots), { gleich: 'same', anders: 'changed', groesse: 'changed', neu: 'new', fehler: undefined });
  const anders = shots.find(s => s.id === 'anders');
  assert.ok(anders.diff.ratio > 0.4 && anders.diff.ratio < 0.6);
  assert.equal(anders.diff.file, 'diff/anders.png');
  assert.ok(fs.existsSync(path.join(runDir, 'diff/anders.png')));
  assert.match(shots.find(s => s.id === 'groesse').diff.note, /40×30 → 40×46/);
  assert.deepEqual(progress, ['3/4', '4/4']);
  assert.equal(fs.readFileSync(path.join(runDir, DIFF_JOURNAL), 'utf8').trim().split('\n').length, 4);
});

test('mehrere Kindprozesse nebeneinander liefern dasselbe', async () => {
  const { oldDir, runDir, shots } = runs();
  await compareWith(oldDir, runDir, shots, { chunk: 1, parallel: 4 });
  assert.deepEqual(status(shots), { gleich: 'same', anders: 'changed', groesse: 'changed', neu: 'new', fehler: undefined });
  assert.equal(fs.readFileSync(path.join(runDir, DIFF_JOURNAL), 'utf8').trim().split('\n').length, 4);
});

test('nach einem Abbruch wird nur der Rest gerechnet', async () => {
  const { oldDir, runDir, shots } = runs();
  fs.writeFileSync(path.join(runDir, DIFF_JOURNAL),
    JSON.stringify({ file: 'shots/gleich.png', against: 'alt', diff: { status: 'same', ratio: 0, marke: 'aus dem Protokoll' } }) + '\n'
    + JSON.stringify({ file: 'shots/anders.png', against: 'anderer-lauf', diff: { status: 'same', ratio: 0 } }) + '\n'
    + '{"file":"shots/neu.png","against":"alt","di');
  const progress = [];
  await compareWith(oldDir, runDir, shots, { log: (n, of) => progress.push(`${n}/${of}`) });
  assert.equal(shots.find(s => s.id === 'gleich').diff.marke, 'aus dem Protokoll');
  assert.deepEqual(status(shots), { gleich: 'same', anders: 'changed', groesse: 'changed', neu: 'new', fehler: undefined });
  assert.deepEqual(progress, ['3/3']);
});

test('neu aufgenommene Bilder werden neu verglichen', async () => {
  const { oldDir, runDir, shots } = runs();
  fs.writeFileSync(path.join(runDir, DIFF_JOURNAL),
    JSON.stringify({ file: 'shots/anders.png', against: 'alt', diff: { status: 'same', ratio: 0 } }) + '\n');
  await compareWith(oldDir, runDir, shots, { fresh: new Set(['shots/anders.png']) });
  assert.equal(shots.find(s => s.id === 'anders').diff.status, 'changed');
  assert.equal(loadDiffJournal(runDir, oldDir).get('shots/anders.png').status, 'changed');
});

test('fehlt der alte Lauf, bleibt alles ohne Vergleich', async () => {
  const { runDir, shots } = runs();
  await compareWith(path.join(runDir, '..', 'gibt-es-nicht'), runDir, shots);
  assert.deepEqual(status(shots), { gleich: undefined, anders: undefined, groesse: undefined, neu: undefined, fehler: undefined });
});

test('mit strips zählt ein geänderter oder neuer Streifen, auch wenn die Ganzseite gleich ist', async () => {
  const { oldDir, runDir } = runs();
  for (const n of ['ruhig', 'streifen', 'erster']) for (const d of [oldDir, runDir]) for (const z of ['', '__first', '__s1']) {
    const anders = d === runDir && n + z === 'erster__first';
    if (d === runDir || n + z !== 'streifen__s1') png(d, `shots/${n}${z}.png`, 20, 20, anders ? () => [240, 200, 40] : undefined);
  }
  const shots = () => ['ruhig', 'streifen', 'erster'].map(n => ({ id: n, file: `shots/${n}.png`, firstShot: `shots/${n}__first.png`, strips: [`shots/${n}__s1.png`] }));
  const ohne = shots();
  await compareWith(oldDir, runDir, ohne);
  assert.deepEqual(status(ohne), { ruhig: 'same', streifen: 'same', erster: 'same' });
  const mit = shots();
  await compareWith(oldDir, runDir, mit, { strips: true });
  assert.deepEqual(status(mit), { ruhig: 'same', streifen: 'changed', erster: 'changed' });
  assert.match(mit[1].diff.note, /streifen__s1/);
  // Neu aufgenommen: auch der alte Vergleich der Streifen gilt nicht mehr.
  png(runDir, 'shots/erster__first.png', 20, 20);
  const neu = shots();
  await compareWith(oldDir, runDir, neu, { strips: true, fresh: new Set(['shots/erster.png']) });
  assert.equal(status(neu).erster, 'same');
});
