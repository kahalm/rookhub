import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { whiteToMove } from '../../shared/chess/fen-side';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { normFen } from './repertoire-tree.util';

/** Eigene Züge schon gelernter Linien, je Stellung — auch über Zugumstellungen (#88, „Nur neue Züge lernen“). */
export class LearnedMoves {
  private readonly known = new Set<string>();

  add(line: ParsedGame, color: TrainColor): void {
    for (const ply of ownPlies(line, color)) this.known.add(key(line, ply));
  }

  /** Halbzug, ab dem die Linie zu lernen ist: der Gegnerzug vor dem ersten neuen eigenen Zug. Ist jeder eigene Zug
   *  bekannt, bleibt der letzte. */
  startPly(line: ParsedGame, color: TrainColor): number {
    const own = ownPlies(line, color);
    const first = own.find(ply => !this.known.has(key(line, ply))) ?? own[own.length - 1] ?? 0;
    return Math.max(0, first - 1);
  }
}

export function ownPlies(line: ParsedGame, color: TrainColor): number[] {
  return line.moves.map((_, i) => i).filter(i => whiteToMove(line.fens[i]) === (color === 'w'));
}

function key(line: ParsedGame, ply: number): string {
  const m = line.moves[ply];
  return `${normFen(line.fens[ply])}|${m.from}${m.to}${m.promotion ?? ''}`;
}
