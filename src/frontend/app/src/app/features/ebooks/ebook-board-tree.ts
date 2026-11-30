import { NgZone, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { EbookOpeningTree, EbookTreeBuild, EbookTreeWire, buildOpeningTree } from './ebook-tree.util';

/** Was der Baum des Buchbretts braucht: den Baum eines Buchs vom Server und „neu zeichnen“ nach dem Laden. */
export interface EbookBoardTreeDeps {
  fetch: (ebookId: number) => Observable<EbookTreeWire>;
  changed: () => void;
  /** Die Stücke eines großen Baums laufen außerhalb der Angular-Zone (sonst löst jedes Stück eine Änderungserkennung des
   *  ganzen Lesers aus), die Fertigmeldung wieder darin. Fehlt (Tests) → ohne Zone. */
  zone?: Pick<NgZone, 'run' | 'runOutsideAngular'>;
}

/** Ein Baum, der gerade gebaut wird (einer, ein Buch) — teilen sich alle Bretter, die währenddessen danach fragen. */
interface PendingTree { ebookId: number; build: EbookTreeBuild | null; waiters: ((tree: EbookOpeningTree) => void)[]; }

/**
 * Modus „Baum“ des Buchbretts (0.881.0), aus `EbookBoardComponent` herausgezogen (Regel „große Dateien beim Anfassen
 * verkleinern“, 2026-11-29): gebauter Baum, Lade-Zustand, gewählter Knoten, „Diagramm nicht im Baum“ und die Stellung
 * eines kurz gezeigten Zugs, der nicht im Buch steht. Das Brett entsteht je Diagrammauswahl neu, der Baum nicht — der
 * zuletzt gebaute Baum (ein Buch) bleibt deshalb statisch liegen.
 */
export class EbookBoardTree {
  readonly tree = signal<EbookOpeningTree | null>(null);
  readonly state = signal<'idle' | 'loading' | 'ready' | 'missing'>('idle');
  readonly cursor = signal(0);
  readonly notInTree = signal(false);
  readonly offFen = signal<string | null>(null);
  private request = 0;
  /** Zuletzt gebauter Baum (ein Buch). */
  static cache: { ebookId: number; tree: EbookOpeningTree } | null = null;
  /** Baum im Aufbau (1.059.1): ein großer Baum (Danish Dynamite, 28 198 Knoten) braucht stückweise mehrere hundert ms
   *  bis Sekunden — wählt man währenddessen ein anderes Diagramm desselben Buchs, wartet das neue Brett auf denselben Bau. */
  static pending: PendingTree | null = null;

  constructor(private readonly deps: EbookBoardTreeDeps) {}

  /** Stellung des gewählten Knotens (bzw. des kurz gezeigten Zugs); null, solange kein Baum bereitsteht. */
  fen(): string | null {
    const t = this.tree();
    return this.offFen() ?? (t && this.state() === 'ready' ? t.fen[this.cursor()] : null);
  }

  /** Baum laden (einmal je Buch) und den Knoten der Diagrammstellung suchen; nicht gefunden → Grundstellung mit Hinweis.
   *  `flip` = gedreht gesetztes Diagramm (Schwarz unten): so zeigen, wie das Buch es zeigt. */
  load(ebookId: number, diagramFen: () => string | null, flip: () => void): void {
    const req = ++this.request;
    this.offFen.set(null);
    const cached = EbookBoardTree.cache;
    if (cached && cached.ebookId === ebookId) { this.tree.set(cached.tree); this.state.set('ready'); this.locate(diagramFen(), flip); return; }
    if (!ebookId) { this.state.set('missing'); return; }
    this.state.set('loading');
    const ready = (tree: EbookOpeningTree): void => {
      if (req !== this.request) return;
      this.tree.set(tree);
      this.state.set('ready');
      this.locate(diagramFen(), flip);
      this.deps.changed();
    };
    const pending = EbookBoardTree.pending;
    if (pending && pending.ebookId === ebookId) { pending.waiters.push(ready); return; }
    this.deps.fetch(ebookId).subscribe({
      next: wire => {
        if (req !== this.request) return;
        this.build(ebookId, wire, ready);
      },
      error: () => {
        if (req !== this.request) return;
        this.tree.set(null);
        this.state.set('missing');
        this.deps.changed();
      },
    });
  }

  /** Stückweise bauen (der Leser bleibt bedienbar, Zustand bleibt „lädt“); ein Bau für ein anderes Buch wird abgebrochen. */
  private build(ebookId: number, wire: EbookTreeWire, ready: (tree: EbookOpeningTree) => void): void {
    EbookBoardTree.pending?.build?.cancel();
    const pending: PendingTree = { ebookId, build: null, waiters: [ready] };
    EbookBoardTree.pending = pending;
    const zone = this.deps.zone;
    const finish = (tree: EbookOpeningTree): void => {
      if (EbookBoardTree.pending === pending) EbookBoardTree.pending = null;
      EbookBoardTree.cache = { ebookId, tree };
      for (const w of pending.waiters) w(tree);
    };
    pending.build = buildOpeningTree(wire, tree => (zone ? zone.run(() => finish(tree)) : finish(tree)), { outside: zone ? fn => zone.runOutsideAngular(fn) : undefined });
  }

  private locate(fen: string | null, flip: () => void): void {
    const t = this.tree();
    if (!t || !fen) return;
    const hit = t.find(fen);
    this.cursor.set(hit.node ?? 0);
    this.notInTree.set(hit.node === null);
    if (hit.rotated) flip();
  }

  go(node: number): void {
    const t = this.tree();
    if (!t || node < 0 || node >= t.fen.length || (node > 0 && t.parent[node] < 0)) return;
    this.offFen.set(null);
    this.cursor.set(node);
    // d12: „Stellung nicht im Buchbaum“ gilt nur für den Einstieg — wer im Baum weitergeht, steht wieder darin.
    this.notInTree.set(false);
  }

  /** Brettzug: steht er im Buch, geht es dorthin (true); sonst steht seine Stellung als „nicht im Buch“ da (false) — der
   *  Aufrufer meldet es und nimmt sie nach kurzer Zeit zurück. */
  move(san: string, fen: string): boolean {
    const t = this.tree();
    if (!t) return true;
    const child = t.children[this.cursor()].find(c => t.san[c] === san);
    if (child !== undefined) { this.go(child); return true; }
    this.offFen.set(fen);
    return false;
  }

  /** ← / → im Baum (Knoten davor / Hauptfortsetzung). */
  step(key: 'ArrowLeft' | 'ArrowRight'): void {
    const t = this.tree();
    if (!t) return;
    const cur = this.cursor();
    if (key === 'ArrowLeft' && cur > 0) this.go(t.parent[cur]);
    if (key === 'ArrowRight' && t.children[cur].length > 0) this.go(t.children[cur][0]);
  }
}
