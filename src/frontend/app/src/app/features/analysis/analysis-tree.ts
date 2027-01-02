import { Chess } from 'chess.js';
import { whiteToMove } from '../../shared/chess/fen-side';
import { GLYPH_NAG, NAG_EVAL, NAG_GLYPH } from './pgn-nags';

/**
 * Zugbaum des Analysebretts (0.604.0, Wunsch 2026-09-29 mit Screenshot des Lichess-Analysebretts: „so hätt ichs bei uns
 * auch gern in der Analyse — inkl. der Variationen + Hauptlinie — + Rechtsklick Variante hochstufen/löschen"). Rein, ohne
 * Angular: Knoten anlegen, Linie durch einen Knoten, Hauptvariante/hochstufen/löschen, (De-)Serialisierung für den
 * Verlauf, PGN mit Varianten lesen und die Zugtabelle im Stil von Lichess.
 *
 * `children[0]` ist immer die FORTSETZUNG (Hauptlinie ab hier), alle weiteren sind Varianten.
 */
export interface AnalysisNode {
  san: string;
  uci: string;
  fen: string;
  children: AnalysisNode[];
  parent: AnalysisNode | null;
  /** Mit Stern markiert (auch die Wurzel = Ausgangsstellung). */
  starred?: boolean;
  /** Zuletzt gesehene Bewertung der Engine in dieser Stellung (Weiß-Sicht, „+0.25"). */
  evalText?: string;
  /** Eigene Anmerkung (0.855.2, „ohne Engine" wie im Kalkulations-Modus): Zug-Symbol (!!, !, !?, ?!, ?, ??). */
  glyph?: string;
  /** Eigene Stellungsbewertung (=, ⩲, ±, +−, ∞ …). */
  evaluation?: string;
  /** Eigener Kommentar zur Stellung nach dem Zug. */
  comment?: string;
  /** Im Analyseraum hinzugefügt: Teilnehmer-Kennung. Bleibt im Raum, wird nirgends gespeichert. */
  addedBy?: string;
  /** „Ohne Engine" nach dem Aufdecken (0.860.1): Klasse des eigenen Zugs ab Ungenauigkeit (?!, ?, ??) samt besserem Zug —
   *  gerechnet, nicht gespeichert. */
  verdict?: { symbol: string; color: string; better: string | null };
}

/** Ein Knoten in der FLACHEN Form des Verlaufs (Server `AnalysisTreeNodeDto`): `p` = Index des Elternknotens davor
 *  (-1 = Ausgangsstellung), `u` = UCI, `s` = Stern, `e` = Bewertung. Die Reihenfolge der Geschwister ist die der Liste.
 *  Flach, weil ein verschachtelter Baum bei langen Partien an der Schachtelungsgrenze des JSON-Lesers scheitert. */
export interface AnalysisTreeNodeDto {
  p: number; u: string; s?: boolean | null; e?: string | null;
  /** Zug-Symbol, Stellungsbewertung, Kommentar (0.855.2). */
  g?: string | null; v?: string | null; c?: string | null;
  /** Nur aus dem Analyseraum: wer den Zug dort hinzugefügt hat. */
  b?: string | null;
}
/** `c` = Kommentar der AUSGANGSSTELLUNG (1.085.0; darf `[%cal]`/`[%csl]` tragen). */
export interface AnalysisTreeDto { s?: boolean | null; c?: string | null; n?: AnalysisTreeNodeDto[] | null; }

export function createRoot(fen: string): AnalysisNode {
  return { san: '', uci: '', fen, children: [], parent: null };
}

/** Den Zug unter `parent` einhängen — gibt es ihn dort schon, wird der vorhandene genommen. */
export function addMove(parent: AnalysisNode, move: { san: string; uci: string; fen: string }): AnalysisNode {
  const existing = parent.children.find(c => c.uci === move.uci);
  if (existing) return existing;
  const node: AnalysisNode = { san: move.san, uci: move.uci, fen: move.fen, children: [], parent };
  parent.children.push(node);
  return node;
}

