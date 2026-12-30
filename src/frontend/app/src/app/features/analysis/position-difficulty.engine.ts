import { Chess } from 'chess.js';
import { whiteToMove } from '../../shared/chess/fen-side';
import type { StockfishService } from '../puzzles/stockfish.service';

/** Linie, wie `/api/position-character` sie nimmt: Sicht von Weiß, genau eines von `cp` und `mate`. */
export interface RatedLine { uci: string; cp?: number; mate?: number; }
export interface RatedPosition { fen: string; lines: RatedLine[]; }

/** So viele Halbzüge der Hauptvariante zählen beim Vergleich, also drei Züge je Seite. */
export const SIDES_PLIES = 6;
/** Damit sind die Stufen am Server gemessen: fünf Linien, etwa diese Tiefe. */
const SIDES_LINES = 5, SIDES_DEPTH = 12, SIDES_TIME_MS = 2500;
const MOVE_DEPTH = 14, MOVE_TIME_MS = 1500;

/** Einen einzelnen Zug bewerten; `null`, wenn die Engine nichts meldet. */
export async function rateMove(engine: StockfishService, fen: string, uci: string, signal: AbortSignal): Promise<RatedLine | null> {
  const board = new Chess(fen);
  play(board, uci);
  if (board.isCheckmate()) return { uci, mate: whiteToMove(fen) ? 1 : -1 };
  if (board.isGameOver()) return { uci, cp: 0 };
  const r = await engine.evaluate(board.fen(), MOVE_DEPTH, MOVE_TIME_MS, signal);
  if (!r) return null;
  return r.mate !== undefined ? { uci, mate: r.mate } : { uci, cp: r.cp ?? 0 };
}

/** Der Hauptvariante folgen und jede Stellung mit fünf Linien rechnen; endet die Partie vorher, sind es weniger. */
export async function rateMainLine(engine: StockfishService, fen: string, signal: AbortSignal, step: (done: number) => void): Promise<RatedPosition[]> {
  const board = new Chess(fen), positions: RatedPosition[] = [];
  for (let i = 0; i < SIDES_PLIES && !board.isGameOver(); i++) {
    const at = board.fen(), side = whiteToMove(at) ? 1 : -1;
    const top = (await engine.getTopMoves(at, SIDES_LINES, SIDES_DEPTH, SIDES_TIME_MS, signal)).filter((t, n, all) => t && all.findIndex(o => o?.move === t.move) === n);   // am Zeitlimit kann ein Zug doppelt stehen
    if (signal.aborted) throw new Error('aborted');
    if (!top.length) break;
    positions.push({ fen: at, lines: top.map(t => ({ uci: t.move, ...score(t.score, side) })) });
    play(board, top[0].move);
    step(i + 1);
  }
  return positions;
}

/** `StockfishTopMove.score`: Matt in n steht als ±(10000 − n). */
function score(value: number, side: 1 | -1): { cp: number } | { mate: number } {
  if (Math.abs(value) < 9000) return { cp: side * value || 0 };
  return { mate: side * (value > 0 ? 10_000 - value : -(10_000 + value)) };
}

function play(board: Chess, uci: string): void {
  board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
}
