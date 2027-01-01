import type { Signal } from '@angular/core';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import type { BoardArrow } from '../../shared/pgn-viewer/chess-board.component';

/** Was der Trainer vom `BoardEngineService` braucht. */
export interface TrainerEngineSource {
  readonly on: Signal<boolean>;
  toggle(): void;
  show(fen: string, visible: boolean): void;
  release(): void;
  session(): { arrows(): readonly BoardArrow[] } | null;
}

/** Die Engine der Brettansicht nach der Linie: derselbe Schalter und dieselbe Leiste wie in Analyse und Leseansicht. */
export class TrainerEngine {
  private fen: string | null = null;
  private drawn: { own: DrawShape[]; key: string; shapes: DrawShape[] } | null = null;

  constructor(private readonly source: () => TrainerEngineSource | null) {}

  get available(): boolean { return !!this.source(); }
  get on(): boolean { return !!this.source()?.on(); }
  get running(): boolean { return this.fen !== null; }
  toggle(): void { this.source()?.toggle(); }

  /** Die zu rechnende Stellung; `null` hält sie an und gibt ihren Speicher frei. */
  sync(fen: string | null): void {
    if (fen === this.fen) return;
    this.fen = fen;
    if (fen === null) this.source()?.release(); else this.source()?.show(fen, true);
  }

  get arrows(): BoardArrow[] { return this.running ? [...this.source()?.session()?.arrows() ?? []] : []; }

  /** Ihre Pfeile zu den eigenen; gleicher Inhalt = dasselbe Feld, sonst zeichnete das Brett bei jeder Prüfung neu. */
  shapes(own: DrawShape[]): DrawShape[] {
    const arrows = this.arrows;
    if (!arrows.length) return own;
    const key = JSON.stringify(arrows);
    if (this.drawn?.own !== own || this.drawn.key !== key)
      this.drawn = { own, key, shapes: [...own, ...arrows.map(a => ({ orig: a.from as Key, dest: a.to as Key, brush: a.brush }))] };
    return this.drawn.shapes;
  }
}