/** Einen UCI-Zug in der Stellung von `parent` spielen und einhängen; `null`, wenn er dort nicht geht. */
export function playUci(parent: AnalysisNode, uci: string): AnalysisNode | null {
  try {
    const c = new Chess(parent.fen);
    const mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
    return addMove(parent, { san: mv.san, uci: mv.from + mv.to + (mv.promotion ?? ''), fen: c.fen() });
  } catch { return null; }
}

/** Einen SAN-Zug spielen und einhängen; `null`, wenn er dort nicht geht. */
export function playSan(parent: AnalysisNode, san: string): AnalysisNode | null {
  try {
    const c = new Chess(parent.fen);
    const mv = c.move(san);
    return addMove(parent, { san: mv.san, uci: mv.from + mv.to + (mv.promotion ?? ''), fen: c.fen() });
  } catch { return null; }
}

/** Die Knoten von der Wurzel (ausschließlich) bis `node` (einschließlich). */
export function pathTo(node: AnalysisNode): AnalysisNode[] {
  const out: AnalysisNode[] = [];
  for (let n: AnalysisNode | null = node; n && n.parent; n = n.parent) out.push(n);
  return out.reverse();
}

/** Die Linie, in der `node` steht: der Weg dorthin und danach die Fortsetzung (`children[0]`). */
export function lineThrough(node: AnalysisNode): AnalysisNode[] {
  const line = pathTo(node);
  for (let n = node.children[0]; n; n = n.children[0]) line.push(n);
  return line;
}

/** Wo die Variante, in der `node` steht, die Hauptvariante verlässt; auf ihr der Zug selbst. */
export function branchPoint(node: AnalysisNode): AnalysisNode {
  let at = node;
  for (let n = node; n.parent; n = n.parent) if (n.parent.children[0] !== n) at = n.parent;
  return at;
}

export function mainline(root: AnalysisNode): AnalysisNode[] {
  const out: AnalysisNode[] = [];
  for (let n = root.children[0]; n; n = n.children[0]) out.push(n);
  return out;
}

/** Knoten nach `ply` Halbzügen auf der Hauptlinie (0 = Wurzel); ist die Hauptlinie kürzer, ihr letzter. */
export function mainlineAt(root: AnalysisNode, ply: number): AnalysisNode {
  let n = root;
  for (let i = 0; i < ply && n.children[0]; i++) n = n.children[0];
  return n;
}

export function rootOf(node: AnalysisNode): AnalysisNode {
  let n = node;
  while (n.parent) n = n.parent;
  return n;
}

/** Liegt `node` auf der Hauptlinie (jeder Schritt ist `children[0]`)? */
export function isMainline(node: AnalysisNode): boolean {
  for (let n = node; n.parent; n = n.parent) if (n.parent.children[0] !== n) return false;
  return true;
}

/** Zur Hauptvariante machen: an jeder Verzweigung auf dem Weg dorthin rückt der Zweig nach vorn. */
export function makeMainline(node: AnalysisNode): void {
  for (let n = node; n.parent; n = n.parent) moveToFront(n);
}

/** Um EINE Stufe hochstufen (Lichess „Variante hochstufen"): an der tiefsten Verzweigung, an der der Weg nicht die
 *  Fortsetzung ist, rückt der Zweig nach vorn. Liegt der Knoten schon auf der Hauptlinie, passiert nichts. */
export function promote(node: AnalysisNode): void {
  for (let n = node; n.parent; n = n.parent) {
    if (n.parent.children[0] !== n) { moveToFront(n); return; }
  }
}

/** Den Knoten samt allem dahinter löschen; gibt den Elternknoten zurück. */
export function removeNode(node: AnalysisNode): AnalysisNode | null {
  const parent = node.parent;
  if (!parent) return null;
  parent.children = parent.children.filter(c => c !== node);
  node.parent = null;
  return parent;
}

