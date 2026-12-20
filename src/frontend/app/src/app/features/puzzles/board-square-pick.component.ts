import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Color, Key } from 'chessground/types';
import { TranslatePipe } from '@ngx-translate/core';
import { squareLeftPct, squareTopPct } from './board-geometry.util';

const FILES = 'abcdefgh';

/**
 * Felder anklicken (Felderfrage eines Kurs-Quiz, 1.176.0, Chessly SPOTTER_QUIZ): 64 durchsichtige Knöpfe über dem Brett,
 * gewählte Felder mit Rahmen. Liegt in `app-board-overlay` (gleich groß wie das gezeichnete Brett); das Brett selbst ist
 * dabei nur lesend. Tastatur: jeder Knopf ist erreichbar und nennt sein Feld.
 */
@Component({
  selector: 'app-board-square-pick',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    @for (sq of squares; track sq) {
      <button type="button" class="pick" [class.picked]="selected().includes(sq)" [disabled]="disabled()"
              [style.left.%]="left(sq)" [style.top.%]="top(sq)" [attr.data-square]="sq"
              [attr.aria-pressed]="selected().includes(sq)"
              [attr.aria-label]="'book.quiz.squareLabel' | translate: { square: sq }"
              (click)="picked.emit(sq)"></button>
    }
  `,
  styles: [`
    :host { display: contents; }
    .pick {
      position: absolute; width: 12.5%; height: 12.5%; margin: 0; padding: 0;
      background: transparent; border: 0; cursor: pointer; pointer-events: auto; z-index: 45;
    }
    .pick:focus-visible { outline: 3px solid var(--rh-info); outline-offset: -3px; }
    .pick.picked { box-shadow: inset 0 0 0 max(0.6vmin, 4px) var(--rh-info); background: color-mix(in srgb, var(--rh-info) 25%, transparent); }
    .pick:disabled { cursor: default; }
  `],
})
export class BoardSquarePickComponent {
  readonly orientation = input<Color>('white');
  readonly selected = input<readonly string[]>([]);
  readonly disabled = input(false);
  readonly picked = output<string>();

  /** a8 … h1 (Lesereihenfolge von Weiß aus); die Lage rechnet `left`/`top` je Blickrichtung. */
  readonly squares: string[] = Array.from({ length: 64 }, (_, i) => FILES[i % 8] + (8 - Math.floor(i / 8)));

  left(sq: string): number { return squareLeftPct(sq as Key, this.orientation()); }
  top(sq: string): number { return squareTopPct(sq as Key, this.orientation()); }
}
