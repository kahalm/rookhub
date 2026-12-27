// Zeigt Änderungen aus compare.mjs (oder einzelne Aufgaben) lesbar: je Zug, hinter welcher Stellung er gespielt wurde.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundleParser, commentsOf, diffParagraph, endOf, resolveComment } from './lib.mjs';

const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i < 0 ? dflt : process.argv[i + 1]; };
const context = Number(arg('context', 160));
const { Chess, ...parser } = await import(bundleParser(arg('src', 'work'), 'show'));

const pass = fen => { const f = fen.split(' '); if (f[1] === 'b') f[5] = String(Number(f[5]) + 1); f[1] = f[1] === 'w' ? 'b' : 'w'; f[3] = '-'; return f.join(' '); };
const load = fen => { try { return new Chess(fen); } catch { return null; } };
const label = c => { const f = c.before.split(' '); return f[5] + (f[1] === 'w' ? '.' : '...') + c.san; };

/** Je klickbarem Zug „Herkunft → Zug": P12 = Partiestellung nach 12 Halbzügen, #3 = nach dem 3. klickbaren Zug, ~ = Nullzug. */
function origins(row, moves) {
  const known = [];
  const c = load(row.fen);
  if (c) {
    known.push(['P0', c.fen()]);
    row.moves.split(' ').forEach((u, i) => {
      try { const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); known.push(['P' + (i + 1) + '(' + label(m) + ')', c.fen()]); } catch { /* Linie endet */ }
    });
  }
  return moves.map((m, i) => {
    let found = '?';
    for (const [name, fen] of [...known].reverse()) {
      for (const [mark, f] of [['', fen], ['~', pass(fen)]]) {
        const b = load(f);
        const hit = b?.moves({ verbose: true }).find(x => x.from === m.from && x.to === m.to && x.after === m.fen);
        if (hit) { found = mark + name + ' → ' + label(hit); break; }
      }
      if (found !== '?') break;
    }
    known.push(['#' + (i + 1) + ' ' + m.move, m.fen]);
    return '#' + (i + 1) + ' „' + m.move + '" ' + found + (m.threat ? ' [Drohung]' : '');
  });
}

function show(row) {
  const o = origins(row, row.old), n = origins(row, row.new);
  const at = new Map();
  row.old.forEach((m, i) => at.set(endOf(m), { o: o[i], of: m.fen }));
  row.new.forEach((m, i) => at.set(endOf(m), { ...at.get(endOf(m)), n: n[i], nf: m.fen }));
  const diff = [...at].filter(([, v]) => v.of !== v.nf).sort((a, b) => a[0] - b[0]);
  const from = diff.length ? diff[0][0] : 0, to = diff.length ? diff[diff.length - 1][0] : row.text.length;
  console.log('=== ' + row.id + ' (Buch ' + row.bookId + ', Kommentar ' + row.key + ')  ' + row.fen);
  const text = row.text.slice(Math.max(0, from - context), to + context).replace(/\s+/g, ' ');
  console.log('… ' + (process.argv.includes('--brief') && text.length > 700 ? text.slice(0, 450) + ' [...] ' + text.slice(-200) : text) + ' …');
  const brief = process.argv.includes('--brief');
  let run = '', n0 = 0;
  for (const [pos, v] of [...at].sort((a, b) => a[0] - b[0])) {
    if (pos < from - context || pos > to + context) continue;
    // --brief: lange Folgen derselben Art (nur neu / nur alt / gleich) nach drei Zügen abkürzen.
    const kind = v.of === v.nf ? '=' : !v.of ? 'neu' : !v.nf ? 'weg' : 'anders';
    n0 = kind === run ? n0 + 1 : 0;
    run = kind;
    if (brief && n0 === 3) console.log('    …');
    if (brief && n0 >= 3) continue;
    if (v.of === v.nf) console.log('    = ' + v.n);
    else { console.log('  alt ' + (v.o ?? 'Text')); console.log('  neu ' + (v.n ?? 'Text') + (process.argv.includes('--fen') && v.nf ? '   ' + v.nf : '')); }
  }
}

const ids = arg('ids')?.split(',').map(Number);
if (arg('data')) {
  // Einzelne Aufgaben aus dem Bestand mit einer Fassung (--src) bzw. zwei Fassungen (--old) nachrechnen.
  const oldParser = arg('old') ? await import(bundleParser(arg('old'), 'old')) : null;
  for (const f of readdirSync(arg('data')).filter(x => x.endsWith('.jsonl'))) {
    for (const line of readFileSync(join(arg('data'), f), 'utf8').split('\n')) {
      const id = Number(/"id": ?(\d+)/.exec(line.slice(0, 30))?.[1]);
      if (!ids?.includes(id)) continue;
      const p = JSON.parse(line);
      const { mc, comments } = commentsOf(p);
      for (const { key, text } of comments) {
        if (arg('grep') && !text.includes(arg('grep'))) continue;
        const neu = resolveComment(parser, p, mc, text);
        const alt = oldParser ? resolveComment(oldParser, p, mc, text) : neu;
        neu.forEach((b, i) => { if (!oldParser || diffParagraph(alt[i], b)) show({ ...p, key, text: b.text, old: alt[i].moves, new: b.moves }); });
      }
    }
  }
} else {
  let rows = readFileSync(arg('diff'), 'utf8').split('\n').filter(l => l).map(l => JSON.parse(l));
  if (ids) rows = rows.filter(r => ids.includes(r.id));
  if (process.argv.includes('--lost')) rows = rows.filter(r => { const s = new Set(r.new.map(endOf)); return r.old.some(m => !s.has(endOf(m))); });
  if (process.argv.includes('--moved')) rows = rows.filter(r => { const s = new Map(r.new.map(m => [endOf(m), m.fen])); return r.old.some(m => s.has(endOf(m)) && s.get(endOf(m)) !== m.fen); });
  if (arg('sample')) {
    // Zufall mit festem Startwert: dieselbe Stichprobe bei gleichem --seed.
    let x = Number(arg('seed', 1)) >>> 0;
    const rnd = () => { x = (x + 0x6d2b79f5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    rows = rows.sort((a, b) => a.id - b.id || String(a.key).localeCompare(String(b.key))).map(r => [rnd(), r]).sort((a, b) => a[0] - b[0]).slice(0, Number(arg('sample'))).map(r => r[1]);
  }
  rows.forEach(show);
}
