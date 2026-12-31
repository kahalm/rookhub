import { Chess } from 'chess.js';
import { isOwnLine } from '../../../shared/own-line-tag';
import { ParsedGame, START_FEN } from '../../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { chosenMoves, positionKey } from '../decisions/repertoire-decisions';
import { moveKey } from '../repertoire-learned-moves';
import { prettyMoveLabel } from '../repertoire-move-format.util';
import type { TakeContent } from '../take/take-moves';

export interface SupplementLine {
  moves: readonly string[];
  color: TrainColor;
  chapter: string;
  /** Dieselben Züge stehen inzwischen auch im Kurs. */
  inCourse: boolean;
}
/** Ein gewählter Zug, den das Repertoire an dieser Stellung nicht mehr hat. */
export interface LostChoice {
  move: string;
  /** Keiner der gewählten steht noch da: bis zur neuen Entscheidung lernt man dort alles. */
  open: boolean;
}

export function supplementLines({ lines, colorOf }: TakeContent): SupplementLine[] {
  const own = lines.filter(isOwnLine), course = lines.filter(l => !isOwnLine(l) && l.fens[0] === START_FEN);
  return own.map(line => {
    const moves = line.moves.map(m => m.san), color = colorOf(line);
    const inCourse = course.some(c => c.moves.length >= moves.length && colorOf(c) === color && line.moves.every((_, i) => moveKey(c, i) === moveKey(line, i)));
    return { moves, color, chapter: (line.headers['Black'] || '').trim(), inCourse };
  });
}

export function lostChoices({ lines, colorOf, decisions }: TakeContent): LostChoice[] {
  const open = new Map(Object.entries(decisions.choices).filter(([, c]) => c).map(([key, c]) => [key, chosenMoves(c)] as const));
  if (!open.size) return [];
  const at = new Map<string, { fen: string; ply: number; moves: Set<string> }>();
  for (const line of lines) {
    const color = colorOf(line);
    line.moves.forEach((_, ply) => {
      const key = positionKey(line.fens[ply], color);
      if (!open.has(key)) return;
      if (!at.has(key)) at.set(key, { fen: line.fens[ply], ply, moves: new Set() });
      at.get(key)!.moves.add(moveKey(line, ply));
    });
  }
  return [...at].flatMap(([key, { fen, ply, moves }]) => {
    const chosen = open.get(key)!, lost = chosen.filter(m => !moves.has(m));
    return lost.flatMap(uci => {
      try {
        const san = new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
        return [{ move: prettyMoveLabel(START_FEN, san, ply), open: lost.length === chosen.length }];
      } catch { return []; }
    });
  });
}
