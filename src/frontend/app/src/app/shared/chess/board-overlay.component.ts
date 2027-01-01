import { ChangeDetectionStrategy, Component } from '@angular/core';
import { uiZoomFactor } from '../../core/ui-scale';

/**
 * Ebene für alles, was ÜBER einem chessground-Brett liegt (Umwandlungs-Auswahl, Feldrahmen): genau so groß wie das
 * GEZEICHNETE Brett, mittig in der Hülle wie dieses.
 *
 * chessground rundet `cg-container` auf ganze Vielfache von 8 Gerätepixeln ab; die Bretter stellen sich mit
 * {@link snappedBoardWidth} gleich auf diese Breite, ihr Platz ist also bis zu 7 px größer.
 * Die Maße schreibt chessground selbst bei jedem Messen als `---cg-width`/`---cg-height` an {@link boardDimsTarget}
 * (`addDimensionsCssVarsTo`). Es sind Bildschirm-px: die UI-Größe (`html { zoom }`, core/ui-scale.ts) ist für
 * `cg-container` aufgehoben, für diese Ebene nicht — darum die Division. Ohne Maße wird die Deklaration ungültig
 * (→ `auto`), `inset: 0` füllt dann die Hülle.
 *
 * Klicks gehen durch; wer selbst bedienbar ist (Umwandlungs-Auswahl), setzt `pointer-events: auto`. Kein z-index: die
 * Auflagen behalten ihre Ebene.
 */
@Component({
  selector: 'app-board-overlay',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<ng-content />',
  styles: [`
    :host {
      display: block; position: absolute; inset: 0; margin-inline: auto; pointer-events: none;
      width: calc(var(---cg-width) / var(--rh-ui-zoom, 1)); height: calc(var(---cg-height) / var(--rh-ui-zoom, 1));
    }
  `],
})
export class BoardOverlayComponent {}

/** Kleine Zugabe gegen das Abrunden auf 1/64 px beim Layout — sonst fiele chessground um ein ganzes Vielfaches zurück. */
const SNAP_EPSILON = 1 / 32;

/**
 * Die Breite, auf der chessground in `width` px Platz wirklich zeichnet (ganze Vielfache von 8 Gerätepixeln). Die Bretter
 * setzen ihre Hülle darauf und sitzen mittig: sonst lag der Rest als Rand nur rechts und unten neben dem Brett.
 */
export function snappedBoardWidth(width: number): number {
  const px = uiZoomFactor() * (window.devicePixelRatio || 1);
  const snapped = Math.floor(width * px / 8 + 1e-6) * 8 / px;
  if (!(snapped > 0)) return width;
  return Number.isInteger(snapped) ? snapped : Math.min(width, snapped + SNAP_EPSILON);
}

/** Ab dieser Breite stehen die Koordinaten in voller Größe (DESIGN 5.12). */
const SMALL_BOARD_BELOW = 300;
/** Im E-Ink-Modus gibt es Koordinaten erst ab dieser Breite (DESIGN 3.6; d16-rk-eink-koordinaten-brett-306px). */
const EINK_COORDS_FROM = 340;

/**
 * Stufen kleiner Bretter als Klassen an der chessground-Hülle; es zählt die gezeichnete Breite.
 * `cg-small` (ab 200 px Platz, unter 300 px): Koordinaten 9 px und dicht in der Ecke (styles.scss, d15-rk-koordinaten-kleine-bretter).
 * `cg-eink-bare` (unter 340 px): wertet nur `_eink.scss` aus, dort ohne Koordinaten.
 */
export function markSmallBoard(el: HTMLElement, width: number): void {
  const drawn = snappedBoardWidth(width);
  el.classList.toggle('cg-small', width >= 200 && drawn < SMALL_BOARD_BELOW);
  el.classList.toggle('cg-eink-bare', drawn < EINK_COORDS_FROM);
}

/**
 * Element, an das chessground die Brettmaße schreibt: die Hülle des Bretts — oder ein Vorfahre mit `data-board-dims`, wenn
 * dort auch etwas NEBEN dem Brett so hoch sein soll wie das Brett (Bewertungsleiste). Ein solcher Vorfahre enthält genau
 * ein Brett.
 */
export function boardDimsTarget(boardEl: HTMLElement): HTMLElement | undefined {
  return boardEl.closest<HTMLElement>('[data-board-dims]') ?? boardEl.parentElement ?? undefined;
}
