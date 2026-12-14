import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, input, model, signal, untracked, viewChild } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { BoardHomography, CORNER_NAMES, Corners, Pt } from '../../../shared/chess/board-homography';
import { WorkPhoto, orderOnPhoto } from './board-photo-image';

/** So nah (CSS-px) an einer Ecke greift man sie, statt eine neue zu setzen. */
const GRAB = 32;

/**
 * Die vier Brettecken auf dem Foto antippen und zurechtschieben. Reihenfolge beliebig: nach der vierten werden sie geordnet,
 * das Gitter erscheint mit a1/a8/h8/h1 und der Seite von Weiß. Um das Foto liegt ein Rand, damit auch eine abgeschnittene
 * Ecke gesetzt werden kann. Kommen alle vier von außen (Vorschlag der Brettsuche), liegt das Gitter sofort darüber. Solange der Finger liegt, zeigt eine Lupe die Stelle darunter.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-board-photo-corners',
  standalone: true,
  imports: [TranslatePipe],
  host: { '(window:resize)': 'measure()' },
  template: `
    <div class="bc-stage">
      <svg #svg class="bc-svg" [attr.viewBox]="viewBox()" [style.aspect-ratio]="ratio()"
           role="img" [attr.aria-label]="'analysis.boardPhoto.cornersTitle' | translate"
           (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointercancel)="up($event)">
        <svg:image [attr.href]="photo().url" x="0" y="0" [attr.width]="photo().width" [attr.height]="photo().height" />
        @for (l of lines(); track $index) {
          <svg:line class="bc-line-back" [attr.x1]="l[0].x" [attr.y1]="l[0].y" [attr.x2]="l[1].x" [attr.y2]="l[1].y" />
          <svg:line class="bc-line" [attr.x1]="l[0].x" [attr.y1]="l[0].y" [attr.x2]="l[1].x" [attr.y2]="l[1].y" />
        }
        @if (whiteSide(); as w) {
          <svg:text class="bc-label bc-white" [attr.x]="w.x" [attr.y]="w.y" [attr.font-size]="unit() * 15">{{ 'analysis.setup.white' | translate }}</svg:text>
        }
        @for (p of points(); track $index; let i = $index) {
          <svg:g class="bc-corner" [class.a1]="ordered() && i === 0" [attr.tabindex]="0" role="button"
                 [attr.aria-label]="name(i)" (keydown)="key($event, i)">
            <svg:circle [attr.cx]="p.x" [attr.cy]="p.y" [attr.r]="unit() * 11" />
            <svg:circle class="bc-dot" [attr.cx]="p.x" [attr.cy]="p.y" [attr.r]="unit() * 2" />
            <svg:text class="bc-label" [attr.x]="labelAt(i).x" [attr.y]="labelAt(i).y" [attr.font-size]="unit() * 17">{{ name(i) }}</svg:text>
          </svg:g>
        }
      </svg>
      @if (active() !== null) {
        <svg class="bc-loupe" [class.right]="loupeRight()" [attr.viewBox]="loupeBox()" aria-hidden="true">
          <svg:image [attr.href]="photo().url" x="0" y="0" [attr.width]="photo().width" [attr.height]="photo().height" />
          <svg:path class="bc-cross-back" [attr.d]="cross()" /><svg:path class="bc-cross" [attr.d]="cross()" />
        </svg>
      }
    </div>
  `,
  styles: [`
    .bc-stage { position: relative; }
    /* Höhe begrenzt, Breite folgt dem Seitenverhältnis: das ganze Foto bleibt ohne Scrollen sichtbar (Finger = Ecke, nicht Scrollen). */
    .bc-svg { display: block; max-width: 100%; max-height: min(62vh, 760px); margin-inline: auto; width: 100%; touch-action: none;
      cursor: crosshair; user-select: none; -webkit-user-select: none;
      background: color-mix(in srgb, currentColor 10%, transparent); }
    line { vector-effect: non-scaling-stroke; }
    .bc-line-back { stroke: var(--rh-photo-edge); stroke-width: 3; opacity: .55; }
    .bc-line { stroke: var(--rh-photo-line); stroke-width: 1.25; }
    .bc-corner circle { fill: rgba(0, 0, 0, .35); stroke: var(--rh-photo-line); stroke-width: 2.5; vector-effect: non-scaling-stroke; cursor: grab; }
    .bc-corner.a1 circle { stroke: var(--rh-photo-check); stroke-width: 4; }
    .bc-corner .bc-dot { fill: var(--rh-photo-line); stroke: none; }
    .bc-corner:focus { outline: none; }
    .bc-corner:focus-visible circle { stroke-width: 6; }
    .bc-label { fill: var(--rh-photo-line); stroke: var(--rh-photo-edge); stroke-width: 4px; paint-order: stroke; vector-effect: non-scaling-stroke; font-weight: 700;
      text-anchor: middle; dominant-baseline: central; pointer-events: none; }
    .bc-loupe { position: absolute; top: 4px; left: 4px; width: 132px; height: 132px; border-radius: 50%; background: var(--rh-photo-blank);
      border: 3px solid var(--rh-photo-line); box-shadow: 0 0 0 2px var(--rh-photo-edge); pointer-events: none; }
    .bc-loupe.right { left: auto; right: 4px; }
    .bc-cross-back, .bc-cross { fill: none; vector-effect: non-scaling-stroke; }
    .bc-cross-back { stroke: var(--rh-photo-edge); stroke-width: 3; }
    .bc-cross { stroke: var(--rh-photo-line); stroke-width: 1; }
  `],
})
export class BoardPhotoCornersComponent {
  readonly photo = input.required<WorkPhoto>();
  /** Die gesetzten Punkte; ab vier in der Reihenfolge a1, a8, h8, h1. */
  readonly points = model<Pt[]>([]);

  private readonly svg = viewChild.required<ElementRef<SVGSVGElement>>('svg');
  readonly active = signal<number | null>(null);
  /** Fotopixel je CSS-Pixel — Griffe und Schrift bleiben damit bei jeder Fotogröße gleich groß. */
  readonly unit = signal(1);
  private grabOffset: Pt = { x: 0, y: 0 };

  private readonly pad = computed(() => Math.round(Math.max(this.photo().width, this.photo().height) * 0.14));
  /** Gezeigter Ausschnitt: erst das ganze Foto samt Rand, mit vier Ecken das Brett groß (zum genauen Nachschieben). */
  private readonly view = computed(() => {
    const p = this.photo(), d = this.pad();
    return this.close() ?? { x: -d, y: -d, w: p.width + 2 * d, h: p.height + 2 * d };
  });
  private readonly close = signal<{ x: number; y: number; w: number; h: number } | null>(null);
  readonly viewBox = computed(() => { const v = this.view(); return `${v.x} ${v.y} ${v.w} ${v.h}`; });
  readonly ratio = computed(() => this.view().w / this.view().h);
  readonly ordered = computed(() => this.points().length === 4);
  readonly homography = computed(() => this.ordered() ? BoardHomography.from(this.points() as Corners) : null);
  readonly lines = computed(() => {
    const h = this.homography();
    if (!h) return [];
    const out: [Pt, Pt][] = [];
    for (let i = 0; i <= 8; i++) out.push([h.toPhoto(i, 0), h.toPhoto(i, 8)], [h.toPhoto(0, i), h.toPhoto(8, i)]);
    return out;
  });
  /** Neben der 1. Reihe, außerhalb des Bretts: hier saß Weiß. */
  readonly whiteSide = computed(() => {
    const h = this.homography();
    if (!h) return null;
    const a = h.toPhoto(4, 0), b = h.toPhoto(4, 1);
    const len = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    return { x: a.x + (a.x - b.x) / len * this.unit() * 22, y: a.y + (a.y - b.y) / len * this.unit() * 22 };
  });
  readonly loupeRight = computed(() => { const a = this.active(); return a !== null && this.points()[a].x < this.view().x + this.view().w / 2; });
  private readonly loupeSize = computed(() => this.unit() * 44);
  readonly loupeBox = computed(() => {
    const p = this.points()[this.active() ?? 0], s = this.loupeSize();
    return `${p.x - s / 2} ${p.y - s / 2} ${s} ${s}`;
  });
  readonly cross = computed(() => {
    const p = this.points()[this.active() ?? 0], s = this.loupeSize() / 2;
    return `M${p.x - s} ${p.y}H${p.x + s}M${p.x} ${p.y - s}V${p.y + s}`;
  });

  constructor() {
    afterNextRender(() => { if (!this.ordered()) this.measure(); });
    // Alle vier Ecken da und kein Finger liegt: aufs Brett zoomen — nach dem Loslassen, beim Zurückkommen, beim Vorschlag
    effect(() => { if (this.ordered() && this.active() === null) untracked(() => this.zoomToBoard()); });
  }

  /** Griffgröße an die angezeigte Fotogröße anpassen (auch nach dem Drehen des Geräts). */
  measure(): void { const m = this.svg().nativeElement.getScreenCTM(); if (m?.a) this.unit.set(1 / m.a); }

  name(i: number): string { return this.ordered() ? CORNER_NAMES[i] : `${i + 1}`; }

  /** Beschriftung vom Brett weg, damit sie kein Feld verdeckt. */
  labelAt(i: number): Pt {
    const pts = this.points(), p = pts[i], d = this.unit() * 25;
    const cx = pts.reduce((s, q) => s + q.x, 0) / pts.length, cy = pts.reduce((s, q) => s + q.y, 0) / pts.length;
    const len = Math.hypot(p.x - cx, p.y - cy);
    return len < 1 ? { x: p.x, y: p.y - d } : { x: p.x + (p.x - cx) / len * d, y: p.y + (p.y - cy) / len * d };
  }

  down(e: PointerEvent): void {
    if (this.active() !== null || e.button > 0) return;
    const at = this.toPhoto(e);
    if (!at) return;
    e.preventDefault();
    this.unit.set(at.unit);
    const pts = this.points();
    let hit = -1, best = GRAB * at.unit;
    pts.forEach((p, i) => { const d = Math.hypot(p.x - at.x, p.y - at.y); if (d < best) { best = d; hit = i; } });
    if (hit < 0) {
      if (pts.length >= 4) return;
      this.points.set([...pts, { x: at.x, y: at.y }]);
      hit = pts.length;
      this.fourthJustSet = hit === 3;
      this.grabOffset = { x: 0, y: 0 };
    } else {
      // Beim Greifen springt die Ecke nicht unter den Finger — sonst verschöbe schon das Antippen sie.
      this.grabOffset = { x: pts[hit].x - at.x, y: pts[hit].y - at.y };
    }
    this.active.set(hit);
    try { this.svg().nativeElement.setPointerCapture(e.pointerId); } catch { /* künstliche Ereignisse in Tests */ }
  }

  move(e: PointerEvent): void {
    const i = this.active();
    const at = i === null ? null : this.toPhoto(e);
    if (i === null || !at) return;
    this.put(i, { x: at.x + this.grabOffset.x, y: at.y + this.grabOffset.y });
  }

  up(_: PointerEvent): void {
    if (this.active() === null) return;
    this.active.set(null);
    if (this.fourthJustSet) this.order();
  }

  private zoomToBoard(): void {
    const xs = this.points().map(p => p.x), ys = this.points().map(p => p.y);
    const left = Math.min(...xs), top = Math.min(...ys), w = Math.max(...xs) - left, h = Math.max(...ys) - top;
    const m = Math.max(w, h) * 0.22;
    this.close.set({ x: left - m, y: top - m, w: w + 2 * m, h: h + 2 * m });
    requestAnimationFrame(() => this.measure());
  }

  private fourthJustSet = false;
  /** Nach der vierten Ecke: ordnen und a1 auf ein dunkles Feld legen. Danach nie wieder von selbst (sonst nähme das
   *  nächste Verschieben eine Drehung von Hand zurück). */
  private order(): void {
    this.fourthJustSet = false;
    this.points.set(orderOnPhoto(this.points(), this.photo().canvas));
  }

  /** Von vorn: alle Ecken weg. */
  reset(): void {
    this.fourthJustSet = false; this.active.set(null); this.points.set([]); this.close.set(null);
    requestAnimationFrame(() => this.measure());
  }

  key(e: KeyboardEvent, i: number): void {
    const step = (e.shiftKey ? 10 : 1) * this.unit();
    const d: Record<string, Pt> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
    const v = d[e.key];
    if (!v) return;
    e.preventDefault();
    const p = this.points()[i];
    this.put(i, { x: p.x + v.x, y: p.y + v.y });
  }

  private put(i: number, p: Pt): void {
    const { width, height } = this.photo(), d = this.pad() * 2;   // weiter als der gezeigte Rand: ein Vorschlag darf auch dort liegen
    const q = { x: Math.min(width + d, Math.max(-d, p.x)), y: Math.min(height + d, Math.max(-d, p.y)) };
    this.points.update(list => list.map((old, k) => k === i ? q : old));
  }

  private toPhoto(e: PointerEvent): (Pt & { unit: number }) | null {
    const m = this.svg().nativeElement.getScreenCTM();
    if (!m || !m.a) return null;
    return { x: (e.clientX - m.e) / m.a, y: (e.clientY - m.f) / m.d, unit: 1 / m.a };
  }
}
