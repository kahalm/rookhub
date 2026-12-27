import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/**
 * Tippzonen zum Blättern: linker und rechter Rand eines Bretts, das man nur ansieht. Liegt in derselben `position: relative`-Hülle
 * wie das Brett, das ihre volle Breite hat. Nur bis 768 px Fensterbreite; darüber gibt es Zugleiste und Pfeiltasten.
 *
 * Nur über dem Brett selbst (quadratisch, unten in der Hülle: 40 % breit, 2,5-mal so hoch), nicht über der Knopfzeile darüber:
 * sonst blätterte ein Tipp auf „Brett drehen“ oder „FEN kopieren“. Nicht über einem Brett, auf dem man ziehen kann.
 */
@Component({
  selector: 'app-board-tap',
  standalone: true,
  host: { '[class.always]': 'always()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="board-tap board-tap-prev" aria-hidden="true" (click)="previous.emit()"></div>
    <div class="board-tap board-tap-next" aria-hidden="true" (click)="next.emit()"></div>
  `,
  styles: [`
    :host { display: contents; }
    .board-tap { display: none; position: absolute; bottom: 0; width: 40%; aspect-ratio: 2 / 5; z-index: 10; cursor: pointer;
      touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
    .board-tap-prev { left: 0; }
    .board-tap-next { right: 0; }
    :host(.always) .board-tap { display: block; }
    @media (max-width: 768px) { .board-tap { display: block; } }
  `],
})
export class BoardTapComponent {
  /** Auch über 768 px, wo die Seite selbst entscheidet, dass sie ein Handy ist (quer gehalten). */
  readonly always = input(false);
  readonly previous = output<void>();
  readonly next = output<void>();
}
