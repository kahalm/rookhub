import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { prettyMoveLabel } from './repertoire-move-format.util';
import { moveKey, positionKey } from './repertoire-learned-moves';

/** Ein Zug an einer Verzweigung des Repertoires. */
export interface BranchMove {
  /** „7… Nxd5" */
  label: string;
  san: string;
  /** Linien mit diesem Zug, davon gelernt. */
  lines: number;
  learned: number;
  /** Der Zug der gezeigten Linie. */
  current: boolean;
  /** Gehört gerade nicht zum Lernen: Kapitel ausgelassen, Linie ruht oder ein anderes Kapitel gewählt. */
  outside: boolean;
  /** Linie zum Ansehen oder Lernen: die gezeigte oder laufende selbst, sonst die erste noch nicht gelernte, sonst die erste. */
  line: ParsedGame;
  /** Halbzug in {@link line}; bei Zugumstellungen ein anderer als in der gezeigten Linie. */
  ply: number;
}

export interface LineBranch { ply: number; moves: BranchMove[] }

interface Entry { san: string; outside: boolean; lines: { line: ParsedGame; ply: number }[] }

/** Alle Züge des Repertoires je Farbe und Stellung, auch über Zugumstellungen (#88). `lines` = was gerade gelernt wird; aus `rest` kommen die
 *  EIGENEN Alternativen dazu, sonst sähe man nach einer Entscheidung oder Kapitelwahl nicht mehr, dass es sie gibt. Antworten des Gegners
 *  aus `rest` nur dort, wo ohnehin nichts gelernt wird. */
export class LineBranches {
  private readonly positions = new Map<string, Map<string, Entry>>();

  constructor(lines: readonly ParsedGame[], colorOf: (line: ParsedGame) => TrainColor, private readonly isLearned: (line: ParsedGame) => boolean, rest: readonly ParsedGame[] = []) {
    this.add(lines, colorOf, () => true, false);
    const learning = new Set(this.positions.keys()), known = new Set(lines);
    this.add(rest.filter(l => !known.has(l)), colorOf, (at, own) => own || !learning.has(at), true);
  }

  private add(lines: readonly ParsedGame[], colorOf: (line: ParsedGame) => TrainColor, wanted: (at: string, own: boolean) => boolean, outside: boolean): void {
    for (const line of lines) {
      const color = colorOf(line);
      line.moves.forEach((m, ply) => {
        const at = positionKey(line, ply, color), key = moveKey(line, ply);
        if (!wanted(at, line.fens[ply].split(' ')[1] === color)) return;
        const moves = this.positions.get(at) ?? new Map<string, Entry>();
        this.positions.set(at, moves);
        const entry = moves.get(key) ?? { san: m.san, outside, lines: [] };
        if (entry.outside !== outside) return;   // gezählt wird nur, was gelernt wird
        moves.set(key, entry);
        if (entry.lines.at(-1)?.line !== line) entry.lines.push({ line, ply });
      });
    }
  }

  /** Alle Verzweigungen bis einschließlich Halbzug `last`, in der Reihenfolge der Züge; leer = bis dahin gibt es nur einen Weg.
   *  `running` = die laufende Linie, ihr Zug führt immer zu ihr zurück. `ahead`: gibt es noch keine, dann die erste, die kommt. */
  path(line: ParsedGame, last: number, color: TrainColor, running: ParsedGame = line, ahead = false): LineBranch[] {
    const out: LineBranch[] = [];
    for (let ply = 0; ply < line.moves.length && (ply <= last || (ahead && !out.length)); ply++) {
      const moves = this.positions.get(positionKey(line, ply, color));
      if (!moves || moves.size < 2) continue;
      const own = moveKey(line, ply);
      out.push({ ply, moves: [...moves].map(([key, e]) => this.view(line, ply, key === own, e, running)) });
    }
    return out;
  }

  private view(line: ParsedGame, ply: number, current: boolean, e: Entry, running: ParsedGame): BranchMove {
    const open = e.lines.filter(l => !this.isLearned(l.line));
    const target = current ? { line, ply } : e.lines.find(l => l.line === running) ?? open[0] ?? e.lines[0];
    return { label: prettyMoveLabel(line.fens[0], e.san, ply), san: e.san, lines: e.lines.length, learned: e.lines.length - open.length, current, outside: e.outside, ...target };
  }
}
