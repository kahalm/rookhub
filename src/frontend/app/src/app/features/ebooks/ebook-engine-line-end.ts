import { Chess, Square } from 'chess.js';
import { applyUci } from '../../shared/chess/puzzle-move.util';
import { pieceValue } from '../games/move-tactics.util';
import { StockfishTopMove } from '../puzzles/stockfish.service';

/**
 * Wo eine Engine-Lösung OHNE Matt endet — Spiegel von `Services/Ebooks/EbookEngineLineEnd.cs` (dort steht die Begründung
 * der Regel), Schwellen aus `EbookSolutionChecker`. Beide Seiten rechnen dieselben Fälle aus
 * `ebook-engine-line-end.cases.json` nach: Regel ändern = beide Dateien UND die Fälle.
 */
export const TOLERANCE_CP = 120;
export const STILL_WINNING_CP = 400;
/** So viele mehrdeutige Löserzüge hintereinander beenden die Linie. */
const MAX_OPEN = 2;

/** `EbookSolutionChecker.BookMoveOk`: Ist ein Zug gegenüber dem besten vertretbar? */
function moveOk(best: number, other: number): boolean {
  return best - other <= TOLERANCE_CP || other >= STILL_WINNING_CP;
}

/** Der Zug der Linie ist der beste, und der zweitbeste wäre nicht vertretbar. */
export function isOnlyGoodMove(top: readonly StockfishTopMove[], move: string): boolean {
  return top.length >= 2 && top[0].move === move && !moveOk(top[0].score, top[1].score);
}

/**
 * Ist der Löserzug an Stelle `i` (≥ 2) der einzig legale oder ein gewöhnliches Zurückschlagen? Gewöhnlich = der Gegner hat
 * eben auf diesem Feld geschlagen, und der Löser bekommt dort mindestens zurück, was er verloren hat (samt dem, was er mit
 * dem Zug davor auf dem Feld geholt hat).
 */
export function isForcedOrPlainRecapture(fen: string, line: readonly string[], i: number): boolean {
  const chess = new Chess(fen);
  const target = (k: number): Square => line[k].slice(2, 4) as Square;
  const taken: number[] = [];
  for (let k = 0; k <= i; k++) {
    const piece = chess.get(target(k));
    taken.push(piece && piece.color !== chess.turn() ? pieceValue(piece.type) : 0);
    if (k < i) applyUci(chess, line[k]);
  }
  if (chess.moves().length === 1) return true;
  if (target(i - 1) !== target(i) || taken[i - 1] === 0) return false;
  return taken[i] + (target(i - 2) === target(i) ? taken[i - 2] : 0) >= taken[i - 1];
}

/** Die Regel Zug für Zug, damit der Browser aufhören kann zu rechnen, sobald das Ende feststeht. */
export class EngineLineEnd {
  /** So viele Halbzüge bleiben stehen: immer ungerade, also Ende auf einem Löserzug. */
  keep = 1;
  private open = 0;

  constructor(private readonly fen: string) {}

  /** Löserzug `i` (≥ 2, gerade) beurteilen; `true` = die Linie ist zu Ende. `top` wird bei Selbstverständlichem nicht gebraucht. */
  judge(line: readonly string[], i: number, top: readonly StockfishTopMove[]): boolean {
    if (isForcedOrPlainRecapture(this.fen, line, i)) return false;
    if (isOnlyGoodMove(top, line[i])) { this.keep = i + 1; this.open = 0; return false; }
    return ++this.open === MAX_OPEN;
  }
}
