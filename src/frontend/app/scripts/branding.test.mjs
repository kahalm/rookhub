// Startskript der eigenen Marke (src/frontend/branding.sh) gegen die ECHTEN Quelldateien: `node --test scripts/branding.test.mjs`
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { icoFromPng } from './branding-icons.mjs';

const FRONT = fileURLToPath(new URL('../../', import.meta.url));
const dirs = [];
after(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })));
const sha1 = f => createHash('sha1').update(readFileSync(f)).digest('hex');
const posix = p => p.replace(/\\/g, '/');

const ALL = ['icon.svg', 'app-icon.svg', 'icon-192.png', 'icon-512.png', 'icon-192-maskable.png', 'icon-512-maskable.png', 'apple-touch-icon.png', 'favicon.ico'];

/** Baut den html-Ordner wie im Image, lässt das Skript laufen und liest das Ergebnis. */
function run(env, icons = [], { breakSw = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'marke-'));
  dirs.push(root);
  const [html, src, out] = ['html', 'src', 'out'].map(n => join(root, n));
  mkdirSync(src);
  cpSync(join(FRONT, 'app/public'), html, { recursive: true, filter: f => !/[\\/](piece|board|assets|fonts|i18n|media)([\\/]|$)/.test(f) });
  cpSync(join(FRONT, 'app/src/index.html'), join(html, 'index.html'));
  const page = readFileSync(join(html, 'index.html'), 'utf8').replace('<title>RookHub</title>', '<title>RookHub – Puzzles</title>');
  for (const f of ['landing.html', 'landing-de.html', 'feature-woodpecker.html']) writeFileSync(join(html, f), page);
  const tracked = ['index.html', 'manifest.webmanifest', 'favicon.ico', ...ALL.filter(f => f !== 'favicon.ico').map(f => 'icons/' + f)];
  writeFileSync(join(html, 'ngsw.json'), breakSw ? '{}' : JSON.stringify({ hashTable: Object.fromEntries(tracked.map(f => ['/' + f, sha1(join(html, f))])) }, null, 2));
  icons.forEach(f => writeFileSync(join(src, f), 'eigenes ' + f));
  const log = execFileSync('sh', [posix(join(FRONT, 'branding.sh'))], { encoding: 'utf8',
    env: { ...process.env, APP_NAME: '', APP_COLOR: '', ...env, RH_HTML_DIR: posix(html), RH_BRANDING_DIR: posix(src), RH_BRANDING_OUT: posix(out) } });
  const read = f => readFileSync(join(out, f), 'utf8');
  return { log, out, html, read, there: existsSync(out), manifest: () => JSON.parse(read('manifest.webmanifest')), sw: () => JSON.parse(read('ngsw.json')).hashTable };
}

test('ohne Einstellung entsteht nichts', () => {
  const r = run({});
  assert.equal(r.there, false);
  assert.equal(r.log, '');
});

test('Name und Farbe: Tab, Kopfdaten, Manifest, Startseite und Prüfsummen', () => {
  const r = run({ APP_NAME: 'Turm & Töchter | 1', APP_COLOR: '#0f766e' });
  for (const f of ['index.html', 'landing.html', 'landing-de.html', 'feature-woodpecker.html']) {
    const h = r.read(f);
    assert.match(h, /<title>Turm &amp; Töchter \| 1<\/title>/, f);
    assert.match(h, /<meta name="rh-app-name" content="Turm &amp; Töchter \| 1">/, f);
    assert.match(h, /<meta name="rh-app-color" content="#0f766e">/, f);
    assert.match(h, /<meta name="theme-color" content="#0f766e">/, f);
    assert.match(h, /icons\/icon\.svg/, f);
  }
  const m = r.manifest();
  assert.deepEqual([m.name, m.short_name, m.theme_color, m.icons.length, m.id], ['Turm & Töchter | 1', 'Turm & Töchter | 1', '#0f766e', 6, '/']);
  for (const f of ['index.html', 'manifest.webmanifest']) assert.equal(r.sw()['/' + f], sha1(join(r.out, f)), f);
  assert.equal(r.sw()['/favicon.ico'], sha1(join(r.html, 'favicon.ico')));
  const map = r.read('root.map');
  for (const u of ['/index.html', '/manifest.webmanifest', '/ngsw.json', '/', '/de']) assert.ok(map.split('\n').some(l => l.startsWith(u + ' ')), u);
  assert.ok(!map.includes('icons/'));
});

test('nur eine Farbe: der Name bleibt RookHub', () => {
  const r = run({ APP_COLOR: '#0f766e' });
  assert.match(r.read('index.html'), /<title>RookHub<\/title>/);
  assert.doesNotMatch(r.read('index.html'), /rh-app-name/);
  assert.equal(r.manifest().name, 'RookHub');
});

test('eigene Symbole: alle acht, mit Prüfsummen', () => {
  const r = run({}, ALL);
  assert.equal(r.read('icons/icon-512.png'), 'eigenes icon-512.png');
  assert.equal(r.manifest().icons.length, 6);
  for (const f of ['favicon.ico', 'icons/icon.svg', 'icons/apple-touch-icon.png']) assert.equal(r.sw()['/' + f], sha1(join(r.out, f)), f);
  assert.match(r.read('index.html'), /rh-app-icons/);
});

test('nur die zwei nötigen Symbole: kein mitgeliefertes bleibt daneben stehen', () => {
  const r = run({}, ['icon-192.png', 'icon-512.png']);
  assert.deepEqual(r.manifest().icons.map(i => i.src), ['icons/icon-192.png', 'icons/icon-512.png']);
  assert.deepEqual([...r.read('index.html').matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map(m => m[1]), ['icons/icon-192.png']);
});

test('ein halber Satz Symbole gilt nicht', () => {
  const r = run({}, ['icon.svg']);
  assert.equal(r.there, false);
  assert.match(r.log, /mindestens icon-192\.png/);
});

test('ungültige Werte werden ignoriert und gemeldet', () => {
  const r = run({ APP_NAME: '<script>', APP_COLOR: 'red; }' });
  assert.equal(r.there, false);
  assert.match(r.log, /APP_NAME/);
  assert.match(r.log, /APP_COLOR/);
  assert.equal(run({ APP_NAME: 'x'.repeat(61) }).there, false);
});

test('passt ngsw.json nicht, gilt das Mitgelieferte und der Start läuft weiter', () => {
  const r = run({ APP_NAME: 'Meins' }, [], { breakSw: true });
  assert.equal(r.there, false);
  assert.match(r.log, /es gilt das Mitgelieferte/);
});

test('favicon.ico: Kopf mit Größe und Lage des Bildes', () => {
  const ico = icoFromPng(Buffer.from('png'), 48);
  assert.deepEqual([ico.readUInt16LE(2), ico[6], ico.readUInt32LE(14), ico.readUInt32LE(18), ico.subarray(22).toString()], [1, 48, 3, 22, 'png']);
});
