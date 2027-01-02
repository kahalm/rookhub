import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { uiZoomFactor } from '../../core/ui-scale';

const STEP = 16;

/**
 * Senkrechter Griff zwischen Brett und rechter Spalte: ziehen, ←/→ oder Doppelklick (= Vorgabe). Gemeldet wird die gewünschte Breite
 * EINES Bretts; Grenzen setzt das Stylesheet der Seite, beim Loslassen zählt deshalb die sichtbare Breite.
 */
@Component({
  selector: 'app-board-grip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <div class="grip" role="separator" aria-orientation="vertical" tabindex="0" [attr.aria-label]="'boardView.resize' | translate" [attr.title]="'boardView.resize' | translate"
         (pointerdown)="start($event)" (keydown)="key($event)" (dblclick)="sized.emit(null)"></div>
  `,
  styles: [`
    :host { display: block; width: 12px; }
    .grip { position: relative; height: 100%; border-radius: 4px; cursor: col-resize; touch-action: none; }
    .grip::after { content: ''; position: absolute; left: 4px; top: 50%; width: 4px; height: 48px; margin-top: -24px; border-radius: 2px;
      background: color-mix(in srgb, var(--mat-sys-on-surface) 35%, transparent); }
    .grip:hover, .grip:focus-visible { background: color-mix(in srgb, var(--mat-sys-primary) 30%, transparent); outline: none; }
    @media (pointer: coarse) { .grip::before { content: ''; position: absolute; inset: calc(50% - 60px) -16px; } }
  `],
})
export class BoardGripComponent {
  readonly board = input.required<HTMLElement>();
  /** Wie viele Bretter nebeneinander stehen: der Weg der Maus verteilt sich auf sie. */
  readonly boards = input(1);
  /** Beim Ziehen, für jede Bewegung. */
  readonly sizing = output<number>();
  /** Fertig gezogen; `null` = zurück zur Vorgabe. */
  readonly sized = output<number | null>();

  start(event: PointerEvent): void {
    event.preventDefault();
    const grip = event.currentTarget as HTMLElement;
    grip.focus({ preventScroll: true });
    try { grip.setPointerCapture(event.pointerId); } catch { /* Zeiger schon wieder weg */ }
    const from = event.clientX;
    let moved = false;
    const move = (e: PointerEvent) => {
      if (e.clientX === from && !moved) return;
      moved = true;
      // Vom Griff aus gerechnet statt vom Anfang: beim ersten Ziehen kann die Karte unter dem Zeiger breiter werden.
      const r = grip.getBoundingClientRect();
      this.sizing.emit(Math.round(this.width() + (e.clientX - r.left - r.width / 2) / uiZoomFactor() / this.boards()));
    };
    const stop = () => {
      grip.removeEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel'] as const) grip.removeEventListener(type, stop);
      if (moved) this.sized.emit(this.width());
    };
    grip.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel'] as const) grip.addEventListener(type, stop);
  }

  /** ←/→ gehören hier dem Griff, die Partie blättert nicht mit. */
  key(event: KeyboardEvent): void {
    const by = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    this.sized.emit(this.width() + by);
  }

  private width(): number { return this.board().offsetWidth; }
}
