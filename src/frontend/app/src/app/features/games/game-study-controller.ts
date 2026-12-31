import { signal } from '@angular/core';
import { UserBoardMove } from '../../shared/pgn-viewer/chess-board.component';
import { PgnVariationMove } from '../../shared/pgn-viewer/pgn-variations';
import { pgnTitle } from '../analysis/analysis-title.util';
import { AnalysisNode, addMove, mainline, parsePgnTree, pathTo, playUci, removeNode, rootOf } from '../analysis/analysis-tree';
import { siblingLine } from '../analysis/next-move-choice';
import { LineStudySession, LineStudyState } from '../analysis/line-study-session';
import { LineStudyService, lineStudyKey } from '../analysis/line-study.service';
import { gameNodes, isUntouchedGame } from '../analysis/line-study.util';
import { GameEngineController } from './game-engine-controller';
import { OwnAnalysisView, ownAnalysisView } from './game-own-analysis';
import { LiveMove } from './live-engine-session';

/** Was die eigene Analyse von der Partieseite braucht. */
export interface GameStudyHost {
  /** Partiezug auf dem Brett (-1 = Ausgangsstellung). */
  index(): number;
  goTo(index: number): void;
  gameComments(): Readonly<Record<number, string>>;
  saveFailed(err: unknown): void;
}

/**
 * Eigene Analyse auf der Partieseite (`/games/:id`): eigene Züge, Symbole und Kommentare gehen sofort in den Linien-Baum der Partie
 * (`LineStudySession`, derselbe wie am Analysebrett). Der Baum hier ist die Wahrheit, die Sitzung des `GameEngineController` zeigt
 * nur eine Linie daraus auf dem Brett — mit oder ohne laufende Engine.
 *
 * Die Partie selbst steht fest: ihre Züge lassen sich kommentieren, aber weder löschen noch hinter eine Variante stellen.
 */
export class GameStudyController {
  static readonly SaveDelayMs = 400;

  /** Varianten, Kommentare und Symbole für die Zugliste; `null` = noch nichts Eigenes. */
  readonly view = signal<OwnAnalysisView | null>(null);
  readonly state = signal<LineStudyState>('new');
  /** Zählt jede Änderung am Baum — die Knoten selbst sind veränderlich. */
  readonly revision = signal(0);
  /** Die Partie hat einen Baum — ohne lesbares PGN bleiben eigene Züge vorläufig. */
  readonly active = signal(false);

  private session: LineStudySession | null = null;
  private root!: AnalysisNode;
  private pgnRoot!: AnalysisNode;
  private ucis: string[] = [];
  private game = new Set<AnalysisNode>();
  private full!: OwnAnalysisView;
  private evals = false;
  private readonly moves = new WeakMap<AnalysisNode, LiveMove>();

  constructor(private readonly host: GameStudyHost, private readonly engine: GameEngineController, private readonly api: LineStudyService) {}

  /** @param exists Hat die Partie schon eine eigene Analyse? Nur dann wird sie geladen; Ansehen legt nichts an. */
  open(pgn: string, exists: boolean): void {
    this.destroy();
    const parsed = parsePgnTree(pgn), untouched = parsePgnTree(pgn);
    if (!parsed || !untouched) return;
    this.root = parsed.root;
    this.pgnRoot = untouched.root;
    this.ucis = mainline(parsed.root).map(n => n.uci);
    this.active.set(true);
    this.rebuild();
    const session = this.session = new LineStudySession(this.api, {
      root: () => this.root,
      current: () => this.node() ?? this.root,
      setTree: root => this.replaceTree(root),
      revealed: () => undefined,
      changed: () => {
        if (this.session !== session) return;
        this.state.set(session.state);
        if (this.evals) this.rebuild();
      },
      saveFailed: err => this.host.saveFailed(err),
    }, lineStudyKey(this.root.fen, this.ucis), this.ucis, pgnTitle(parsed.headers), { lazy: true, saveDelayMs: GameStudyController.SaveDelayMs });
    if (this.evals) session.revealWhenReady();
    session.start(exists);
    this.state.set(session.state);
  }

