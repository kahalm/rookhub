import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BoardEval } from './summary-evals.util';

/**
 * Rahmen um ein Brett der Partie-Zusammenfassung (Wunsch 2026-11-30: „an jedem Brett immer die Engine-Bewertung“): rechts
 * neben dem Brett die Bewertungsleiste, unter dem Brett die Zahl (Weiß-Sicht, „+1.25“, „#3“, wie Analysebrett und Rückblick).
 * Das Brett kommt als Inhalt hinein; die Werte rechnet die Seite aus der tiefen Analyse ({@link summaryEvalIndex}) — hier wird
 * nichts gerechnet.
 *
 * Ohne Bewertung (Nebenlinie, nicht gerechnet, keine Analyse) gibt es weder Leiste noch Zahl. `reserve` hält ihren Platz trotzdem
 * frei — für Bretter, die blättern: sonst spränge das Brett um die Leistenbreite, sobald man in eine Variante zieht.
 * `fsRow`: über dem Brett steht die Vollbild-Knopfzeile (24 px), die Leiste beginnt erst auf Höhe der Brettkante (wie am
 * Analysebrett). `compact` = schmale Leiste für die kleinen Bretter im Fließtext.
 */
@Component({
  selector: 'app-summary-eval-frame',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.compact]': 'compact()' },
  template: `
    <div class="ef-row" data-board-dims>
      <div class="ef-board"><ng-content /></div>
      @if (value() || reserve()) {
        <!-- Die Leiste ist Bild zur Zahl darunter: der Vorleser liest die Zahl, nicht die Leiste. -->
        <div class="ef-bar" [class.ef-fs]="fsRow()" [class.ef-empty]="!value()" [class.ef-flipped]="flipped()" aria-hidden="true">
          @if (value(); as v) { <div class="ef-white" [style.height.%]="v.whiteHeight"></div> }
        </div>
      }
    </div>
    @if (value(); as v) {
      <div class="ef-num">{{ v.text }}</div>
    } @else if (reserve()) {
      <div class="ef-num" aria-hidden="true">&nbsp;</div>
    }
  `,
  styles: [`
    /* Farben wie die Leiste des Analysebretts: Weiß- und Schwarzanteil sind Figurenfarben und tragen in beiden Themen,
       der Rahmen aus dem Umriss-Token hält den weißen Teil im hellen Design sichtbar (a1-rk-evalbar-hell). */
    :host { display: block; --ef-white: rgb(245 245 245); --ef-black: rgb(58 58 58); --ef-width: 12px; }
    :host(.compact) { --ef-width: 8px; }
    .ef-row { display: flex; align-items: stretch; gap: 4px; }
    .ef-board { flex: 1 1 auto; min-width: 0; }
    /* So hoch wie das gezeichnete Brett (Maße von chessground an data-board-dims, shared/chess/board-overlay); ohne Maße auto = gestreckt. */
    .ef-bar { flex: 0 0 var(--ef-width); height: calc(var(---cg-height) / var(--rh-ui-zoom, 1)); position: relative; overflow: hidden; border-radius: 3px; box-sizing: border-box;
      background: var(--ef-black); border: 1px solid var(--mat-sys-outline); }
    .ef-bar.ef-fs { margin-top: 24px; }
    .ef-bar.ef-empty { visibility: hidden; }
    .ef-white { position: absolute; left: 0; right: 0; bottom: 0; background: var(--ef-white); transition: height .3s; }
    /* Brett aus Schwarz-Sicht: Weiß steht oben, also wächst auch sein Anteil von oben. */
    .ef-flipped .ef-white { bottom: auto; top: 0; }
    .ef-num { margin-top: 2px; text-align: center; font-weight: 600; font-variant-numeric: tabular-nums; font-size: 0.875rem;
      line-height: 1.4; padding-right: calc(var(--ef-width) + 4px); }
    @media (prefers-reduced-motion: reduce) { .ef-white { transition: none; } }
  `],
})
export class SummaryEvalFrameComponent {
  readonly value = input<BoardEval | null>(null);
  readonly flipped = input(false);
  readonly reserve = input(false);
  readonly fsRow = input(true);
  readonly compact = input(false);
}
