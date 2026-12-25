import { Signal, computed, signal } from '@angular/core';
import {
  CalcMoveInput, CalcTree, addMove, createTree, findNode, lines, pathToRoot, removeLine, rootNode, serializeTree,
} from '../courses/calc/calc-tree.util';
import { earlierTrees, readCalcTree } from './ebook-calc-position';
import { EbookCalcSyncService } from './ebook-calc-sync.service';

/** Was der Zustand vom Brett braucht. */
export interface EbookBoardCalcHost {
  sync: EbookCalcSyncService;
  /** Buch und Diagramm, das gerade gezeigt wird. */
  where: () => { ebookId: number; id: number; fen: string };
  changed: () => void;
  /** Der lokale Speicher ist voll. */
  saveFailed: () => void;
}

/**
 * Modus „Kalkulieren“ des E-Book-Bretts: Baum, Cursor, Laden und Speichern (`EbookCalcSyncService`; lokal sofort, angemeldet
 * auch im Konto). Kommt ein anderer Stand herein (Konto, zweites Gerät, anderer Tab), bleibt der Cursor auf derselben Zugfolge.
 */
export class EbookBoardCalc {
  tree: CalcTree | null = null;
  readonly cursor = signal(0);
  readonly revision = signal(0);
  private readonly shownId = signal(0);
  private fen = '';
  /** Laden oder Speichern im Konto scheiterte; der Stand liegt nur auf diesem Gerät. */
  readonly unsynced: Signal<boolean>;
  /** Varianten zu früheren Stellungen dieses Diagramms (es wurde berichtigt) — nur zum Ansehen. */
  readonly earlier: Signal<CalcTree[]>;

  constructor(private readonly host: EbookBoardCalcHost) {
    this.unsynced = computed(() => host.sync.unsynced().has(this.shownId()));
    this.earlier = computed(() => {
      this.revision();
      const id = this.shownId();
      return id ? earlierTrees([host.sync.local(id), ...host.sync.earlier(id)], this.fen) : [];
    });
  }

  load(): void {
    const { ebookId, id, fen } = this.host.where();
    this.shownId.set(id);
    this.fen = fen;
    this.show(readCalcTree(this.host.sync.local(id), fen) ?? createTree(fen));
    this.host.sync.fetch(ebookId, id).subscribe(json => { if (json) this.replace(id, json); });
  }

  /** Ein anderer Stand gilt jetzt. Einer zu einer anderen Stellung kommt nicht aufs Brett, er steht in {@link earlier}. */
  replace(diagramId: number, json: string): void {
    if (!this.tree || diagramId !== this.shownId()) return;
    const next = readCalcTree(json, this.fen);
    if (!next) { this.revision.update(v => v + 1); this.host.changed(); return; }
    const path = pathToRoot(this.tree, this.cursor()).map(n => n.uci).filter(u => !!u);
    this.show(next, path);
    this.host.changed();
  }

  move(m: CalcMoveInput): void {
    if (!this.tree) this.load();
    this.cursor.set(addMove(this.tree!, this.cursor(), m).id);
    this.edited();
  }

  select(id: number): void { this.cursor.set(id); }
  newLine(): void { if (this.tree) this.cursor.set(rootNode(this.tree).id); }

  deleteLine(leafId: number): void {
    if (!this.tree) return;
    this.cursor.set(removeLine(this.tree, leafId));
    this.edited();
  }

  retry(): void { this.host.sync.retry(this.host.where().ebookId, this.shownId()); }

  /** Züge (UCI) bis zu einem Knoten. */
  movesTo(id: number, tree = this.tree): string[] { return tree ? pathToRoot(tree, id).map(n => n.uci).filter(u => !!u) : []; }
  get lineCount(): number { return this.tree ? lines(this.tree).filter(l => l.moves.length > 0).length : 0; }

  private edited(): void {
    const { ebookId, id } = this.host.where();
    if (!this.host.sync.save(ebookId, id, serializeTree(this.tree!))) this.host.saveFailed();
    this.revision.update(v => v + 1);
  }

  private show(tree: CalcTree, path: string[] = []): void {
    let at = rootNode(tree);
    for (const uci of path) {
      const next = at.childIds.map(id => findNode(tree, id)).find(n => n?.uci === uci);
      if (!next) break;
      at = next;
    }
    this.tree = tree;
    this.cursor.set(at.id);
    this.revision.update(v => v + 1);
  }
}
