import { Directive, output } from '@angular/core';

const SLOP_PX = 8, MAX_MS = 300;

/** Kurzer Tipp mit dem Finger auf die linken bzw. rechten 40 % des Bretts blättert; alles mit Bewegung gehört dem Brett. */
@Directive({ selector: '[appBoardTapNav]', host: { '(pointerdown)': 'down($event)', '(pointerup)': 'up($event)', '(pointercancel)': 'start = null' } })
export class BoardTapNavDirective {
  readonly tapBack = output<void>();
  readonly tapForward = output<void>();
  start: { x: number; y: number; t: number } | null = null;

  down(e: PointerEvent): void {
    this.start = e.pointerType === 'touch' && e.isPrimary ? { x: e.clientX, y: e.clientY, t: Date.now() } : null;
  }

  up(e: PointerEvent): void {
    const s = this.start;
    this.start = null;
    if (!s || Math.hypot(e.clientX - s.x, e.clientY - s.y) > SLOP_PX || Date.now() - s.t > MAX_MS) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), at = r.width > 0 ? (e.clientX - r.left) / r.width : 0.5;
    if (at < 0.4) this.tapBack.emit(); else if (at > 0.6) this.tapForward.emit();
  }
}
