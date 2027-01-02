import { AnalysisNode, AnalysisTreeDto, mainline, moveNumberOf, parsePgnTree, toDto } from './analysis-tree';
import { gameClockTimes, mainlineClocks } from './analysis-clock-times';
import { flatNodes } from './line-study.util';
import { EVAL_NAG, GLYPH_NAG } from './pgn-nags';
import { pgnFileName } from '../../shared/pgn-export.util';

/**
 * Das Analysebrett als PGN (Wunsch 2026-11-09): Kopfdaten aus dem kleinen Dialog + Zugbaum samt Varianten, Symbolen und
 * Kommentaren. Rein, ohne Angular — Gegenstück zu `parsePgnTree` (analysis-tree.ts).
 *
 * Tief wird nur über Varianten verschachtelt: entlang einer Linie läuft die Schleife, so dass auch lange Partien nicht an
 * einer Rekursionsgrenze scheitern.
 */
export const PGN_RESULTS = ['*', '1-0', '0-1', '1/2-1/2'] as const;
export type PgnResult = (typeof PGN_RESULTS)[number];

export interface GameDetails {
  white: string;
  black: string;
  result: PgnResult;
  /** „YYYY-MM-DD" (Datumsfeld), `''` = keins. */
  date: string;
  event: string;
  round: string;
  /** Unvollständiges Datum aus dem geladenen PGN („2024.??.??"): gilt, solange das Feld leer bleibt. */
  rawDate?: string;
  /** Aus dem geladenen PGN mitgenommen — im Dialog nicht zu sehen. */
  site?: string;
  /** Bedenkzeit (`TimeControl`) aus dem geladenen PGN, mitgenommen wie `site` (1.080.0). */
  timeControl?: string;
}

const STANDARD_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
const FULL_DATE = /^(\d{4})\.(\d{2})\.(\d{2})$/;

/** PGN-Platzhalter („?", „??", „-") zählen als leer. */
function known(v: string | undefined): string {
  const t = (v ?? '').trim();
  return !t || /^(\?+|-)$/.test(t) ? '' : t;
}

/** Vorbelegung des Dialogs aus den Kopfdaten eines geladenen PGN (`null` = nichts geladen). */
export function detailsFromHeaders(h: Record<string, string> | null | undefined): GameDetails {
  const rawResult = (h?.['Result'] ?? '').trim();
  const rawDate = (h?.['Date'] ?? '').trim();
  const full = FULL_DATE.exec(rawDate);
  const hasYear = /^\d{4}/.test(rawDate);
  return {
    white: known(h?.['White']),
    black: known(h?.['Black']),
    result: (PGN_RESULTS as readonly string[]).includes(rawResult) ? rawResult as PgnResult : '*',
    date: full ? `${full[1]}-${full[2]}-${full[3]}` : '',
    event: known(h?.['Event']),
    round: known(h?.['Round']),
    rawDate: !full && hasYear ? rawDate : undefined,
    site: known(h?.['Site']) || undefined,
    timeControl: known(h?.['TimeControl']) || undefined,
  };
}

/** Beginnt der Baum in der Grundstellung? (Halbzug- und Zugzähler zählen nicht.) */
export function isStandardStart(root: AnalysisNode): boolean {
  return root.fen.split(' ').slice(0, 4).join(' ') === STANDARD_START;
}

function tag(name: string, value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `[${name} "${clean}"]`;
}

/** Sekunden → `h:mm:ss` wie der Server (`PgnClock.Format`). */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** Uhr je Knoten (nur Partiezüge der Hauptlinie, siehe `mainlineClocks`). */
export type NodeClocks = ReadonlyMap<AnalysisNode, number>;

/** Eine Form für `[%cal]` (Pfeil, mit `d`) bzw. `[%csl]` (Feld); Farbe als PGN-Buchstabe. */
export interface PgnShape { o: string; d?: string | null; color: 'G' | 'R' | 'Y' | 'B'; }
/** Formen je Knoten (Analyseraum, Phase 2); die Wurzel = vor dem ersten Zug. */
export type NodeShapes = ReadonlyMap<AnalysisNode, readonly PgnShape[]>;

