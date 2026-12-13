import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, input, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';

export const ZOOM_MAX = 5;

/**
 * Inhalt vergrößern: Knöpfe, Mausrad, zwei Finger. Vergrößert wird über die BREITE des Inhalts (kein `transform`), damit
 * Klicks, Scrollen und Chessground ihre Maße behalten; verschoben wird durch Scrollen.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-zoom-pane',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  template: `
    <div class="zp-bar">
      <span class="zp-title">{{ title() }}</span>
      <button mat-icon-button type="button" class="zp-out" (click)="zoomTo(zoom() / 1.5)" [disabled]="zoom() <= 1"
              [appIconLabel]="'analysis.boardPhoto.zoomOut' | translate"><mat-icon>zoom_out</mat-icon></button>
      <button mat-icon-button type="button" class="zp-in" (click)="zoomTo(zoom() * 1.5)" [disabled]="zoom() >= max"
              [appIconLabel]="'analysis.boardPhoto.zoomIn' | translate"><mat-icon>zoom_in</mat-icon></button>
      <button mat-icon-button type="button" class="zp-fit" (click)="zoomTo(1)" [disabled]="zoom() === 1"
              [appIconLabel]="'analysis.boardPhoto.zoomReset' | translate"><mat-icon>fit_screen</mat-icon></button>
    </div>
    <div #scroll class="zp-scroll" [class.zoomed]="zoom() > 1">
      <div class="zp-inner" [style.width]="width()"><ng-content /></div>
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .zp-bar { display: flex; align-items: center; min-height: 48px; }
    .zp-title { flex: 1 1 auto; font-weight: 500; min-width: 0; }
    .zp-scroll { overflow: auto; overscroll-behavior: contain; touch-action: pan-x pan-y; }
    .zp-scroll.zoomed { max-height: min(70vh, 640px); }
  `],
})
export class ZoomPaneComponent implements AfterViewInit, OnDestroy {
  readonly title = input('');
  readonly max = ZOOM_MAX;
  readonly zoom = signal(1);
  readonly width = computed(() => `${this.zoom() * 100}%`);
  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroll');
  private pinch: { distance: number; zoom: number } | null = null;
  private off: (() => void)[] = [];

  ngAfterViewInit(): void {
    const el = this.scroller().nativeElement;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) => {
      // capture + nicht passiv: das Brett darin darf zwei Finger nicht als Zug verstehen, der Browser nicht als Seitenzoom
      el.addEventListener(type, fn as EventListener, { capture: true, passive: false });
      this.off.push(() => el.removeEventListener(type, fn as EventListener, { capture: true }));
    };
    on('wheel', e => { e.preventDefault(); this.zoomTo(this.zoom() * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY); });
    on('touchstart', e => {
      if (e.touches.length !== 2) return;
      e.preventDefault(); e.stopPropagation();
      this.pinch = { distance: span(e), zoom: this.zoom() };
    });
    on('touchmove', e => {
      if (!this.pinch || e.touches.length !== 2) return;
      e.preventDefault(); e.stopPropagation();
      this.zoomTo(this.pinch.zoom * span(e) / this.pinch.distance,
        (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
    });
    on('touchend', e => { if (e.touches.length < 2) this.pinch = null; });
  }

  ngOnDestroy(): void { this.off.forEach(f => f()); }

  /** Vergrößern; der Punkt unter Maus/Fingern (sonst die Mitte) bleibt stehen. */
  zoomTo(value: number, clientX?: number, clientY?: number): void {
    const before = this.zoom();
    const z = Math.min(ZOOM_MAX, Math.max(1, value < 1.05 ? 1 : value));
    if (z === before) return;
    const el = this.scroller().nativeElement, box = el.getBoundingClientRect();
    const x = clientX === undefined ? el.clientWidth / 2 : clientX - box.left;
    const y = clientY === undefined ? el.clientHeight / 2 : clientY - box.top;
    const left = (el.scrollLeft + x) * z / before - x, top = (el.scrollTop + y) * z / before - y;
    this.zoom.set(z);
    requestAnimationFrame(() => { el.scrollLeft = left; el.scrollTop = top; });
  }
}

function span(e: TouchEvent): number {
  return Math.max(1, Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY));
}