  retry(): void { this.session?.retry(); }
  flush(): void { this.session?.flush(); }

  destroy(): void {
    this.session?.destroy();
    this.session = null;
    this.active.set(false);
    this.view.set(null);
  }

  /** Bewertungen der eigenen Züge zeigen; beim ersten Mal lässt der Server sie erst jetzt heraus. */
  setEvals(on: boolean): void {
    if (on === this.evals) return;
    this.evals = on;
    if (!this.active()) return;
    if (on) this.session?.revealWhenReady();
    this.rebuild();
  }

  /** Der Knoten zur Stellung auf dem Brett; `null` in einer Engine-Linie, die (noch) nicht zur eigenen Analyse gehört. */
  node(): AnalysisNode | null {
    if (!this.active()) return null;
    let node = this.gameNode(this.forkIndex());
    for (const m of this.line()) node = node?.children.find(c => c.uci === m.uci) ?? null;
    return node;
  }

  /** Baum und Stelle für einen Analyseraum; `null`, wenn am Analysebrett eine Variante vor die Partie gestellt wurde: der Raum
   *  fände am Ende nicht mehr zu dieser Analyse zurück. */
  forRoom(): { root: AnalysisNode; current: AnalysisNode } | null {
    if (!this.active() || lineStudyKey(this.root.fen, mainline(this.root).map(n => n.uci)) !== lineStudyKey(this.root.fen, this.ucis)) return null;
    return { root: this.root, current: this.node() ?? this.gameNode(this.forkIndex()) ?? this.root };
  }

  isGame(node: AnalysisNode): boolean { return node === this.root || this.game.has(node); }

  /** Zug auf dem Brett: der nächste Partiezug blättert, jeder andere wird zur Variante (samt der Engine-Linie davor). */
  play(move: UserBoardMove): void {
    const uci = move.from + move.to + (move.promotion ?? ''), line = this.line(), fork = this.forkIndex();
    if (!line.length && this.ucis[fork + 1] === uci) { this.engine.backToGame(); this.host.goTo(fork + 1); return; }
    let added = false;
    const add = (parent: AnalysisNode, m: { san: string; uci: string; fen: string }) => {
      const count = parent.children.length, node = addMove(parent, m);
      if (parent.children.length > count) added = true;
      return node;
    };
    let node = this.root;
    // Fehlt ein Partiezug im gespeicherten Baum (am Analysebrett gelöscht), kommt er zurück: die Variante braucht ihre Stellung.
    for (const u of this.ucis.slice(0, fork + 1)) {
      const next = node.children.find(c => c.uci === u) ?? playUci(node, u);
      if (!next) return;
      node = next;
    }
    for (const m of [...line, { san: move.san, uci, fen: move.fen }]) node = add(node, m);
    if (added) this.changed(); else this.rebuild();
    this.show(node);
  }

  /** Variantenzug der Zugliste geklickt. */
  showItem(item: PgnVariationMove): void { this.showLine(this.full.lineOf(item)); }

  /** Der Variantenzug, den das Brett gerade zeigt. */
  shown(): PgnVariationMove | null {
    return this.view()?.itemOf(this.line().at(-1)) ?? null;
  }

  setGlyph(glyph: string): void { this.annotate(n => { n.glyph = n.glyph === glyph ? undefined : glyph; }); }
  setEvaluation(evaluation: string): void { this.annotate(n => { n.evaluation = n.evaluation === evaluation ? undefined : evaluation; }); }
  clearNotes(): void { this.annotate(n => { n.glyph = undefined; n.evaluation = undefined; }); }

  /** Derselbe Zug im heutigen Baum — der gespeicherte kann inzwischen eingetroffen sein. */
  resolve(node: AnalysisNode): AnalysisNode | null {
    if (!this.active()) return null;
    let at: AnalysisNode | null = this.root;
    if (rootOf(node) === at) return node;
    for (const n of pathTo(node)) at = at?.children.find(c => c.uci === n.uci) ?? null;
    return at;
  }

  setComment(node: AnalysisNode, comment: string): void {
    const text = comment.trim() || undefined;
    const at = this.resolve(node);
    if (!at || text === at.comment) return;
    at.comment = text;
    this.changed();
  }

