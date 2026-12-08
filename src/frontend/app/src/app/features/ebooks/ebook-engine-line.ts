import { signal } from '@angular/core';
import { Chess } from 'chess.js';
import { applyUci } from '../../shared/chess/puzzle-move.util';
import { uciOf } from '../games/move-tactics.util';
import { StockfishResult, StockfishService, StockfishTopMove } from '../puzzles/stockfish.service';
import { EngineLineEnd } from './ebook-engine-line-end';

/** Höchstens so viele Halbzüge rechnet die Stockfish-Lösung im Browser; nur ein Matt des Lösers geht weiter. */
export const ENGINE_SOLUTION_PLIES = 7;
const DEPTH = 16;
/** Deckel je Suche „ist der Löserzug eindeutig?“ (zwei Linien) — greift nur auf langsamen Geräten (Handy, Boox). */
export const UNIQUE_MOVE_TIME_MS = 1500;

/** So viel länger als angekündigt darf ein Matt werden (Tiefe 16 findet nicht immer den kürzesten Weg). */
const MATE_SLACK_PLIES = 6;

type LineEngine = Pick<StockfishService, 'getBestMove' | 'getTopMoves'>;

/**
 * Bester Zug, Antwort, … ab `fen` (Löser am Zug). Ohne Matt endet die Linie am letzten eindeutigen Löserzug
 * ({@link EngineLineEnd}, dieselbe Regel wie im Server). Ab dem zweiten Löserzug liefert EINE Suche mit zwei Linien den Zug
 * und die Eindeutigkeit; steht das Ende fest, wird nicht weitergerechnet. Ganz bleibt die Linie (bis
 * {@link ENGINE_SOLUTION_PLIES}), wenn die Stellung ein Matt ist oder die Eindeutigkeitsprüfung scheitert.
 * Setzt der Löser matt, geht sie bis zum Matt; kommt es nicht zustande, bleiben die ersten {@link ENGINE_SOLUTION_PLIES}.
 */
export async function buildEngineLine(engine: LineEngine, fen: string, signal?: AbortSignal): Promise<string[]> {
  const chess = new Chess(fen);
  const end = new EngineLineEnd(fen);
  const line: string[] = [];
  const solver = chess.turn();
  let shorten = true;
  let maxPlies = ENGINE_SOLUTION_PLIES;
  while (line.length < maxPlies && !chess.isGameOver()) {
    const i = line.length;
    const solverMove = i >= 2 && i % 2 === 0;
    const legal = chess.moves({ verbose: true });
    let move = i > 0 && legal.length === 1 ? uciOf(legal[0]) : '';   // nichts zu rechnen
    let top: StockfishTopMove[] = [];
    if (!move && solverMove && shorten) {
      try {
        top = await engine.getTopMoves(chess.fen(), 2, DEPTH, UNIQUE_MOVE_TIME_MS, signal);
        move = top[0]?.move ?? '';
      } catch (e) {
        if (signal?.aborted) throw e;
      }
      if (!move) shorten = false;
    }
    if (!move) {
      let r: StockfishResult;
      try {
        r = await engine.getBestMove(chess.fen(), DEPTH, signal);
      } catch (e) {
        if (signal?.aborted || i < ENGINE_SOLUTION_PLIES) throw e;
        break;   // die ersten Züge stehen schon
      }
      if (!r?.move) break;
      move = r.move;
      const mate = (r.score?.mate ?? 0) * (solver === 'w' ? 1 : -1);   // > 0: der Löser setzt matt
      if (i === 0) {
        if (r.score?.mate != null) shorten = false;
        if (mate > 0) maxPlies = Math.max(ENGINE_SOLUTION_PLIES, 2 * mate - 1 + MATE_SLACK_PLIES);
      } else if (i % 2 === 0 && mate <= 0) maxPlies = ENGINE_SOLUTION_PLIES;   // Matt aus den Augen verloren
      if (i >= maxPlies) break;
    }
    applyUci(chess, move);
    line.push(move);
    if (solverMove && shorten && end.judge(line, i, top)) break;
  }
  if (shorten) return line.slice(0, end.keep);
  return chess.isCheckmate() ? line : line.slice(0, ENGINE_SOLUTION_PLIES);
}

export interface EbookEngineLineDeps {
  stockfish: LineEngine;
  /** Stockfish ist ausgefallen. */
  failed: () => void;
  /** Neu zeichnen. */
  changed: () => void;
}

/** „Stockfish jetzt“ des Buchbretts: die Linie des offenen Diagramms und der Lauf, der sie rechnet. */
export class EbookEngineLine {
  /** Die Linie (UCI), sobald gerechnet; `null` = noch nicht / läuft. */
  readonly line = signal<string[] | null>(null);
  readonly busy = signal(false);
  private run: AbortController | null = null;

  constructor(private readonly deps: EbookEngineLineDeps) {}

  /** Linie rechnen; `true` = sie steht jetzt in {@link line}. Läuft schon ein Lauf, meldet sich nur der. „Gegner zuerst“
   *  (`lead`): gerechnet wird ab der Stellung NACH dem Gegnerzug — auch hier löst nicht die Verliererseite. */
  async compute(fen: string, lead: readonly string[]): Promise<boolean> {
    if (this.run) return false;
    const run = this.run = new AbortController();
    this.busy.set(true);
    try {
      const chess = new Chess(fen);
      for (const u of lead) applyUci(chess, u);
      const line = await buildEngineLine(this.deps.stockfish, chess.fen(), run.signal);
      if (run.signal.aborted) return false;
      this.line.set(line);
      return line.length > 0;
    } catch {
      if (!run.signal.aborted) this.deps.failed();
      return false;
    } finally {
      if (this.run === run) { this.run = null; this.busy.set(false); }
      this.deps.changed();
    }
  }

  /** Laufende Rechnung abbrechen; eine fertige Linie bleibt. */
  stop(): void {
    const run = this.run;
    this.run = null;
    this.busy.set(false);
    run?.abort();
  }

  /** Anderes Diagramm (oder andere Aufgabe im selben): abbrechen und die Linie vergessen. */
  reset(): void {
    this.stop();
    this.line.set(null);
  }
}
