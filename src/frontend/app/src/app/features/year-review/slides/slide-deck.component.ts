import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { EinkService } from '../../../core/eink.service';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { isBoardHotkey } from '../../../shared/keyboard.util';
import { Slide } from './slides';

/** Unter dieser Breite zeigt das Blättern das quadratische Format, darüber das breite. */
const NARROW = 700;

/** Folien zum Blättern: Wischen, Pfeiltasten, Zurück/Weiter und die Segmente darüber. */
@Component({
  selector: 'app-slide-deck',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  host: { '(window:keydown)': 'onKey($event)' },
  template: `
    <div class="segments">
      @for (s of slides(); track s.id; let i = $index) {
        <button type="button" class="segment" [class.seen]="i <= index()" [attr.aria-current]="i === index() ? 'true' : null"
                [attr.aria-label]="(i + 1) + '/' + slides().length + ' ' + s.title" (click)="go(i)"></button>
      }
    </div>
    <div class="track" #track dir="ltr" tabindex="0" role="group" [attr.aria-label]="'yearReview.slidesLabel' | translate" (scroll)="onScroll()"
         [style.aspect-ratio]="format() === 'wide' ? '16 / 9' : '1'">
      @for (html of rendered(); track $index) {
        <div class="slide" [class.play]="animate() && $index === index()" [attr.inert]="$index === index() ? null : ''" [innerHTML]="html"></div>
      }
    </div>
    <div class="controls">
      <button mat-icon-button type="button" [disabled]="index() === 0" (click)="go(index() - 1)" [appIconLabel]="'common.previous' | translate">
        <mat-icon>chevron_left</mat-icon>
      </button>
      <span class="count" aria-live="polite">{{ index() + 1 }} / {{ slides().length }}</span>
      <button mat-icon-button type="button" [disabled]="index() === slides().length - 1" (click)="go(index() + 1)" [appIconLabel]="'common.next' | translate">
        <mat-icon>chevron_right</mat-icon>
      </button>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .segments { display: flex; gap: 4px; }
    .segment { flex: 1; height: 24px; padding: 0; border: 0; background: transparent; cursor: pointer; position: relative; }
    .segment::before { content: ''; position: absolute; inset: 10px 0; border-radius: 2px; background: color-mix(in srgb, var(--rh-ink) 22%, transparent); }
    .segment.seen::before { background: var(--rh-accent, var(--mat-sys-primary)); }
    .segment:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 2px; }
    .track { display: flex; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory; scrollbar-width: none; background: black; border-radius: 8px;
      overscroll-behavior-x: contain; }
    .track::-webkit-scrollbar { display: none; }
    .track:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 2px; }
    .slide { flex: 0 0 100%; scroll-snap-align: start; scroll-snap-stop: always; }
    .slide ::ng-deep svg { display: block; width: 100%; height: 100%; }
    .controls { display: flex; align-items: center; justify-content: center; gap: 12px; margin-top: 4px; }
    .count { min-width: 64px; text-align: center; font-variant-numeric: tabular-nums; }
    @media (prefers-reduced-motion: no-preference) {
      .slide.play ::ng-deep .yr-graphic { animation: yr-build 0.9s ease-out backwards; }
    }
    @keyframes yr-build { from { clip-path: inset(100% -5% -5% -5%); } to { clip-path: inset(-5%); } }
  `],
})
export class SlideDeckComponent {
  readonly slides = input.required<readonly Slide[]>();

  readonly index = signal(0);
  readonly format = signal<'wide' | 'post'>('wide');
  private readonly eink = inject(EinkService);
  readonly animate = computed(() => !this.eink.enabled());
  private readonly sanitizer = inject(DomSanitizer);
  /** Vertrauen ist hier richtig: das SVG entsteht in `slides.ts`, jeder fremde Text geht dort durch `esc`. */
  readonly rendered = computed(() => this.slides().map(s => this.sanitizer.bypassSecurityTrustHtml(s.svg(this.format()))));
  private readonly track = viewChild.required<ElementRef<HTMLElement>>('track');

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement, destroy = inject(DestroyRef);
    afterNextRender(() => {
      const fit = () => {
        if (host.clientWidth) this.format.set(host.clientWidth < NARROW ? 'post' : 'wide');
        // Beim Drehen des Geräts auf derselben Folie bleiben.
        const t = this.track().nativeElement;
        t.scrollLeft = this.index() * t.clientWidth;
      };
      fit();
      const observer = new ResizeObserver(fit);
      observer.observe(host);
      destroy.onDestroy(() => observer.disconnect());
    });
    effect(() => {
      const last = this.slides().length - 1;
      untracked(() => { if (this.index() > last) this.index.set(Math.max(0, last)); });
    });
  }

  go(i: number): void {
    if (i < 0 || i >= this.slides().length) return;
    const t = this.track().nativeElement;
    const calm = this.eink.enabled() || matchMedia('(prefers-reduced-motion: reduce)').matches;
    t.scrollTo({ left: i * t.clientWidth, behavior: calm ? 'auto' : 'smooth' });
  }

  onScroll(): void {
    const t = this.track().nativeElement;
    if (t.clientWidth) this.index.set(Math.min(this.slides().length - 1, Math.max(0, Math.round(t.scrollLeft / t.clientWidth))));
  }

  onKey(e: KeyboardEvent): void {
    if (!isBoardHotkey(e) || document.querySelector('.cdk-overlay-backdrop-showing')) return;
    const to = { ArrowLeft: this.index() - 1, ArrowRight: this.index() + 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    this.go(to);
  }
}
