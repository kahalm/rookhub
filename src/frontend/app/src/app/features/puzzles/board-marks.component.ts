import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Color, Key } from 'chessground/types';
import { squareLeftPct, squareTopPct } from './board-geometry.util';

/**
 * Feld-Auflagen des Löser-Bretts (`PuzzleBoardComponent`): Auswahlring und vorgemerkter Zug des Trainingsmodus, Rahmen
 * der aktuellen Figur (Ein-Klick). Reine Anzeige in Prozent des umgebenden positionierten Elements.
 */
@Component({
  selector: 'app-board-marks',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (selected(); as key) {
      <!-- DOM-Overlay als verlässliche Viz-Auswahlmarkierung (unabhängig von chessground-SVG). -->
      <div class="viz-select-overlay" [style.left.%]="left(key)" [style.top.%]="top(key)"></div>
    }
    @if (current(); as key) {
      <!-- Aktuelle Figur (Ein-Klick, 1.076.0): dezenter Rahmen um die zuletzt gezogene eigene Figur — ein Tipp auf ein
           Feld, das sie erreicht, zieht sie dorthin, ohne sie vorher anzutippen. -->
      <div class="current-piece-overlay" [style.left.%]="left(key)" [style.top.%]="top(key)"></div>
    }
    @if (premove(); as p) {
      <!-- Vorgemerkter Zug im Trainingsmodus (1.059.0): beide Felder getönt wie chessgrounds Premove; wird gespielt,
           sobald der Löser wieder am Zug ist. Antippen/Rechtsklick/Escape hebt ihn auf. -->
      <div class="viz-premove-overlay" data-premove="orig" [style.left.%]="left(p.orig)" [style.top.%]="top(p.orig)"></div>
      <div class="viz-premove-overlay" data-premove="dest" [style.left.%]="left(p.dest)" [style.top.%]="top(p.dest)"></div>
    }
  `,
  styles: [`
    :host { display: contents; }
    .viz-select-overlay {
      position: absolute;
      width: 12.5%; height: 12.5%;
      box-sizing: border-box;
      border: 0.6vmin solid #15781b;
      /* Untere Grenze, falls vmin sehr klein wird (Mobile Hochkant) — mindestens 4px. */
      border-width: max(0.6vmin, 4px);
      border-radius: 50%;
      pointer-events: none;
      z-index: 50;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4) inset;
    }
    .viz-premove-overlay {
      position: absolute;
      width: 12.5%; height: 12.5%;
      background: var(--rh-info);
      opacity: 0.45;
      pointer-events: none;
      z-index: 49;
    }
    .current-piece-overlay {
      position: absolute;
      width: 12.5%; height: 12.5%;
      box-sizing: border-box;
      border: max(0.35vmin, 2px) solid var(--rh-info);
      opacity: 0.7;
      pointer-events: none;
      z-index: 48;
    }
  `],
})
export class BoardMarksComponent {
  readonly orientation = input.required<Color>();
  /** Angetipptes Feld des Trainingsmodus (grüner Ring). */
  readonly selected = input<Key | null>(null);
  /** Feld der aktuellen Figur (Ein-Klick). */
  readonly current = input<Key | null>(null);
  /** Vorgemerkter Zug des Trainingsmodus. */
  readonly premove = input<{ orig: Key; dest: Key } | null>(null);

  left(key: Key): number { return squareLeftPct(key, this.orientation()); }
  top(key: Key): number { return squareTopPct(key, this.orientation()); }
}
