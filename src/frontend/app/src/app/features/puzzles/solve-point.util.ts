import { applyUci, tryLoadFen } from '../../shared/chess/puzzle-move.util';

/** Zeit und höchste Tipp-Stufe, als der Löser nach `n` Halbzügen der Linie stand (Schlüssel = n). */
export type SolveSplits = Record<number, { seconds: number; hints: number }>;

/** Der gemeldete, gescheiterte Versuch der offenen Aufgabe — Grundlage der Umwertung durch „Ab hier gelöst“. */
export interface FailedAttempt {
  puzzleId: number;
  cycle: number;
  timeSeconds: number;
  hintsUsed: number;
  /** So viele Halbzüge der Linie standen beim (ersten gewerteten) Fehler richtig auf dem Brett. */
  completed: number;
  splits: SolveSplits;
}

/** Halbzug-Stand `end` als Lösungspunkt: nach einem eigenen Zug; der letzte eigene Zug heißt „ganze Linie“ (= `length`).
 *  Gegnerzüge und das Vorspiel → null. Gegenstück: `WoodpeckerService.IsSolvePoint`. */
export function solvePointAt(end: number, length: number, startPly: number): number | null {
  const first = startPly < 0 ? 0 : startPly + 1;
  if (end <= first || end > length) return null;
  if (end === length) return length;
  if ((end - 1 - first) % 2 !== 0) return null;
  return end + 2 > length ? length : end;
}

/** Wertung des gescheiterten Versuchs, wenn die Aufgabe nach `end` Halbzügen gelöst ist: gelöst nur, wenn der Fehler
 *  danach kam und bis dahin nicht alle drei Tipps zu einem Zug geholt waren („Correct (kind of)“). */
export function regradeAttempt(a: FailedAttempt, end: number): { solved: boolean; seconds: number; hints: number } {
  const split = a.splits[end] ?? { seconds: a.timeSeconds, hints: a.hintsUsed };
  return { solved: end <= a.completed && split.hints < 3, ...split };
}

/** Zug Nr. `end` der Linie mit Zugnummer („4.Qxf6“, „12…Rd1+“), englische SAN. */
export function lineMoveLabel(fen: string, moves: readonly string[], end: number): string {
  const chess = tryLoadFen(fen);
  if (!chess) return '';
  try {
    for (const uci of moves.slice(0, end - 1)) applyUci(chess, uci);
    const nr = `${chess.moveNumber()}${chess.turn() === 'w' ? '.' : '…'}`;
    return nr + applyUci(chess, moves[end - 1]).san;
  } catch { return ''; }
}

/** Zeile „Gelöst ab …“ der Durchsicht: gültiger Punkt als Zug (leer = ganze Linie) und was die gezeigte Stelle ergäbe
 *  (`candidate` null = kein eigener Zug oder schon der gültige Punkt). */
export interface SolvePointRow { move: string; candidate: number | null; whole: boolean; }
export function solvePointRow(fen: string, moves: readonly string[], startPly: number, reviewIndex: number, current: number): SolvePointRow {
  const at = solvePointAt(reviewIndex + Math.max(0, startPly), moves.length, startPly);
  return { move: current < moves.length ? lineMoveLabel(fen, moves, current) : '', candidate: at === current ? null : at,
           whole: at === moves.length };
}
