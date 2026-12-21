#!/usr/bin/env node
// Rekonstruiert report.json eines UI-Sweep-Laufs, der NACH den Bildern abgebrochen ist (Vergleichsphase oder Bericht;
// erkennbar: shots/ voll, diff/ evtl. teilweise, kein report.json). Es bleibt nur der Pixelvergleich — automatische
// Befunde (findings, failedRequests, console, fold) sind weg; Block 1 kommt aus dem API-Log, Blöcke 2–4 nur mit neuem Lauf.
//
// Aufruf: node .claude/skills/ui-design-check/rebuild-report.mjs <lauf> <alt-lauf> [<alt-lauf> …]
// Für jedes Bild gilt der ERSTE alte Lauf, der dasselbe Bild hat (Vollmatrix verteilt über Nachprüf-Läufe, z. B.
// nachpruef-dunkel + nachpruef-hell + nachpruef-leer-trainer). Speicher: je Kindprozess höchstens LIMIT (150) Vergleiche, dann neu —
// ein Prozess über 7 000 Vergleiche wuchs auf 11 GB (10.11.2026). Fortsetzbar über <lauf>/review/vergleich.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [RUN, ...OLD] = process.argv.slice(2).map(p => path.resolve(p));
if (!RUN || !OLD.length) { console.error('Aufruf: rebuild-report.mjs <lauf> <alt-lauf> [<alt-lauf> …]'); process.exit(2); }
const SWEEP = path.resolve(RUN, '..', '..');            // runs/<lauf> → tools/ui-sweep
const LIMIT = +(process.env.LIMIT ?? 150);

if (!process.env.REBUILD_CHILD) {
  for (;;) {
    const r = spawnSync(process.execPath, ['--expose-gc', '--max-old-space-size=1024', fileURLToPath(import.meta.url), ...process.argv.slice(2)],
      { stdio: 'inherit', env: { ...process.env, REBUILD_CHILD: '1' } });
    if (r.status === 3) continue;
    process.exit(r.status ?? 1);
  }
}

const require = createRequire(path.join(SWEEP, 'package.json'));
const { PNG } = require('pngjs');
const pixelmatch = (await import(pathToFileURL(path.join(SWEEP, 'node_modules', 'pixelmatch', 'index.js')))).default;
const { ROUTES, routeId, areaOf } = await import(pathToFileURL(path.join(SWEEP, 'routes.mjs')));

