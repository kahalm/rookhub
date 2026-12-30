import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { localizeSan } from '../../shared/chess/keyboard-move.util';
import { spokenNotation } from '../../shared/chess/san-notation';
import { BoardArrow, BoardCircle, ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { GuideDiagram } from './endgame-guide';

/** Kreuz auf einem schlechten Feld: weißer Rand unter dem Rot, damit es auf jeder Feldfarbe und in E-Ink steht. */
const BAD = ['stroke="#fff" stroke-width="22"', 'stroke="#882020" stroke-width="12"']
  .map(s => `<path d="M26 26 74 74M74 26 26 74" fill="none" stroke-linecap="round" ${s}/>`).join('');

/** Kleines Diagramm eines Schritts mit Pfeilen und Kreisen; Vorleser hören die Figuren, darunter steht, wer am Zug ist. */
@Component({
  selector: 'app-endgame-guide-diagram',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ChessBoardComponent],
  template: `
    <div role="img" [attr.aria-label]="spoken()">
      <app-chess-board fullscreenMode="none" [fen]="diagram().fen!" [flipped]="flipped()" [arrows]="arrows()" [circles]="circles()" />
    </div>
    <p aria-hidden="true">{{ turn() }}</p>
  `,
  styles: [`
    :host { display: block; }
    /* Reine Anzeige: chessground hielte sonst jedes Wischen fest, das auf oder neben einer Figur beginnt. */
    app-chess-board { pointer-events: none; }
    p { margin: 2px 0 0; text-align: center; font-size: 0.8rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class EndgameGuideDiagramComponent {
  readonly diagram = input.required<GuideDiagram>();
  readonly flipped = input(false);
  /** Farbe der Markierungen: Rot im Abschnitt „Typische Fehler“. */
  readonly brush = input<'green' | 'red'>('green');
  private readonly translate = inject(TranslateService);

  protected readonly arrows = computed<BoardArrow[]>(() => (this.diagram().arrows ?? []).map(([from, to]) => ({ from, to, brush: this.brush() })));
  protected readonly circles = computed<BoardCircle[]>(() => [
    ...(this.diagram().circles ?? []).map(square => ({ square, brush: this.brush() })),
    ...(this.diagram().circlesBad ?? []).map(square => ({ square, brush: 'red', svg: BAD })),
  ]);
  private readonly chess = computed(() => new Chess(this.diagram().fen));
  protected readonly turn = computed(() => this.text(this.chess().turn() === 'w' ? 'common.whiteToMove' : 'common.blackToMove'));
  protected readonly spoken = computed(() => {
    const pieces = this.chess().board().flat().filter(p => p !== null).sort((a, b) => 'kqrbn'.indexOf(a.type) - 'kqrbn'.indexOf(b.type));
    const side = (color: 'w' | 'b') => pieces.filter(p => p.color === color)
      .map(p => localizeSan(p.type.toUpperCase() + p.square, this.translate.currentLang(), spokenNotation())).join(', ');
    return `${this.text('analysis.setup.white')}: ${side('w')}. ${this.text('analysis.setup.black')}: ${side('b')}. ${this.turn()}.`;
  });

  private text(key: string): string { return this.translate.instant(key); }
}
