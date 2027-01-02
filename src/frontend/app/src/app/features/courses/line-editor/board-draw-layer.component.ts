import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output } from '@angular/core';
import { keyAtPoint } from '../../puzzles/board-geometry.util';

/**
 * Zeichenfläche über einem Brett für Finger und linke Maustaste: Tippen markiert ein Feld, Ziehen macht einen Pfeil. Sie liegt nur
 * im Zeichenmodus über dem Brett (der Rechtsklick des Bretts geht immer).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-board-draw-layer',
  template: '',
  styles: [':host { position: absolute; inset: auto 0 0; aspect-ratio: 1; z-index: 5; touch-action: none; cursor: crosshair; }'],
  host: { '(pointerdown)': 'down($event)', '(pointerup)': 'up($event)', '(pointercancel)': 'from = null', '(contextmenu)': '$event.preventDefault()' },
})
export class BoardDrawLayerComponent {
  readonly orientation = input<'white' | 'black'>('white');
  readonly drawn = output<{ orig: string; dest: string | null }>();
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected from: string | null = null;

  /** Das gezeichnete Brett ist wenige Pixel schmaler als sein Platz und sitzt mittig. */
  private key(e: PointerEvent, clamp: boolean): string | null {
    const board = this.el.parentElement?.querySelector('cg-board') ?? this.el;
    return keyAtPoint(board.getBoundingClientRect(), e.clientX, e.clientY, this.orientation(), clamp);
  }

  protected down(e: PointerEvent): void {
    if (e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    this.from = this.key(e, false);
    try { this.el.setPointerCapture(e.pointerId); } catch { /* Zeiger schon wieder weg */ }
  }

  protected up(e: PointerEvent): void {
    const from = this.from;
    this.from = null;
    const to = from && this.key(e, true);
    if (from && to) this.drawn.emit({ orig: from, dest: to === from ? null : to });
  }
}