/** Liegt `node` in dem Teilbaum unter `top` (oder ist es selbst)? */
export function isWithin(node: AnalysisNode, top: AnalysisNode): boolean {
  for (let n: AnalysisNode | null = node; n; n = n.parent) if (n === top) return true;
  return false;
}

function moveToFront(n: AnalysisNode): void {
  const p = n.parent!;
  const i = p.children.indexOf(n);
  if (i > 0) { p.children.splice(i, 1); p.children.unshift(n); }
}

/** Kindindizes von der Wurzel bis `node` — so merkt sich der Verlauf, wo man stand. */
export function indexPath(node: AnalysisNode): number[] {
  return pathTo(node).map(n => n.parent!.children.indexOf(n));
}

/** Knoten zu einem Index-Weg; bricht an der ersten unbekannten Stelle ab (dann der letzte gültige). */
export function nodeAtPath(root: AnalysisNode, path: readonly number[]): AnalysisNode {
  let n = root;
  for (const i of path) {
    const next = n.children[i];
    if (!next) break;
    n = next;
  }
  return n;
}

/** Alle markierten Knoten, Hauptlinie zuerst, sonst in Baum-Reihenfolge (Wurzel ganz vorn). */
export function starredNodes(root: AnalysisNode): AnalysisNode[] {
  const out: AnalysisNode[] = [];
  const walk = (n: AnalysisNode) => {
    if (n.starred) out.push(n);
    n.children.forEach(walk);
  };
  walk(root);
  return out;
}

export function countNodes(root: AnalysisNode): number {
  let count = 0;
  const walk = (n: AnalysisNode) => { count++; n.children.forEach(walk); };
  root.children.forEach(walk);
  return count;
}

// ── Verlauf ──────────────────────────────────────────────────────────────────────────────────

/** Der Baum in der flachen Form (Tiefe zuerst, Fortsetzung vor den Varianten) samt Index von `current` (-1 = Wurzel
 *  oder nicht gefunden). */
export function toDto(root: AnalysisNode, current?: AnalysisNode | null): { tree: AnalysisTreeDto; current: number } {
  const n: AnalysisTreeNodeDto[] = [];
  let cur = -1;
  const walk = (node: AnalysisNode, p: number) => {
    for (const child of node.children) {
      const i = n.length;
      const d: AnalysisTreeNodeDto = { p, u: child.uci };
      if (child.starred) d.s = true;
      if (child.evalText) d.e = child.evalText;
      if (child.glyph) d.g = child.glyph;
      if (child.evaluation) d.v = child.evaluation;
      if (child.comment) d.c = child.comment;
      n.push(d);
      if (child === current) cur = i;
      walk(child, i);
    }
  };
  walk(root, -1);
  const tree: AnalysisTreeDto = { n };
  if (root.starred) tree.s = true;
  if (root.comment) tree.c = root.comment;
  return { tree, current: cur };
}

/** Aus dem Verlauf zurück — Züge, die in ihrer Stellung nicht gehen, fallen samt Teilbaum weg. `nodes[i]` ist der
 *  Knoten zum Eintrag `i` (null, wenn er wegfiel). */
export function fromDto(fen: string, tree: AnalysisTreeDto | null | undefined): { root: AnalysisNode; nodes: (AnalysisNode | null)[] } {
  const root = createRoot(fen);
  if (tree?.s) root.starred = true;
  if (tree?.c) root.comment = tree.c;
  const nodes: (AnalysisNode | null)[] = [];
  for (const d of tree?.n ?? []) {
    const parent = d.p === -1 ? root : d.p >= 0 && d.p < nodes.length ? nodes[d.p] : null;
    const node = parent && d.u ? playUci(parent, d.u) : null;
    if (node && d.s) node.starred = true;
    if (node && d.e) node.evalText = d.e;
    if (node && d.g) node.glyph = d.g;
    if (node && d.v) node.evaluation = d.v;
    if (node && d.c) node.comment = d.c;
    if (node && d.b) node.addedBy = d.b;
    nodes.push(node);
  }
  return { root, nodes };
}

