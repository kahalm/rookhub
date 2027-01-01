// Pixelvergleich eines Laufs mit einem älteren — in Kindprozessen zu je CHUNK Bildern. Ein einzelner Prozess über
// den ganzen Lauf wuchs auf 11 GB (10.11.2026, 7 000 Vergleiche) bzw. 23 GB nach einem Drittel von 14 424 Bildern
// (01.01.2027): die entpackten Bilder werden im laufenden Prozess nicht schnell genug freigegeben. Jedes Ergebnis steht
// sofort in <lauf>/diff.jsonl; nach einem Abbruch rechnet der nächste Aufruf (`--resume`) nur den Rest.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { sealLines } from './journal.mjs';

export const DIFF_JOURNAL = 'diff.jsonl';
export const CHUNK = 200;
export const PARALLEL = 4;   // Kindprozesse nebeneinander (je rund 1 GB Spitze bei langen Seiten)
const SAME_BELOW = 0.0005;   // Anteil abweichender Pixel, unter dem zwei Bilder als gleich gelten

// Vergleicht EIN Bild; schreibt bei einer Abweichung das Differenzbild nach diff/.
export function compareShot(oldDir, runDir, file) {
  const old = path.join(oldDir, file);
  if (!fs.existsSync(old)) return { status: 'new' };
  const a = PNG.sync.read(fs.readFileSync(old));
  const b = PNG.sync.read(fs.readFileSync(path.join(runDir, file)));
  if (a.width !== b.width || a.height !== b.height) {
    return { status: 'changed', note: `Größe ${a.width}×${a.height} → ${b.width}×${b.height}`, old: path.relative(runDir, old) };
  }
  const out = new PNG({ width: a.width, height: a.height });
  const n = pixelmatch(a.data, b.data, out.data, a.width, a.height, { threshold: 0.1 });
  const ratio = n / (a.width * a.height);
  if (ratio < SAME_BELOW) return { status: 'same', ratio };
  const diffFile = file.replace('shots/', 'diff/');
  fs.writeFileSync(path.join(runDir, diffFile), PNG.sync.write(out));
  return { status: 'changed', ratio, file: diffFile, old: path.relative(runDir, old) };
}

// Schon gerechnete Vergleiche gegen DIESEN alten Lauf (eine halb geschriebene letzte Zeile zählt nicht).
export function loadDiffJournal(runDir, oldDir) {
  const file = path.join(runDir, DIFF_JOURNAL);
  const done = new Map();
  if (!fs.existsSync(file)) return done;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.file && e.diff && e.against === path.basename(oldDir)) done.set(e.file, e.diff);
  }
  return done;
}

function runChunk(self, oldDir, runDir, part) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [self, oldDir, runDir], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', d => { err = (err + d).slice(-2000); });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`Vergleich abgebrochen (Kindprozess endete mit ${code}): ${err.split('\n').slice(-4).join(' ')}`)));
    child.stdin.end(JSON.stringify(part));
  });
}

// Trägt `diff` in jede Aufnahme ein. `fresh` = Bilder, die in diesem Aufruf neu aufgenommen wurden (ihr alter Vergleich
// gilt nicht mehr). `log` bekommt den Fortschritt. `strips` (Läufe mit --ui-scale): auch „Erster Blick“ und Streifen
// vergleichen; die Ganzseite ist dort halb so groß und teils unten leer, sie allein hieße „gleich“, obwohl sich etwas änderte.
export async function compareWith(oldDir, runDir, shots, { chunk = CHUNK, parallel = PARALLEL, fresh = new Set(), strips = false, log = () => {} } = {}) {
  if (!fs.existsSync(oldDir)) { console.log(`Vergleich: ${oldDir} gibt es nicht.`); return; }
  fs.mkdirSync(path.join(runDir, 'diff'), { recursive: true });
  sealLines(path.join(runDir, DIFF_JOURNAL));
  const known = loadDiffJournal(runDir, oldDir);
  const stripsOf = s => strips ? [s.firstShot, ...(s.strips ?? [])].filter(Boolean) : [];
  for (const s of shots) if (fresh.has(s.file)) for (const f of [s.file, ...stripsOf(s)]) known.delete(f);
  const files = shots.filter(s => s.file).flatMap(s => [s.file, ...stripsOf(s)]).filter(f => !known.has(f));
  const self = fileURLToPath(import.meta.url);
  const parts = [];
  for (let i = 0; i < files.length; i += chunk) parts.push(files.slice(i, i + chunk));
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(parallel, parts.length)) }, async () => {
    while (next < parts.length) {
      const part = parts[next++];
      await runChunk(self, oldDir, runDir, part);
      done += part.length;
      log(done, files.length);
    }
  }));
  const all = loadDiffJournal(runDir, oldDir);
  for (const s of shots) {
    if (!s.file || !all.has(s.file)) continue;
    s.diff = all.get(s.file);
    if (s.diff.status !== 'same') continue;
    const part = stripsOf(s).find(f => all.get(f)?.status !== 'same');
    if (part) s.diff = { ...all.get(part), status: 'changed', note: `Ganzseite gleich, anders: ${path.basename(part)}` };
  }
}

// Kindprozess: node compare.mjs <alt-lauf> <lauf>, Liste der Bilder als JSON auf der Standardeingabe.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [oldDir, runDir] = process.argv.slice(2);
  const files = JSON.parse(fs.readFileSync(0, 'utf8'));
  for (const file of files) {
    const diff = compareShot(oldDir, runDir, file);
    fs.appendFileSync(path.join(runDir, DIFF_JOURNAL), JSON.stringify({ file, against: path.basename(oldDir), diff }) + '\n');
  }
}