  /** Ab dem Zug auf dem Brett löschen; das Brett geht zum Zug davor. Liefert das Rückgängig, `null` an einem Partiezug. */
  remove(): (() => void) | null {
    const node = this.node();
    if (!node || this.isGame(node)) return null;
    const at = node.parent!.children.indexOf(node), parent = removeNode(node)!;
    this.changed();
    this.show(parent);
    return () => {
      if (!this.session || rootOf(parent) !== this.root || parent.children.some(c => c.uci === node.uci)) return;
      node.parent = parent;
      parent.children.splice(at, 0, node);
      this.changed();
      this.show(node);
    };
  }

  /** Nachbarlinie am letzten Abzweig (↑/↓ wie am Analysebrett); `null` = dort gibt es keine. */
  neighbour(dir: 1 | -1): AnalysisNode | null {
    const node = this.node();
    return node && siblingLine(node, dir);
  }

  goTo(node: AnalysisNode): void { this.show(node); }

  canPromote(): boolean { return !!this.promotable(); }

  /** Variante eine Stufe hochstufen: vor die übrigen Varianten ihres Zugs, aber nie vor den Partiezug. */
  promote(): void {
    const p = this.promotable(), node = this.node();
    if (!p || !node) return;
    const siblings = p.top.parent!.children;
    siblings.splice(siblings.indexOf(p.top), 1);
    siblings.splice(p.to, 0, p.top);
    this.changed();
    this.show(node);
  }

  private promotable(): { top: AnalysisNode; to: number } | null {
    for (let n = this.node(); n?.parent && !this.isGame(n); n = n.parent) {
      const siblings = n.parent.children, to = siblings.findIndex(c => !this.game.has(c));
      if (siblings.indexOf(n) > to) return { top: n, to };
    }
    return null;
  }

  private annotate(change: (node: AnalysisNode) => void): void {
    const node = this.node();
    if (!node || node === this.root) return;
    change(node);
    this.changed();
  }

  private changed(): void {
    this.rebuild();
    this.session?.schedule();
  }

  private rebuild(): void {
    this.game = gameNodes(this.root, this.ucis);
    this.full = ownAnalysisView(this.root, this.ucis, this.host.gameComments(), { evals: this.evals, live: this.moves });
    this.view.set(isUntouchedGame(this.root, this.pgnRoot) ? null : this.full);
    this.revision.update(r => r + 1);
  }

  /** Der gespeicherte Baum (nach dem Laden): steht eine eigene Variante auf dem Brett, bleibt sie dort. */
  private replaceTree(root: AnalysisNode): void {
    const live = this.engine.live(), shown = live?.source() === 'saved' && live.variation().length ? this.node() : null;
    const path = shown ? pathTo(shown).map(n => n.uci) : [];
    this.root = root;
    this.rebuild();
    let node: AnalysisNode | undefined = root;
    for (const uci of path) node = node?.children.find(c => c.uci === uci);
    if (node && path.length) this.show(node);
  }

  private show(node: AnalysisNode): void {
    if (this.isGame(node)) { this.engine.backToGame(); this.host.goTo(pathTo(node).length - 1); return; }
    this.showLine(this.full.lineTo(node));
  }

  private showLine(line: ReturnType<OwnAnalysisView['lineOf']>): void {
    if (!line) return;
    this.host.goTo(line.index);
    this.engine.showEngineLine(line.fen, line.moves, line.at, 0, 'saved');
  }

  private line(): readonly LiveMove[] { return this.engine.live()?.variation() ?? []; }

  /** Partiezug, an dem die Variante auf dem Brett abzweigt (ohne Variante: der Partiezug auf dem Brett). */
  private forkIndex(): number { return this.host.index() - (this.line().length ? this.engine.live()!.branchBack() : 0); }

  private gameNode(index: number): AnalysisNode | null {
    let node: AnalysisNode | null = this.root;
    for (let i = 0; node && i <= index; i++) node = node.children.find(c => c.uci === this.ucis[i]) ?? null;
    return node;
  }
}
