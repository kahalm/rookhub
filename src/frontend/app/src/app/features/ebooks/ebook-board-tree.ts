import { signal } from '@angular/core';
import { Observable } from 'rxjs';
import { EbookOpeningTree, EbookTreeWire } from './ebook-tree.util';

/** Was der Baum des Buchbretts braucht: den Baum eines Buchs vom Server und „neu zeichnen“ nach dem Laden. */
export interface EbookBoardTreeDeps {
  fetch: (ebookId: number) => Observable<EbookTreeWire>;
  changed: () => void;
}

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
    this.deps.fetch(ebookId).subscribe({
      next: wire => {
        if (req !== this.request) return;
        const tree = new EbookOpeningTree(wire);
        EbookBoardTree.cache = { ebookId, tree };
        this.tree.set(tree);
        this.state.set('ready');
        this.locate(diagramFen(), flip);
        this.deps.changed();
      },
      error: () => {
        if (req !== this.request) return;
        this.tree.set(null);
        this.state.set('missing');
        this.deps.changed();
      },
    });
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
