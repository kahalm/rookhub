// Gemeinsames: Parser-Fassung bündeln, Kommentar-Absätze einer Aufgabe auflösen, zwei Ergebnisse vergleichen.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const APP = 'src/frontend/app';
const SRC = APP + '/src/app';
const require = createRequire(join(REPO, APP, 'package.json'));

/** Bündelt den Parser einer Fassung zu einem Node-Modul. `src`: „work" = Arbeitskopie, ein Ordner mit dem Aufbau von
 *  src/app, sonst eine Git-Fassung (Commit, Tag, HEAD). Liefert den Pfad des Bündels. */
export function bundleParser(src, name) {
  const tmp = mkdtempSync(join(tmpdir(), 'comment-compare-'));
  let root;
  if (src === 'work') root = join(REPO, SRC);
  else if (existsSync(join(src, 'features/puzzles'))) root = resolve(src);
  else {
    const tar = execFileSync('git', ['-C', REPO, 'archive', src, SRC + '/features/puzzles', SRC + '/shared'], { maxBuffer: 1 << 28 });
    mkdirSync(join(tmp, 'git'));
    execFileSync('tar', ['-x', '-C', join(tmp, 'git')], { input: tar });
    root = join(tmp, 'git', SRC);
  }
  const outfile = join(tmp, name + '.mjs');
  require('esbuild').buildSync({
    absWorkingDir: root,   // gleiche Pfade im Bündel, egal von wo aufgerufen (bundleHash)
    stdin: {
      contents: "export { CommentBlockCache } from './features/puzzles/line-step.util'; export { Chess } from 'chess.js';",
      resolveDir: root, loader: 'ts',
    },
    bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error',
    nodePaths: [join(REPO, APP, 'node_modules')], tsconfigRaw: '{}',
  });
  return pathToFileURL(outfile).href;
}

const HAS_MOVE = /O-O|0-0|[a-h][1-8]/;

/** Alle verschiedenen Kommentare einer Aufgabe (Einleitung + Zug-Kommentare), die ein Feld oder eine Rochade nennen. */
export function commentsOf(p) {
  const mc = p.mc ? (typeof p.mc === 'string' ? JSON.parse(p.mc) : p.mc) : null;
  const seen = new Set();
  const out = [];
  const add = (key, text) => { if (text && HAS_MOVE.test(text) && !seen.has(text)) { seen.add(text); out.push({ key, text }); } };
  add('intro', p.comment);
  for (const [k, v] of Object.entries(mc ?? {})) add(k, v);
  return { mc, comments: out };
}

/** Ein Kommentar durch den Parser wie im Buch-Löser nach dem Lösen (ganze Linie, Ort aus den Zug-Kommentaren).
 *  Liefert je Absatz Text und klickbare Züge `{ at, move, fen, from, to, threat? }`. */
export function resolveComment(parser, p, mc, text) {
  const cache = new parser.CommentBlockCache();
  const blocks = cache.get(p.id, [text], p.fen, () => p.moves.split(' ').filter(m => m),
    { startComment: (p.startPly ?? 0) < 0 ? p.comment : null, moveComments: mc });
  return blocks.map(segs => {
    let at = 0, full = '';
    const moves = [];
    for (const s of segs) {
      const t = s.text ?? s.move;
      if (s.move) moves.push({ at, move: s.move, fen: s.fen, from: s.from, to: s.to, ...(s.threat ? { threat: true } : {}) });
      at += t.length;
      full += t;
    }
    return { text: full, moves };
  });
}

/** Stellungen der Lösungslinie nach jedem Zug: zeigt ein Kommentar-Zug eine davon, steht er in der Partie. */
export function lineFens(Chess, p) {
  const fens = new Set();
  try {
    const c = new Chess(p.fen);
    for (const u of p.moves.split(' ')) { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); fens.add(c.fen()); }
  } catch { /* Muster-Diagramm oder Linie endet */ }
  return fens;
}

/** Fingerabdruck eines Bündels für den Zwischenspeicher: gleicher Parser = gleiche Ergebnisse. */
export function bundleHash(href) {
  // esbuild schreibt Quellpfade als Kommentare hinein, die je Lauf anders heißen.
  const code = readFileSync(fileURLToPath(href), 'utf8').replace(/^\/\/ .*$/gm, '');
  return createHash('sha1').update(code).digest('hex').slice(0, 12);
}

/** Halbzug, den die Stellung NACH einem Zug für diesen Zug nennt (0-basiert wie im Parser). */
export function plyOfMove(fenAfter) {
  const f = fenAfter.split(' ');
  return (parseInt(f[5], 10) - 1) * 2 - (f[1] === 'b' ? 0 : 1);   // nach Schwarz ist die Zugzahl schon weiter
}

/** Passt ein klickbarer Zug zu seiner geschriebenen Zugnummer? `null` = trägt keine („0-0" ist keine Nummer). */
export function fitsNumber(m) {
  const n = /^(?!0-0)(\d+)([\s.…]*)/.exec(m.move);
  return n ? plyOfMove(m.fen) === parseInt(n[1], 10) * 2 - (/…|\.\s?\./.test(n[2]) ? 1 : 2) : null;
}

/** Unterschied zweier Ergebnisse desselben Absatzes; `null` = gleich. */
export function diffParagraph(a, b) {
  const old = new Map(a.moves.map(m => [endOf(m), m]));
  const neu = new Map(b.moves.map(m => [endOf(m), m]));
  const lost = a.moves.filter(m => !neu.has(endOf(m)));
  const gained = b.moves.filter(m => !old.has(endOf(m)));
  const moved = b.moves.filter(m => old.has(endOf(m)) && old.get(endOf(m)).fen !== m.fen).map(m => ({ ...m, was: old.get(endOf(m)).fen }));
  return lost.length || gained.length || moved.length ? { lost, gained, moved } : null;
}

/** Derselbe Zug in zwei Fassungen endet an derselben Stelle; der Anfang hängt daran, ob die Zugnummer erkannt wurde. */
export function endOf(m) { return m.at + m.move.length; }
