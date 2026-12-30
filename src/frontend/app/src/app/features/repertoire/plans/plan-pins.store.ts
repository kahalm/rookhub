import { Injectable, signal } from '@angular/core';
import { PLAN_PINS_MAX, PlanChapter, PlanSpot } from './plans.models';

/** Ein angepinntes Brett: eine Linie an einem Halbzug; der Halbzug lässt sich danach weiterblättern. */
export interface PlanPin { line: number; ply: number; }

/**
 * Bis zu drei angepinnte Bretter der Seite „Pläne“ (je Seite eine Instanz, `providers` der Seite). Gilt für das gerade
 * gewählte Kapitel: beim Wechsel räumt die Seite sie ab, weil Linie und Halbzug sonst auf andere Züge zeigten.
 */
@Injectable()
export class PlanPins {
  readonly pins = signal<readonly PlanPin[]>([]);

  isPinned(spot: PlanSpot): boolean {
    return this.pins().some(p => p.line === spot.line);
  }

  get full(): boolean { return this.pins().length >= PLAN_PINS_MAX; }

  /** Anpinnen bzw. wieder lösen. Je Linie höchstens ein Brett: dieselbe Linie noch einmal stellt es auf die neue Stelle. */
  toggle(spot: PlanSpot): void {
    const pins = this.pins();
    const at = pins.findIndex(p => p.line === spot.line);
    if (at >= 0 && pins[at].ply === spot.ply) this.pins.set(pins.filter((_, i) => i !== at));
    else if (at >= 0) this.pins.set(pins.map((p, i) => i === at ? { line: spot.line, ply: spot.ply } : p));
    else if (pins.length < PLAN_PINS_MAX) this.pins.set([...pins, { line: spot.line, ply: spot.ply }]);
  }

  /** Genau diese Stelle ist angepinnt (nicht nur ihre Linie). */
  isAt(spot: PlanSpot): boolean {
    return this.pins().some(p => p.line === spot.line && p.ply === spot.ply);
  }

  remove(index: number): void {
    this.pins.set(this.pins().filter((_, i) => i !== index));
  }

  /** Einen Halbzug vor oder zurück, in den Grenzen der Linie. */
  step(chapter: PlanChapter, index: number, delta: number): void {
    this.pins.set(this.pins().map((p, i) => {
      if (i !== index) return p;
      const last = (chapter.lines[p.line]?.moves.length ?? 1) - 1;
      return { line: p.line, ply: Math.max(0, Math.min(last, p.ply + delta)) };
    }));
  }

  clear(): void {
    if (this.pins().length) this.pins.set([]);
  }
}
