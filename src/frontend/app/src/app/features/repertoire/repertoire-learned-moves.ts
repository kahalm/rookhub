import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { whiteToMove } from '../../shared/chess/fen-side';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { normFen } from './repertoire-tree.util';

/** Was an einer Linie neu ist, verglichen mit den schon gelernten. */
export interface LineNovelty {
  /** Je Halbzug: kommt in derselben Stellung schon in einer gelernten Linie vor. */
  known: readonly boolean[];
  /** Erster neuer Halbzug. */
  from: number;
  /** Was dort bisher gelernt ist (SAN), das Häufigste zuerst; leer = die gelernten Linien enden hier. */
  others: readonly string[];
}

/** Züge schon gelernter Linien, je Farbe und Stellung — auch über Zugumstellungen (#88). */
export class LearnedMoves {
  private readonly known = new Map<string, Map<string, { san: string; lines: number }>>();

  /** @param knows Eigene Züge, die auch ohne gelernte Linie bekannt sind (Lernstand je Stellung). */
  constructor(private readonly knows: (line: ParsedGame, ply: number) => boolean = () => false) {}

  add(line: ParsedGame, color: TrainColor): void {
    line.moves.forEach((m, ply) => {
      const at = positionKey(line, ply, color), move = moveKey(line, ply);
      const moves = this.known.get(at) ?? new Map<string, { san: string; lines: number }>();
      this.known.set(at, moves);
      const seen = moves.get(move);
      if (seen) seen.lines++; else moves.set(move, { san: m.san, lines: 1 });
    });
  }

  private has(line: ParsedGame, ply: number, color: TrainColor): boolean {
    return !!this.known.get(positionKey(line, ply, color))?.has(moveKey(line, ply)) || this.knows(line, ply);
  }

  /** Halbzug, ab dem die Linie zu lernen ist: der Gegnerzug vor dem ersten neuen eigenen Zug. Ist jeder eigene Zug
   *  bekannt, bleibt der letzte. */
  startPly(line: ParsedGame, color: TrainColor): number {
    const own = ownPlies(line, color);
    const first = own.find(ply => !this.has(line, ply, color)) ?? own[own.length - 1] ?? 0;
    return Math.max(0, first - 1);
  }

  /** `null`, wenn es nichts abzugrenzen gibt: gar nichts oder alles kommt schon vor. */
  novelty(line: ParsedGame, color: TrainColor): LineNovelty | null {
    const known = line.moves.map((_, ply) => this.has(line, ply, color));
    const from = known.indexOf(false);
    if (from < 0) return null;
    const others = [...(this.known.get(positionKey(line, from, color))?.values() ?? [])].sort((a, b) => b.lines - a.lines).map(m => m.san);
    return known.includes(true) || others.length ? { known, from, others } : null;
  }
}

export function ownPlies(line: ParsedGame, color: TrainColor): number[] {
  return line.moves.map((_, i) => i).filter(i => whiteToMove(line.fens[i]) === (color === 'w'));
}

export function positionKey(line: ParsedGame, ply: number, color: TrainColor): string { return `${color}|${normFen(line.fens[ply])}`; }

export function moveKey(line: ParsedGame, ply: number): string {
  const m = line.moves[ply];
  return `${m.from}${m.to}${m.promotion ?? ''}`;
}
