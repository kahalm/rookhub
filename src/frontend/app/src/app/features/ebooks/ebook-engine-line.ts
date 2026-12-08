import { signal } from '@angular/core';
import { Chess } from 'chess.js';
import { applyUci } from '../../shared/chess/puzzle-move.util';
import { StockfishService } from '../puzzles/stockfish.service';

/** So viele Halbzüge rechnet die Stockfish-Lösung im Browser. */
export const ENGINE_SOLUTION_PLIES = 7;

export interface EbookEngineLineDeps {
  stockfish: Pick<StockfishService, 'getBestMove'>;
  /** Stockfish ist ausgefallen. */
  failed: () => void;
  /** Neu zeichnen. */
  changed: () => void;
}

/** „Stockfish jetzt“ des Buchbretts, aus `EbookBoardComponent` herausgezogen (Regel „große Dateien beim Anfassen verkleinern“). */
export class EbookEngineLine {
  /** Die Linie (UCI), sobald gerechnet; `null` = noch nicht / läuft. */
  readonly line = signal<string[] | null>(null);
  readonly busy = signal(false);

  constructor(private readonly deps: EbookEngineLineDeps) {}

  /** Bester Zug, Antwort, … bis {@link ENGINE_SOLUTION_PLIES} Halbzüge oder Partieende. „Gegner zuerst“ (`lead`): gerechnet
   *  wird ab der Stellung NACH dem Gegnerzug — auch hier löst nicht die Verliererseite. */
  async compute(fen: string, lead: readonly string[], current: () => boolean): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const chess = new Chess(fen);
      for (const u of lead) applyUci(chess, u);
      const line: string[] = [];
      for (let i = 0; i < ENGINE_SOLUTION_PLIES && !chess.isGameOver(); i++) {
        const r = await this.deps.stockfish.getBestMove(chess.fen(), 16);
        if (!current() || !r?.move) break;
        applyUci(chess, r.move);
        line.push(r.move);
      }
      if (current()) this.line.set(line);
    } catch {
      this.deps.failed();
    } finally {
      this.busy.set(false);
      this.deps.changed();
    }
  }
}