/** `[%csl Gd5][%cal Ge7e5,Rg8f6]` — leer, wenn keine Formen. */
export function shapeTags(shapes: readonly PgnShape[] | undefined): string {
  const circles = (shapes ?? []).filter(x => !x.d).map(x => `${x.color}${x.o}`);
  const arrows = (shapes ?? []).filter(x => !!x.d).map(x => `${x.color}${x.o}${x.d}`);
  return (circles.length ? `[%csl ${circles.join(',')}]` : '') + (arrows.length ? `[%cal ${arrows.join(',')}]` : '');
}

/** `toDto`, Pfeile und Kreise der Knoten als `[%cal]`/`[%csl]` in ihren Kommentaren. */
export function treeWithShapes(root: AnalysisNode, shapes: NodeShapes | null | undefined): AnalysisTreeDto {
  const { tree } = toDto(root);
  const note = (node: AnalysisNode) => [shapeTags(shapes?.get(node)), node.comment].filter(Boolean).join(' ');
  if (note(root)) tree.c = note(root);
  flatNodes(root).forEach((node, i) => { if (note(node)) tree.n![i].c = note(node); });
  return tree;
}

/** Kommentartext ohne Klammern und Zeilenumbrüche (PGN-Kommentar). */
function cleanComment(text: string | undefined): string {
  return text?.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim() ?? '';
}

function moveWords(node: AnalysisNode, withNumber: boolean, out: string[], clocks?: NodeClocks, shapes?: NodeShapes): void {
  const before = node.parent!.fen;
  const { number, white } = moveNumberOf(before);
  if (white) out.push(`${number}.`);
  else if (withNumber) out.push(`${number}...`);
  out.push(node.san);
  if (node.glyph && GLYPH_NAG[node.glyph]) out.push(`$${GLYPH_NAG[node.glyph]}`);
  if (node.evaluation && EVAL_NAG[node.evaluation]) out.push(`$${EVAL_NAG[node.evaluation]}`);
  const comment = [shapeTags(shapes?.get(node)), cleanComment(node.comment)].filter(Boolean).join(' ');
  const clk = clocks?.get(node);
  if (clk != null) out.push(`{[%clk ${clockText(clk)}]}`);
  if (comment) out.push(`{${comment}}`);
}

/** Hat der Knoten einen Kommentarblock (Text oder Formen)? Dann braucht der nächste schwarze Zug wieder „1...“. */
function hasNote(node: AnalysisNode, shapes?: NodeShapes): boolean {
  return !!node.comment || (shapes?.get(node)?.length ?? 0) > 0;
}

/** `first` (unter `parent`) und alles dahinter; Geschwister eines Hauptzugs stehen als `( … )` direkt hinter ihm. */
function writeLine(parent: AnalysisNode, first: AnalysisNode, out: string[], mainlineOnly: boolean, clocks?: NodeClocks,
  shapes?: NodeShapes): void {
  let node = parent;
  let next: AnalysisNode | undefined = first;
  let needNumber = true;
  while (next) {
    moveWords(next, needNumber, out, clocks, shapes);
    needNumber = hasNote(next, shapes);   // eine reine Uhr braucht kein „1...“ danach (wie das gespeicherte PGN)
    if (!mainlineOnly && node.children[0] === next && node.children.length > 1) {
      for (const alt of node.children.slice(1)) {
        out.push('(');
        writeLine(node, alt, out, false, clocks, shapes);
        out.push(')');
      }
      needNumber = true;
    }
    node = next;
    next = node.children[0];
  }
}

