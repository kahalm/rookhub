import { Chess } from 'chess.js';
import type { ReadingCursor } from './reading-cursor';
import { DraftLine, ReadingLine, readingMove, withOwnComment } from './reading.util';

/** Zeichen und Kommentar an einem Zug. */
export interface OwnNote { sign?: string | null; evaluation?: string | null; comment?: string | null }

/** Was man selbst zu einer Linie gespielt und geschrieben hat, je Zugfolge ab ihrer Ausgangsstellung. */
export interface OwnMoves {
  paths: readonly (readonly string[])[];
  /** Schlüssel: {@link pathKey}. */
  notes: ReadonlyMap<string, OwnNote>;
}
export const NO_OWN_MOVES: OwnMoves = { paths: [], notes: new Map() };

export const pathKey = (path: readonly string[]): string => path.join(' ');
export const noteLabel = (n: OwnNote): string => [n.sign, n.evaluation, n.comment].filter(Boolean).join(' ');
const plain = (san: string) => san.replace(/[+#!?]+$/, '');
const same = (a: string, b: string) => plain(a) === plain(b);
export const samePath = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((m, i) => same(m, b[i]));
export const startsWith = (path: readonly string[], start: readonly string[]): boolean => start.length <= path.length && start.every((m, i) => same(m, path[i]));

export interface Place { line: number; index: number }

/** Der nächste Zug `san` hinter `at` (Halbzüge der Linie, 0 = vor dem ersten); `null` = steht dort nicht. */
function follow(lines: readonly ReadingLine[], line: number, at: number, san: string): { line: number; at: number } | null {
  const next = lines[line].moves[at];
  if (next && same(next.san, san)) return { line, at: at + 1 };
  const id = (next ? next.alternatives : at === 0 ? lines[line].loose : []).find(v => lines[v].moves[0] && same(lines[v].moves[0].san, san));
  return id === undefined ? null : { line: id, at: 1 };
}

/** Wo eine Zugfolge in der Linie samt Varianten steht. */
export function placeOf(lines: readonly ReadingLine[], path: readonly string[]): Place | null {
  let here = { line: 0, at: 0 };
  for (const san of path) {
    const next = follow(lines, here.line, here.at, san);
    if (!next) return null;
    here = next;
  }
  return { line: here.line, index: here.at - 1 };
}

/** Züge ab der Ausgangsstellung bis zu einer Stelle, durch die Varianten hindurch. */
export function pathAt(lines: readonly ReadingLine[], { line, index }: Place): string[] {
  const l = lines[line], before = l.parent === null ? [] : pathAt(lines, { line: l.parent, index: l.at - 1 });
  return [...before, ...l.moves.slice(0, index + 1).map(m => m.san)];
}
export const pathOfCursor = (c: ReadingCursor): string[] => pathAt(c.lines(), { line: c.lineId(), index: c.index() });

/** Die Linie mit den eigenen Zügen als Varianten und den eigenen Notizen hinter den Kommentaren. Unspielbares bleibt weg. */
export function withOwnMoves(base: readonly ReadingLine[], own: OwnMoves): readonly ReadingLine[] {
  if (!own.paths.length && !own.notes.size) return base;
  const lines = base.map(l => ({ ...l, loose: [...l.loose], moves: l.moves.map(m => ({ ...m, alternatives: [...m.alternatives] })) })) as DraftLine[];
  for (const path of own.paths) addPath(lines, path);
  for (const [key, note] of own.notes) {
    const text = noteLabel(note), path = key ? key.split(' ') : [], at = text ? placeOf(lines, path) : null;
    if (!at) continue;
    const move = lines[at.line].moves[at.index];
    if (move) move.comment = withOwnComment(move.comment, text); else lines[0].intro = withOwnComment(lines[0].intro, text);
  }
  return lines;
}

function addPath(lines: DraftLine[], path: readonly string[]): void {
  let here = { line: 0, at: 0 };
  for (const san of path) {
    const next = follow(lines, here.line, here.at, san);
    if (next) { here = next; continue; }
    const line = lines[here.line], fen = here.at ? line.moves[here.at - 1].fen : line.startFen;
    let played;
    try { const chess = new Chess(fen), m = chess.move(san); played = { ...readingMove(m.san, fen, chess.fen(), m.from, m.to, []), own: true }; } catch { return; }
    const replaced = line.moves[here.at];
    if (!replaced) { line.moves.push(played); here = { line: here.line, at: here.at + 1 }; continue; }
    const id = lines.push({ parent: here.line, at: here.at, startFen: fen, intro: '', introArrows: [], moves: [played], loose: [] }) - 1;
    replaced.alternatives.push(id);
    here = { line: id, at: 1 };
  }
}

/** `path` dazu; was darin schon enthalten ist, fällt weg. */
export function addOwnPath(paths: OwnMoves['paths'], path: readonly string[]): OwnMoves['paths'] {
  return paths.some(p => startsWith(p, path)) ? paths : [...paths.filter(p => !startsWith(path, p)), path];
}

/** Ohne den letzten Zug von `path` und alles dahinter; der Rest davor bleibt stehen, soweit `keep` ihn will. */
export function removeOwnPath(paths: OwnMoves['paths'], path: readonly string[], keep: (rest: readonly string[]) => boolean): OwnMoves['paths'] {
  const rest = path.slice(0, -1), left = paths.filter(p => !startsWith(p, path));
  return rest.length && left.length < paths.length && keep(rest) ? addOwnPath(left, rest) : left;
}