// ── Beschriftung ─────────────────────────────────────────────────────────────────────────────

/** Die Stellung VOR dem Zug des Knotens. */
function fenBefore(n: AnalysisNode): string {
  return n.parent ? n.parent.fen : n.fen;
}

export function moveNumberOf(fen: string): { number: number; white: boolean } {
  const parts = fen.split(' ');
  return { number: parseInt(parts[5] ?? '1', 10) || 1, white: whiteToMove(fen) };
}

/** „12.Nf3" bzw. „12…Nf6" — nur für die Anzeige, im PGN stehen drei Punkte. */
export function numberedSan(n: AnalysisNode): string {
  const { number, white } = moveNumberOf(fenBefore(n));
  return (white ? `${number}.` : `${number}…`) + n.san;
}

// ── Zugtabelle im Stil von Lichess ───────────────────────────────────────────────────────────

/** Eine Zeile der Tabelle: Zugnummer, Weiß, Schwarz — `null` = leer, „…" steht für eine unterbrochene Zeile. */
export interface MoveRow { kind: 'row'; number: number; white: AnalysisNode | 'gap' | null; black: AnalysisNode | 'gap' | null; }

/** Ein Stück einer Variante: ein Zug (mit oder ohne Nummer) oder eine Klammer für eine Untervariante. */
export type VariationToken =
  | { kind: 'move'; node: AnalysisNode; label: string }
  | { kind: 'open' }
  | { kind: 'close' };

/** Der Block unter einem Zug mit Varianten: je Variante eine Zeile. */
export interface VariationBlock { kind: 'variations'; lines: VariationToken[][]; }

export type MoveTableItem = MoveRow | VariationBlock;

/** Die Hauptlinie als Tabelle; wo sie sich verzweigt, unterbricht ein Block mit den Varianten die Zeile (wie Lichess:
 *  „1 | e4 | …", dann die Varianten zu 1.e4, dann „1 | … | c5"). */
export function buildMoveTable(root: AnalysisNode): MoveTableItem[] {
  const items: MoveTableItem[] = [];
  let row: MoveRow | null = null;   // offene Zeile, in die noch der schwarze Zug kommen kann
  for (let node = root; node.children.length > 0; node = node.children[0]) {
    const main = node.children[0];
    const { number, white } = moveNumberOf(node.fen);
    if (white) {
      row = { kind: 'row', number, white: main, black: null };
      items.push(row);
    } else if (row && row.number === number && row.black === null) {
      row.black = main;
    } else {
      row = { kind: 'row', number, white: 'gap', black: main };
      items.push(row);
    }
    const alts = node.children.slice(1);
    if (alts.length > 0) {
      // Folgt noch ein schwarzer Zug, steht er nach dem Block in einer eigenen Zeile hinter „…".
      if (white && main.children.length > 0) row.black = 'gap';
      items.push({ kind: 'variations', lines: alts.map(a => variationTokens(a)) });
      row = null;
    }
  }
  return items;
}

/** Eine Variante ab `start` als Zugfolge; die Geschwister eines Zugs der Variante stehen als Untervarianten in
 *  Klammern direkt hinter ihm („2…e6 3.g3 Nc6 (3…Na6 4.f5)"), danach geht es mit Zugnummer weiter. */
export function variationTokens(start: AnalysisNode): VariationToken[] {
  const tokens: VariationToken[] = [];
  let needNumber = true;
  for (let n: AnalysisNode | undefined = start; n; n = n.children[0]) {
    tokens.push({ kind: 'move', node: n, label: moveLabel(n, needNumber) });
    needNumber = false;
    const parent: AnalysisNode | null = n.parent;
    if (n !== start && parent && parent.children[0] === n && parent.children.length > 1) {
      for (const alt of parent.children.slice(1)) {
        tokens.push({ kind: 'open' }, ...variationTokens(alt), { kind: 'close' });
      }
      needNumber = true;
    }
  }
  return tokens;
}