function moveText(root: AnalysisNode, mainlineOnly: boolean, clocks?: NodeClocks, shapes?: NodeShapes): string[] {
  const out: string[] = [];
  // Kommentar/Formen zur Ausgangsstellung stehen vor dem ersten Zug.
  const lead = [shapeTags(shapes?.get(root)), cleanComment(root.comment)].filter(Boolean).join(' ');
  if (lead) out.push(`{${lead}}`);
  if (root.children[0]) writeLine(root, root.children[0], out, mainlineOnly, clocks, shapes);
  return out;
}

/** Umbruch bei 80 Zeichen; Klammern kleben am Nachbarwort. */
function wrap(words: string[]): string {
  const text = words.join(' ').replace(/\( /g, '(').replace(/ \)/g, ')');
  const lines: string[] = [];
  let line = '';
  for (const w of text.split(' ')) {
    if (line && line.length + 1 + w.length > 80) { lines.push(line); line = w; }
    else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

/**
 * Der Baum als PGN. `mainlineOnly`: nur die Hauptlinie — für „Meine Partien" und die Vereinsdatenbank, die ohnehin nur
 * sie übernehmen (Server `PgnParser.TryExtractUciMainline`). `clocks`: notierte Uhren der geladenen Partie, als
 * `{[%clk h:mm:ss]}` hinter dem Zug (1.080.0 — vorher fielen sie beim Herunterladen/Speichern weg). `shapes`: Pfeile und
 * Kreise je Knoten als `[%cal]`/`[%csl]` im Kommentar (Analyseraum, 1.084.0).
 */
export function treeToPgn(root: AnalysisNode, details: GameDetails,
  opts: { mainlineOnly?: boolean; clocks?: NodeClocks; shapes?: NodeShapes } = {}): string {
  const date = details.date ? details.date.replace(/-/g, '.') : details.rawDate || '????.??.??';
  const headers = [
    tag('Event', details.event.trim() || '?'),
    tag('Site', details.site?.trim() || '?'),
    tag('Date', date),
    tag('Round', details.round.trim() || '?'),
    tag('White', details.white.trim() || '?'),
    tag('Black', details.black.trim() || '?'),
    tag('Result', details.result),
  ];
  if (details.timeControl?.trim()) headers.push(tag('TimeControl', details.timeControl.trim()));
  if (!isStandardStart(root)) headers.push(tag('SetUp', '1'), tag('FEN', root.fen));
  return `${headers.join('\n')}\n\n${wrap([...moveText(root, !!opts.mainlineOnly, opts.clocks, opts.shapes), details.result])}\n`;
}

/** Kopfzeilen am Anfang eines PGN. */
const HEADER_BLOCK = /^\uFEFF?\s*(?:\[\w+\s+"(?:[^"\\]|\\.)*"\]\s*)+/;

/** Das PGN einer Partie mit den Zügen eines Baums statt der eigenen: alle Kopfzeilen und die Uhren bleiben. */
export function pgnWithTree(pgn: string, root: AnalysisNode): string {
  const parsed = parsePgnTree(pgn);
  const headers = (HEADER_BLOCK.exec(pgn)?.[0] ?? '').trim();
  // Ohne die Kopfzeilen: an maskierten Anführungszeichen darin scheitert der Leser der Uhren (chess.js).
  const plain = parsed ? `[SetUp "1"]\n[FEN "${parsed.root.fen}"]\n\n${pgn.replace(HEADER_BLOCK, '')}` : '';
  const clocks = parsed ? mainlineClocks(root, gameClockTimes(plain, parsed.root, mainline(parsed.root))) : undefined;
  const words = [...moveText(root, false, clocks), parsed?.headers['Result'] || '*'];
  return `${headers}\n\n${wrap(words)}\n`.trimStart();
}

/** Dateiname „Weiss_Schwarz_2026_11_09.pgn"; ohne Namen „analyse.pgn". */
export function gameFileName(d: GameDetails): string {
  const names = [d.white.trim(), d.black.trim()].filter(Boolean).join(' ');
  return pgnFileName(names || 'analyse', d.date);
}
