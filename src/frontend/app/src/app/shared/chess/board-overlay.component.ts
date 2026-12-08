import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Ebene für alles, was ÜBER einem chessground-Brett liegt (Umwandlungs-Auswahl, Feldrahmen): genau so groß wie das
 * GEZEICHNETE Brett, Ursprung links oben wie dieses.
 *
 * chessground rundet `cg-container` auf ganze Vielfache von 8 Gerätepixeln ab, die Brett-Hülle ist also bis zu 7 px größer.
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
      display: block; position: absolute; inset: 0; pointer-events: none;
      width: calc(var(---cg-width) / var(--rh-ui-zoom, 1)); height: calc(var(---cg-height) / var(--rh-ui-zoom, 1));
    }
  `],
})
export class BoardOverlayComponent {}

/**
 * Element, an das chessground die Brettmaße schreibt: die Hülle des Bretts — oder ein Vorfahre mit `data-board-dims`, wenn
 * dort auch etwas NEBEN dem Brett so hoch sein soll wie das Brett (Bewertungsleiste). Ein solcher Vorfahre enthält genau
 * ein Brett.
 */
export function boardDimsTarget(boardEl: HTMLElement): HTMLElement | undefined {
  return boardEl.closest<HTMLElement>('[data-board-dims]') ?? boardEl.parentElement ?? undefined;
}
