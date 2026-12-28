import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { prettyMoveLabel } from './repertoire-move-format.util';
import { moveKey, positionKey } from './repertoire-learned-moves';

/** Ein Zug an einer Verzweigung des Repertoires. */
export interface BranchMove {
  /** „7… Nxd5" */
  label: string;
  /** Linien mit diesem Zug, davon gelernt. */
  lines: number;
  learned: number;
  /** Der Zug der gezeigten Linie. */
  current: boolean;
  /** Linie zum Ansehen oder Lernen: die gezeigte oder laufende selbst, sonst die erste noch nicht gelernte, sonst die erste. */
  line: ParsedGame;
  /** Halbzug in {@link line}; bei Zugumstellungen ein anderer als in der gezeigten Linie. */
  ply: number;
}

export interface LineBranch { ply: number; moves: BranchMove[] }

interface Entry { san: string; lines: { line: ParsedGame; ply: number }[] }

/** Alle Züge des Repertoires je Farbe und Stellung, auch über Zugumstellungen (#88). */
export class LineBranches {
  private readonly positions = new Map<string, Map<string, Entry>>();

  constructor(lines: readonly ParsedGame[], colorOf: (line: ParsedGame) => TrainColor, private readonly isLearned: (line: ParsedGame) => boolean) {
    for (const line of lines) {
      const color = colorOf(line);
      line.moves.forEach((m, ply) => {
        const at = positionKey(line, ply, color), key = moveKey(line, ply);
        const moves = this.positions.get(at) ?? new Map<string, Entry>();
        this.positions.set(at, moves);
        const entry = moves.get(key) ?? { san: m.san, lines: [] };
        moves.set(key, entry);
        if (entry.lines.at(-1)?.line !== line) entry.lines.push({ line, ply });
      });
    }
  }

  /** Letzte Verzweigung bis einschließlich Halbzug `last`; `null` = bis dahin gibt es nur einen Weg. `running` = die laufende Linie,
   *  ihr Zug führt immer zu ihr zurück. */
  before(line: ParsedGame, last: number, color: TrainColor, running: ParsedGame = line): LineBranch | null {
    for (let ply = Math.min(last, line.moves.length - 1); ply >= 0; ply--) {
      const moves = this.positions.get(positionKey(line, ply, color));
      if (!moves || moves.size < 2) continue;
      const own = moveKey(line, ply);
      return { ply, moves: [...moves].map(([key, e]) => this.view(line, ply, key === own, e, running)).sort((a, b) => b.lines - a.lines) };
    }
    return null;
  }

  private view(line: ParsedGame, ply: number, current: boolean, e: Entry, running: ParsedGame): BranchMove {
    const open = e.lines.filter(l => !this.isLearned(l.line));
    const target = current ? { line, ply } : e.lines.find(l => l.line === running) ?? open[0] ?? e.lines[0];
    return { label: prettyMoveLabel(line.fens[0], e.san, ply), lines: e.lines.length, learned: e.lines.length - open.length, current, ...target };
  }
}
