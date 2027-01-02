import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { uniqueLines } from './learn-chapters';
import { LineBranch, LineBranches } from './repertoire-line-branches';

const NONE: LineBranch[] = [];

/** Was die Seite dazu beiträgt. */
export interface TrainerBranchesPage {
  /** Nur beim Lernen; `undefined` = keine Verzweigungen zeigen. */
  line(): ParsedGame | undefined;
  current(): ParsedGame | undefined;
  /** Halbzug, bis zu dem gezeigt wird; -1 = noch keiner. */
  ply(): number;
  reading(): boolean;
  scope(): ParsedGame[];
  all(): ParsedGame[];
  colorOf(line: ParsedGame): TrainColor;
  learned(line: ParsedGame): boolean;
}

/** Die Stellen bis zum gezeigten Zug, an denen das Repertoire mehrere Züge hat; beim Lesen sonst die erste, die kommt. */
export class TrainerBranches {
  private tree: LineBranches | null = null;
  private at: { line: ParsedGame; ply: number; path: LineBranch[] } | null = null;

  constructor(private readonly page: TrainerBranchesPage) {}

  get path(): LineBranch[] {
    const p = this.page, line = p.line();
    if (!line) return NONE;
    const ply = p.ply(), colorOf = (l: ParsedGame) => p.colorOf(l);
    if (this.at?.line !== line || this.at.ply !== ply) {
      this.tree ??= new LineBranches(uniqueLines(p.scope(), colorOf), colorOf, l => p.learned(l), uniqueLines(p.all(), colorOf));
      this.at = { line, ply, path: this.tree.path(line, ply, colorOf(line), p.current(), p.reading()) };
    }
    return this.at.path;
  }

  /** Der Lernstand hat sich geändert, die Linien nicht. */
  refresh(): void { this.at = null; }
  reset(): void { this.tree = this.at = null; }
}