const shotsDir = path.join(RUN, 'shots'), diffDir = path.join(RUN, 'diff'), reviewDir = path.join(RUN, 'review');
fs.mkdirSync(diffDir, { recursive: true }); fs.mkdirSync(reviewDir, { recursive: true });
const progress = path.join(reviewDir, 'vergleich.jsonl');
const done = new Map();
if (fs.existsSync(progress)) for (const ln of fs.readFileSync(progress, 'utf8').split('\n')) if (ln.trim()) { try { const r = JSON.parse(ln); done.set(path.basename(r.file), r); } catch { /* abgerissene letzte Zeile */ } }
const byId = new Map(ROUTES.map(r => [routeId(r), r]));
const order = new Map(ROUTES.map((r, i) => [routeId(r), i]));
const files = fs.readdirSync(shotsDir).filter(f => f.endsWith('.png') && !/__(first|s\d{1,2})\.png$/.test(f)).sort();
if (!done.size) console.log(`${files.length} Basisbilder, alte Läufe: ${OLD.map(d => path.basename(d)).join(', ')}`);
let processed = 0;
for (const file of files) {
  if (done.has(file)) continue;
  const parts = file.slice(0, -4).split('__');
  // Name: <app>__<route>__<konto>__<breite>__<design>[__s<skala>][__<sprache>] — Sprache/Skala stehen hinter dem Design.
  let lang = 'de', scale = 100;
  if (/^[a-z]{2}$/.test(parts.at(-1)) && !['dark', 'light', 'eink'].includes(parts.at(-1))) lang = parts.pop();
  if (/^s\d+$/.test(parts.at(-1))) scale = +parts.pop().slice(1);
  const theme = parts.pop(), viewport = parts.pop(), auth = parts.pop(), id = parts.join('__');
  const baseId = id.split('--')[0], state = id.includes('--') ? id.slice(baseId.length + 2) : undefined; const route = byId.get(baseId);
  const stem = file.slice(0, -4);
  const rec = { area: route ? areaOf(route) : 'sonstiges', id, app: route?.app ?? id.split('__')[0], path: route?.url ?? null, url: null,
    auth, viewport, theme, lang, file: 'shots/' + file, findings: [], failedRequests: [], console: [], reconstructed: true, ...(state ? { state, routeId: baseId } : {}) };
  if (scale !== 100) rec.uiScale = scale;
  if (fs.existsSync(path.join(shotsDir, stem + '__first.png'))) rec.firstShot = 'shots/' + stem + '__first.png';
  if (!route) rec.unknownRoute = true;
  const oldDir = OLD.find(d => fs.existsSync(path.join(d, 'shots', file)));
  if (!oldDir) rec.diff = { status: 'new' };
  else {
    const oldPath = path.join(oldDir, 'shots', file), rel = path.relative(RUN, oldPath), oldRun = path.basename(oldDir);
    const ob = fs.readFileSync(oldPath), nb = fs.readFileSync(path.join(shotsDir, file));
    if (ob.equals(nb)) rec.diff = { status: 'same', ratio: 0, old: rel, oldRun };
    else {
      const a = PNG.sync.read(ob), b = PNG.sync.read(nb);
      if (a.width !== b.width || a.height !== b.height) rec.diff = { status: 'changed', note: `Größe ${a.width}×${a.height} → ${b.width}×${b.height}`, old: rel, oldRun };
      else {
        const out = new PNG({ width: a.width, height: a.height });
        const n = pixelmatch(a.data, b.data, out.data, a.width, a.height, { threshold: 0.1 });
        const ratio = n / (a.width * a.height);
        if (ratio < 0.0005) rec.diff = { status: 'same', ratio, old: rel, oldRun };
        else { fs.writeFileSync(path.join(diffDir, file), PNG.sync.write(out)); rec.diff = { status: 'changed', ratio, file: 'diff/' + file, old: rel, oldRun }; }
      }
    }
  }
  fs.appendFileSync(progress, JSON.stringify(rec) + '\n'); done.set(file, rec);
  if (global.gc) global.gc();
  if (++processed >= LIMIT) { process.stdout.write(`\r[${done.size}/${files.length}]`.padEnd(30)); process.exit(3); }
}
process.stdout.write('\n');
const shots = [...done.values()].sort((a, b) => ((order.get(a.id) ?? 9999) - (order.get(b.id) ?? 9999)) || a.auth.localeCompare(b.auth)
  || a.viewport.localeCompare(b.viewport) || a.theme.localeCompare(b.theme) || a.lang.localeCompare(b.lang));
const m = { viewport: [...new Set(shots.map(s => s.viewport))], theme: [...new Set(shots.map(s => s.theme))], lang: [...new Set(shots.map(s => s.lang))],
  auth: [...new Set(shots.map(s => s.auth))], uiScale: shots[0]?.uiScale ?? 100 };
const startedAt = (path.basename(RUN).match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})/) ?? []).slice(1);
const report = { run: path.basename(RUN), env: 'dev', local: false, fast: false, reconstructed: true,
  note: 'Bericht aus den Bildern rekonstruiert (Sweep nach den Aufnahmen abgebrochen): keine automatischen Befunde, keine Konsolen-/Anfragefehler, keine Falz-Messung.',
  startedAt: startedAt.length ? `${startedAt[0]}-${startedAt[1]}-${startedAt[2]}T${startedAt[3]}:${startedAt[4]}:00` : null, seconds: null, matrix: m,
  comparedWith: OLD.map(d => path.basename(d)).join(' + '), params: [], unresolved: [], noDataSkipped: null, shots };
fs.writeFileSync(path.join(RUN, 'report.json'), JSON.stringify(report, null, 2));
const c = {}; for (const s of shots) c[s.diff.status] = (c[s.diff.status] ?? 0) + 1;
const perApp = {}; for (const s of shots) { perApp[s.app] ??= {}; perApp[s.app][s.diff.status] = (perApp[s.app][s.diff.status] ?? 0) + 1; }
console.log(`Fertig: ${shots.length} Aufnahmen — ${JSON.stringify(c)}; unbekannte Routen: ${shots.filter(s => s.unknownRoute).length}`);
for (const [app, v] of Object.entries(perApp)) console.log(`  ${app}: ${JSON.stringify(v)}`);
try { const { writeIndex } = await import(pathToFileURL(path.join(SWEEP, 'report.mjs'))); writeIndex(RUN, report); console.log('index.html geschrieben'); }
catch (e) { console.log('index.html nicht geschrieben: ' + String(e.message ?? e).slice(0, 200)); }
