// Vergleicht zwei Fassungen des Kommentar-Parsers (comment-variation.util.ts) über einen Bestand von Buch-Aufgaben.
// Anleitung: README.md daneben.
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { bundleHash, bundleParser, commentsOf, diffParagraph, fitsNumber, lineFens, resolveComment } from './lib.mjs';

const ZERO = () => ({
  puzzles: 0, comments: 0, paragraphs: 0, changedParagraphs: 0, changedPuzzles: 0, oldClick: 0, newClick: 0,
  gained: 0, gainedFits: 0, gainedNotFits: 0, moved: 0, nowFits: 0, noLongerFits: 0, lost: 0, lostFits: 0,
  lineLost: 0, lineLeft: 0, lineGained: 0, lineEntered: 0,
  oldNumberedNotFits: 0, newNumberedNotFits: 0, errOld: 0, errNew: 0, msOld: 0, msNew: 0,
});

if (isMainThread) await main(); else await work();

async function main() {
  const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i < 0 ? dflt : process.argv[i + 1]; };
  const data = arg('data'), out = arg('out');
  if (!data || !out) { console.error('Aufruf: node compare.mjs --data <Ordner mit *.jsonl> --out <Datei ohne Endung> [--old HEAD] [--new work] [--jobs 3] [--cache <Ordner>]'); process.exit(2); }
  const bundles = { old: bundleParser(arg('old', 'HEAD'), 'old'), new: bundleParser(arg('new', 'work'), 'new') };
  // Die alte Fassung ist meist über viele Läufe dieselbe: ihre Ergebnisse je Bestandsdatei merken (Laufzeit alt = 0).
  if (arg('cache')) { bundles.cache = join(arg('cache'), bundleHash(bundles.old)); mkdirSync(bundles.cache, { recursive: true }); }
  const files = readdirSync(data).filter(f => f.endsWith('.jsonl')).sort().map(f => join(data, f));
  const stats = ZERO();
  const books = new Set();
  const rows = createWriteStream(out + '.jsonl');
  await Promise.all(Array.from({ length: Number(arg('jobs', 3)) }, () => new Promise((ok, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: bundles });
    const next = () => { const f = files.shift(); if (f) w.postMessage(f); else { w.terminate(); ok(); } };
    w.on('message', r => {
      for (const k of Object.keys(stats)) stats[k] += r.stats[k];
      for (const row of r.rows) { rows.write(JSON.stringify(row) + '\n'); books.add(row.bookId); }
      process.stderr.write('\rnoch ' + files.length + ' Dateien ');
      next();
    });
    w.on('error', fail);
    next();
  })));
  await new Promise(ok => rows.end(ok));
  const result = { ...stats, msOld: Math.round(stats.msOld), msNew: Math.round(stats.msNew), changedBooks: books.size };
  writeFileSync(out + '.stats.json', JSON.stringify(result, null, 1) + '\n');
  console.log(result);
}

async function work() {
  const parsers = { old: await import(workerData.old), new: await import(workerData.new) };
  parentPort.on('message', file => {
    const stats = ZERO();
    const rows = [];
    const lines = readFileSync(file, 'utf8').split('\n').filter(l => l);
    const cacheFile = workerData.cache ? join(workerData.cache, basename(file)) : null;
    const cached = cacheFile && existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : null;
    const store = [];
    lines.forEach((line, n) => {
      const p = JSON.parse(line);
      stats.puzzles++;
      let changed = false;
      const { mc, comments } = commentsOf(p);
      let inLine;   // erst bei der ersten Änderung nachspielen
      for (const { key, text } of comments) {
        stats.comments++;
        const run = which => {
          if (which === 'old' && cached) return cached[stats.comments - 1];
          const t = performance.now();
          try { return resolveComment(parsers[which], p, mc, text); }
          catch { stats[which === 'old' ? 'errOld' : 'errNew']++; return null; }
          finally { stats[which === 'old' ? 'msOld' : 'msNew'] += performance.now() - t; }
        };
        // Reihenfolge abwechseln, damit die Laufzeit keine Fassung bevorzugt.
        let a, b;
        if (n % 2) { a = run('old'); b = run('new'); } else { b = run('new'); a = run('old'); }
        if (cacheFile && !cached) store.push(a);
        if (!a || !b) continue;
        a.forEach((pa, i) => {
          const pb = b[i];
          stats.paragraphs++;
          stats.oldClick += pa.moves.length;
          stats.newClick += pb.moves.length;
          stats.oldNumberedNotFits += pa.moves.filter(m => fitsNumber(m) === false).length;
          stats.newNumberedNotFits += pb.moves.filter(m => fitsNumber(m) === false).length;
          const d = diffParagraph(pa, pb);
          if (!d) return;
          changed = true;
          stats.changedParagraphs++;
          stats.gained += d.gained.length;
          stats.gainedFits += d.gained.filter(m => fitsNumber(m) === true).length;
          stats.gainedNotFits += d.gained.filter(m => fitsNumber(m) === false).length;
          stats.moved += d.moved.length;
          for (const m of d.moved) {
            const was = fitsNumber({ ...m, fen: m.was }), is = fitsNumber(m);
            if (is && was === false) stats.nowFits++;
            if (was && is === false) stats.noLongerFits++;
          }
          stats.lost += d.lost.length;
          stats.lostFits += d.lost.filter(m => fitsNumber(m) === true).length;
          inLine ??= lineFens(parsers.new.Chess, p);
          stats.lineLost += d.lost.filter(m => inLine.has(m.fen)).length;
          stats.lineLeft += d.moved.filter(m => inLine.has(m.was) && !inLine.has(m.fen)).length;
          stats.lineGained += d.gained.filter(m => inLine.has(m.fen)).length;
          stats.lineEntered += d.moved.filter(m => !inLine.has(m.was) && inLine.has(m.fen)).length;
          rows.push({ id: p.id, bookId: p.bookId, key, fen: p.fen, moves: p.moves, text: pa.text, old: pa.moves, new: pb.moves });
        });
      }
      if (changed) stats.changedPuzzles++;
    });
    if (cacheFile && !cached) { writeFileSync(cacheFile + '.tmp', JSON.stringify(store)); renameSync(cacheFile + '.tmp', cacheFile); }
    parentPort.postMessage({ stats, rows });
  });
}
