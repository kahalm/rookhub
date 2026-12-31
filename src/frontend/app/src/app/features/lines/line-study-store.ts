import type { OwnNote } from '../../shared/reading/own-moves';
import type { ReadingLine } from '../../shared/reading/reading.util';
import { AnalysisNode, mainline, removeNode } from '../analysis/analysis-tree';
import { LineStudySession } from '../analysis/line-study-session';
import { LineStudyService, lineStudyKey } from '../analysis/line-study.service';
import { LineStore } from './line-store';
import { nodeOf, ownOf, treeOf } from './line-tree';

/**
 * Eigene Züge zu einer Linie, die einem anderen gehört oder keine Ergänzungen kennt (Kurs, geteiltes Repertoire, Linie aus einer
 * freien Stellung): eigene Analyse am Konto, dieselbe Ablage wie bei Partien.
 */
export class LineStudyStore extends LineStore {
  static readonly SaveDelayMs = 400;
  override readonly target = 'games.ownAnalysis';
  private root: AnalysisNode;
  private readonly session: LineStudySession;

  /** @param at Zugfolge bis zur gezeigten Stellung. */
  constructor(base: readonly ReadingLine[], title: string | null, api: LineStudyService, private readonly at: () => readonly string[], failed: (err: unknown) => void) {
    super(base);
    this.root = treeOf(base);
    const ucis = mainline(this.root).map(n => n.uci);
    this.session = new LineStudySession(api, {
      root: () => this.root,
      current: () => nodeOf(this.root, this.at()) ?? this.root,
      setTree: root => { this.root = root; this.own.set(ownOf(root, this.base)); },
      revealed: () => undefined,
      changed: () => this.state.set(this.session.state),
      saveFailed: failed,
    }, lineStudyKey(this.root.fen, ucis), ucis, title, { lazy: true, saveDelayMs: LineStudyStore.SaveDelayMs });
    this.session.start(true);
    this.state.set(this.session.state);
  }

  override retry(): void { this.session.retry(); }
  override flush(): void { this.session.flush(); }
  override destroy(): void { this.session.destroy(); }

  protected override played(path: readonly string[]): void { nodeOf(this.root, path, true); this.session.schedule(); }

  protected override noted(path: readonly string[], note: OwnNote): void {
    const node = nodeOf(this.root, path, true);
    if (!node) return;
    node.glyph = note.sign ?? undefined;
    node.evaluation = note.evaluation ?? undefined;
    node.comment = note.comment ?? undefined;
    this.session.schedule();
  }

  protected override removed(path: readonly string[]): void {
    const node = nodeOf(this.root, path);
    if (node) removeNode(node);
    this.session.schedule();
  }
}