function moveLabel(n: AnalysisNode, needNumber: boolean): string {
  const { number, white } = moveNumberOf(fenBefore(n));
  return white ? `${number}.${n.san}` : needNumber ? `${number}…${n.san}` : n.san;
}

// ── PGN mit Varianten ────────────────────────────────────────────────────────────────────────

export interface ParsedPgnTree { root: AnalysisNode; headers: Record<string, string>; }

/** Kommentarlänge je Zug — wie der Server (`AnalysisHistoryService.MaxCommentLength`). */
export const MAX_COMMENT_LENGTH = 4000;

/**
 * PGN in EINER Zeile (aus Chat oder E-Mail kopiert): Kopfeinträge auf eigene Zeilen — sonst gingen Namen, Ergebnis und eine
 * Ausgangsstellung (`FEN`) verloren. Gegenstück am Server: `PgnParser.BreakInlineHeaders`.
 */
export function breakInlineHeaders(pgn: string): string {
  return pgn.split(/\r?\n/).map(line => /^\s*\[\s*[A-Za-z]\w*\s+"[^"]*"\s*\]\s*\S/.test(line)
    ? line.replace(/\[\s*[A-Za-z]\w*\s+"[^"]*"\s*\]/g, tag => `\n${tag}\n`) : line).join('\n');
}

/**
 * Ein PGN samt Varianten (RAV) als Baum lesen — nur die ERSTE Partie. Kommentare hängen am Zug davor (vor dem ersten Zug: an der
 * Ausgangsstellung; am Anfang einer Variante: an deren erstem Zug), Pfeile/Kreise `[%cal]`/`[%csl]` bleiben darin, Uhren und
 * andere `[%…]`-Angaben fallen weg. Bewertungszeichen und NAGs werden zu `glyph`/`evaluation`, soweit das Brett sie kennt.
 * Wörter, die kein Zug sein können („e.p."), fallen weg; ein Zug, der in seiner Stellung nicht geht, beendet seine
 * Variante (der Rest der Variante wird übersprungen, die Linie davor bleibt). `null`, wenn die Hauptlinie gar keinen Zug
 * hat oder die Ausgangsstellung unlesbar ist.
 */
export function parsePgnTree(source: string): ParsedPgnTree | null {
  const pgn = breakInlineHeaders(source);
  const headers: Record<string, string> = {};
  const headerRe = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm;
  let m: RegExpExecArray | null;
  const firstMoves = pgn.search(/^\s*[^\s[]/m);   // Kopfzeilen einer zweiten Partie gehören nicht dazu
  while ((m = headerRe.exec(pgn))) {
    if (firstMoves >= 0 && m.index > firstMoves) break;
    if (!(m[1] in headers)) headers[m[1]] = m[2].replace(/\\(.)/g, '$1');
  }
  const fen = headers['FEN'] || new Chess().fen();
  try { new Chess(fen); } catch { return null; }
  // Eine Zeile, die nur aus `[%cal …]` besteht, ist keine Kopfzeile, sondern ein umbrochener Kommentar.
  const moveText = pgn.replace(/^\s*\[(?!%)[^\]]*\]\s*$/gm, ' ');
  const root = createRoot(fen);
  let cursor: AnalysisNode = root;
  let last: AnalysisNode | null = null;   // der zuletzt gespielte Knoten — eine Variante ersetzt SEINEN Zug
  let dead = 0;                             // > 0: nach einem ungültigen Zug bis zur passenden Klammer überspringen
  let intro = '';                           // Kommentar am Anfang einer Variante, bis ihr erster Zug kommt
  const stack: { cursor: AnalysisNode; last: AnalysisNode | null; dead: number }[] = [];
  for (const t of tokenize(moveText)) {
    if (t.kind === 'end') { if (stack.length === 0) break; continue; }
    if (t.kind === 'open') {
      stack.push({ cursor, last, dead });
      if (dead) { dead++; continue; }
      cursor = last?.parent ?? cursor;      // die Variante setzt dort an, wo der zuletzt gespielte Zug herkam
      last = null;
      intro = '';
      continue;
    }
    if (t.kind === 'close') {
      const s = stack.pop();
      if (s) { cursor = s.cursor; last = s.last; dead = s.dead; }
      if (intro) addComment(last ?? cursor, intro);   // „( {nur Text} )“
      intro = '';
      continue;
    }
    if (dead) continue;
    if (t.kind === 'comment') {
      if (last || stack.length === 0) addComment(last ?? cursor, t.text);
      else intro = `${intro} ${t.text}`.trim();
      continue;
    }
    if (t.kind === 'nag') {
      if (last) addNag(last, t.nag);
      continue;
    }
    const node = playSan(cursor, t.san);
    if (!node) { dead = 1; intro = ''; continue; }
    last = node;
    cursor = node;
    addComment(node, intro);
    intro = '';
  }
  if (root.children.length === 0) return null;
  return { root, headers };
}

function addComment(node: AnalysisNode, text: string): void {
  if (text) node.comment = (node.comment ? `${node.comment} ${text}` : text).slice(0, MAX_COMMENT_LENGTH);
}

function addNag(node: AnalysisNode, nag: number): void {
  node.glyph ??= NAG_GLYPH.get(nag);
  node.evaluation ??= NAG_EVAL.get(nag);
}

type PgnToken = { kind: 'open' } | { kind: 'close' } | { kind: 'end' } | { kind: 'comment'; text: string } | { kind: 'nag'; nag: number } | { kind: 'move'; san: string };

/** Was als Zug in Frage kommt: SAN (auch ohne „=" bei der Umwandlung), lange Notation, Rochade mit O oder 0. */
const MOVE_RE = /^(?:[PKQRBN]?[a-h]?[1-8]?x?-?[a-h][1-8](?:=?[QRBNqrbn])?|O-O(?:-O)?|0-0(?:-0)?)[+#]?$/;

function tokenize(text: string): PgnToken[] {
  const out: PgnToken[] = [];
  const comment = (raw: string) => {
    const clean = raw.replace(/\[%(?!c[as]l\s)[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean) out.push({ kind: 'comment', text: clean });
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '{' || ch === ';') {
      const j = text.indexOf(ch === '{' ? '}' : '\n', i);
      comment(text.slice(i + 1, j < 0 ? text.length : j));
      i = j < 0 ? text.length : j + 1;
      continue;
    }
    if (ch === '(' || ch === ')') { out.push({ kind: ch === '(' ? 'open' : 'close' }); i++; continue; }
    if (/\s/.test(ch)) { i++; continue; }
    let j = i + 1;
    while (j < text.length && !/[\s(){};$]/.test(text[j])) j++;
    const word = text.slice(i, j);
    i = j;
    if (/^\$\d+$/.test(word)) { out.push({ kind: 'nag', nag: +word.slice(1) }); continue; }
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(word)) { out.push({ kind: 'end' }); continue; }   // Ergebnis
    const [, san, marks] = /^(.*?)([!?]*)$/.exec(word.replace(/^\d+\.(\.\.)?/, '').replace(/^\.+/, ''))!;
    if (MOVE_RE.test(san)) out.push({ kind: 'move', san: san.replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O') });
    else if (san) continue;                                                    // Zugnummer, „e.p." …
    if (GLYPH_NAG[marks]) out.push({ kind: 'nag', nag: GLYPH_NAG[marks] });
  }
  return out;
}
