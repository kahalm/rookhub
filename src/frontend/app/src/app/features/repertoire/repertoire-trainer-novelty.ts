import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { LearnedMoves, LineNovelty } from './repertoire-learned-moves';

/** Was {@link TrainerNovelty} vom Trainer braucht. */
export interface TrainerNoveltyDeps {
  lines(): readonly ParsedGame[];
  colorOf(line: ParsedGame): TrainColor;
  inPool(line: ParsedGame): boolean;
  /** Der eigene Zug ist aus einer anderen (oder früheren) Linie bekannt. */
  knowsMove(line: ParsedGame, ply: number): boolean;
}

/** Lernen (#88): welche Züge schon gelernt sind und was an einer Linie neu ist. Gesammelt wird erst beim ersten Bedarf. */
export class TrainerNovelty {
  private moves: LearnedMoves | null = null;
  private last: { line: ParsedGame; novelty: LineNovelty | null } | null = null;

  constructor(private readonly deps: TrainerNoveltyDeps) {}

  /** Züge der gelernten Linien dieses Repertoires. */
  private get learned(): LearnedMoves {
    if (!this.moves) {
      this.moves = new LearnedMoves((line, ply) => this.deps.knowsMove(line, ply));
      for (const l of this.deps.lines()) if (this.deps.inPool(l)) this.moves.add(l, this.deps.colorOf(l));
    }
    return this.moves;
  }

  /** Einmal je Linie bestimmt, damit sie sich nicht mit sich selbst vergleicht, sobald sie gelernt ist. */
  ofCurrent(line: ParsedGame): LineNovelty | null {
    if (this.last?.line !== line) this.last = { line, novelty: this.of(line) };
    return this.last.novelty;
  }

  of(line: ParsedGame): LineNovelty | null { return this.learned.novelty(line, this.deps.colorOf(line)); }

  /** Halbzug, ab dem die Linie zu lernen ist; eine schon gelernte wurde ausdrücklich noch einmal gewählt und kommt ganz. */
  learnFrom(line: ParsedGame): number { return this.deps.inPool(line) ? 0 : this.learned.startPly(line, this.deps.colorOf(line)); }

  /** Die Linie ist gelernt. */
  add(line: ParsedGame): void {
    this.ofCurrent(line);   // vor dem Eintragen festhalten
    this.moves?.add(line, this.deps.colorOf(line));
  }

  reset(): void { this.moves = this.last = null; }
}
