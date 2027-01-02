import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { sanFrom } from '../../shared/reading/comment-lines';
import type { ReadingCursor } from '../../shared/reading/reading-cursor';
import type { CommentPart } from '../../shared/reading/reading.util';

/** Züge ab der Grundstellung; `fens[i]` = Stellung nach `i` Zügen. */
interface Walk { sans: string[]; fens: string[] }

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq';
const position = (fen: string) => fen.split(' ', 3).join(' ');

/** Züge bis zur gezeigten Stellung der Linie, auch zu einem Zug aus ihrem Kommentar; `null` = nicht ab der Grundstellung.
 *  Steht etwas anderes auf dem Brett (Fehlzug), gilt `ply`. */
export function pathInLine(line: ParsedGame, fen: string, ply: number, part: CommentPart | null, parts: readonly CommentPart[]): string[] | null {
  const walk = { sans: line.moves.map(m => m.san), fens: line.fens }, at = line.fens.indexOf(fen);
  return pathOf(walk, at < 0 ? ply : at, part, parts);
}

/** Die ersten `end` Züge einer Linie; `null` = nicht ab der Grundstellung. */
export function movesTo(line: { startFen: string; moves: readonly { san: string }[] }, end: number): string[] | null {
  return position(line.startFen) === START ? line.moves.slice(0, end).map(m => m.san) : null;
}
/** Zug der Hauptlinie, bei dem man steht, auch wenn man gerade eine Variante ansieht. */
export const mainPath = (cursor: ReadingCursor): string[] | null => movesTo(cursor.lines()[0], cursor.mainIndex() + 1);

/** Dasselbe für die Leseansicht, durch Varianten hindurch. */
export function pathInReading(cursor: ReadingCursor): string[] | null {
  return position(cursor.lines()[0].startFen) === START ? pathShown(cursor) : null;
}
/** Bis zum Zug im Text, auch wenn gerade einer aus dem Kommentar oder ein eigener auf dem Brett steht: nur diese kennt der Gesamtbaum. */
export function pathWritten(cursor: ReadingCursor): string[] | null {
  const lines = cursor.lines();
  const to = (id: number, end: number): string[] => [...(lines[id].parent === null ? [] : to(lines[id].parent!, lines[id].at)), ...lines[id].moves.slice(0, end).map(m => m.san)];
  return position(lines[0].startFen) === START ? to(cursor.lineId(), cursor.index() + 1) : null;
}
/** Züge ab der Ausgangsstellung der Linie, welche das auch ist. */
export function pathShown(cursor: ReadingCursor): string[] {
  const lines = cursor.lines(), walk: Walk = { sans: [], fens: [] };
  const add = (id: number, end: number) => {
    const line = lines[id];
    if (line.parent === null) walk.fens.push(line.startFen); else add(line.parent, line.at);
    for (const m of line.moves.slice(0, end)) { walk.sans.push(m.san); walk.fens.push(m.fen); }
  };
  add(cursor.lineId(), cursor.index() + 1);
  const shown = walk.sans.length;
  // Ein Kommentar darf auch auf spätere Züge Bezug nehmen.
  for (const m of cursor.line().moves.slice(cursor.index() + 1)) { walk.sans.push(m.san); walk.fens.push(m.fen); }
  return pathIn(walk, shown, cursor.part(), cursor.parts());
}

function pathOf(walk: Walk, shown: number, part: CommentPart | null, parts: readonly CommentPart[]): string[] | null {
  return position(walk.fens[0]) === START ? pathIn(walk, shown, part, parts) : null;
}
function pathIn(walk: Walk, shown: number, part: CommentPart | null, parts: readonly CommentPart[]): string[] {
  return (part && pathToPart(part, parts, walk)) ?? walk.sans.slice(0, shown);
}

/** Der Kommentarzug schließt an einen früheren im selben Kommentar an, sonst an die Linie. */
function pathToPart(part: CommentPart, parts: readonly CommentPart[], walk: Walk): string[] | null {
  for (let i = parts.indexOf(part) - 1; i >= 0; i--) {
    const san = parts[i].fen && sanFrom(parts[i].fen!, part), before = san && pathToPart(parts[i], parts, walk);
    if (san && before) return [...before, san];
  }
  for (let i = walk.fens.length - 1; i >= 0; i--) {
    const san = sanFrom(walk.fens[i], part);
    if (san) return [...walk.sans.slice(0, i), san];
  }
  return null;
}
