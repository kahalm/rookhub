import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, booleanAttribute, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { EinkService } from '../../../core/eink.service';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { isBoardHotkey } from '../../../shared/keyboard.util';
import { C, SLIDE_SIZE, SlideFormat } from './slide-draw';
import { Slide } from './slides';

/** Unter dieser Breite zeigt das Blättern das quadratische Format, darüber das breite. */
const NARROW = 700;

/** Das Format, das eine Fläche am besten ausfüllt. */
export function bestFormat(width: number, height: number): SlideFormat {
  const area = (f: SlideFormat) => { const [w, h] = SLIDE_SIZE[f], s = Math.min(width / w, height / h); return s * s * w * h; };
  return (['wide', 'post', 'story'] as const).reduce((best, f) => area(f) > area(best) ? f : best);
}

/**
 * Folien zum Blättern: Wischen, Pfeiltasten, Zurück/Weiter und die Segmente darüber. Mit `stage` füllt das Ganze als schwarze
 * Bühne den Rahmen: Punkte unten, Pfeile am Rand, auf der letzten Folie zusätzlich, was als `[end]` hineingegeben ist.
 */
@Component({
  selector: 'app-slide-deck',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  host: { '(window:keydown)': 'onKey($event)', '[class.stage]': 'stage()', '[style.--yr-accent]': 'accent', '[style.--yr-end-bottom.px]': 'endBottom()' },
  template: `
    <div class="segments">
      @for (s of slides(); track s.id; let i = $index) {
        <button type="button" class="segment" [class.seen]="i <= index()" [class.current]="i === index()" [attr.aria-current]="i === index() ? 'true' : null"
                [attr.aria-label]="(i + 1) + '/' + slides().length + ' ' + s.title" (click)="go(i)"></button>
      }
    </div>
    <div class="track" #track dir="ltr" tabindex="0" role="group" [attr.aria-label]="'yearReview.slidesLabel' | translate" (scroll)="onScroll()"
         [style.aspect-ratio]="stage() ? null : format() === 'wide' ? '16 / 9' : '1'">
      @for (html of rendered(); track $index) {
        <div class="slide" [class.play]="animate() && $index === index()" [attr.inert]="$index === index() ? null : ''" [innerHTML]="html"></div>
      }
    </div>
    @if (stage()) {
      @if (format() === 'wide') {
        <button type="button" class="edge prev" [disabled]="index() === 0" (click)="go(index() - 1)" [appIconLabel]="'common.previous' | translate"><mat-icon>chevron_left</mat-icon></button>
        <button type="button" class="edge next" [disabled]="index() === slides().length - 1" (click)="go(index() + 1)" [appIconLabel]="'common.next' | translate"><mat-icon>chevron_right</mat-icon></button>
      }
      <div class="end" [class.off]="index() !== slides().length - 1"><ng-content select="[end]" /></div>
      <div class="steps">
        <button type="button" class="step back" [disabled]="index() === 0" (click)="go(index() - 1)" [attr.aria-label]="'common.previous' | translate">
          <mat-icon>chevron_left</mat-icon><span>{{ 'common.previous' | translate }}</span>
        </button>
        <button type="button" class="step on" [disabled]="index() === slides().length - 1" (click)="go(index() + 1)" [attr.aria-label]="'common.next' | translate">
          <span>{{ 'common.next' | translate }}</span><mat-icon>chevron_right</mat-icon>
        </button>
      </div>
      <span class="cdk-visually-hidden count" aria-live="polite">{{ index() + 1 }} / {{ slides().length }}</span>
    } @else {
    <div class="controls">
      <button mat-icon-button type="button" [disabled]="index() === 0" (click)="go(index() - 1)" [appIconLabel]="'common.previous' | translate">
        <mat-icon>chevron_left</mat-icon>
      </button>
      <span class="count" aria-live="polite">{{ index() + 1 }} / {{ slides().length }}</span>
      <button mat-icon-button type="button" [disabled]="index() === slides().length - 1" (click)="go(index() + 1)" [appIconLabel]="'common.next' | translate">
        <mat-icon>chevron_right</mat-icon>
      </button>
    </div>
    }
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
    /* Bühne: eine schwarze Fläche in der vorgegebenen Höhe, unten eine Leiste mit Schluss-Knopf, Punkten und Zurück/Weiter. */
    :host(.stage) { display: grid; position: relative; direction: ltr; height: 100%; min-height: 0; overflow: hidden; background: black;
      grid-template: 'track track track' minmax(0, 1fr) 'end dots steps' auto / minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; }
    :host(.stage) .track { grid-area: track; align-self: stretch; min-width: 0; border-radius: 0; }
    :host(.stage) .track:focus-visible { outline-offset: -2px; }
    :host(.stage) .segments { grid-area: dots; gap: 0; }
    :host(.stage) .segment { flex: 0 1 auto; width: 24px; min-width: 0; height: 44px; }
    :host(.stage) .segment.current { width: 48px; }
    :host(.stage) .segment::before { inset: 17px 5px; border-radius: 5px; background: color-mix(in srgb, white 38%, black); }
    :host(.stage) .segment.current::before { background: var(--yr-accent); }
    :host(.stage) :focus-visible { outline-color: white; }
    .end { grid-area: end; padding: 8px 16px; }
    .end.off { visibility: hidden; }
    .steps { grid-area: steps; display: flex; justify-content: flex-end; gap: 12px; padding: 8px 16px; }
    .step, .edge { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; cursor: pointer; font: inherit; font-weight: 600; }
    .step { min-width: 112px; padding: 0 16px; border: 1px solid var(--yr-accent); border-radius: 4px; background: transparent; color: var(--yr-accent); }
    .step.on { background: var(--yr-accent); color: black; }
    .step mat-icon { display: none; }
    .edge { position: absolute; top: calc(50% - 60px); width: 44px; height: 64px; z-index: 1; padding: 0; border: 0; background: transparent; color: var(--yr-accent); }
    .edge mat-icon { flex: none; width: 40px; height: 40px; font-size: 40px; }
    .edge.prev { left: 0; }
    .edge.next { right: 0; }
    .step:disabled, .edge:disabled { opacity: 0.35; cursor: default; }
    @media (max-width: 799.98px) {
      :host(.stage) { grid-template: 'track track track' minmax(0, 1fr) 'back dots on' auto / 48px minmax(0, 1fr) 48px; }
      :host(.stage) .segments { justify-content: center; }
      .steps { display: contents; }
      .step { min-width: 0; width: 48px; padding: 0; border: 0; }
      .step.on { background: transparent; color: var(--yr-accent); }
      .step.back { grid-area: back; }
      .step.on { grid-area: on; }
      .step span { display: none; }
      .step mat-icon { display: block; flex: none; width: 32px; height: 32px; font-size: 32px; }
      .end { grid-area: track; align-self: end; justify-self: center; padding: 0 0 var(--yr-end-bottom); z-index: 1; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .slide.play ::ng-deep .yr-graphic { animation: yr-build 0.9s ease-out backwards; }
    }
    @keyframes yr-build { from { clip-path: inset(100% -5% -5% -5%); } to { clip-path: inset(-5%); } }
  `],
})
export class SlideDeckComponent {
  readonly slides = input.required<readonly Slide[]>();
  /** Füllt als Bühne die ganze Höhe des Rahmens (öffentlicher Link). */
  readonly stage = input(false, { transform: booleanAttribute });
  readonly accent = C.orange;
  /** Abstand des Schluss-Knopfs auf schmalen Schirmen: hochkant in die freie Zone zwischen Namenszeile und Warnband. */
  readonly endBottom = signal(8);

  readonly index = signal(0);
  readonly format = signal<SlideFormat>('wide');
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
        const t = this.track().nativeElement;
        if (host.clientWidth) this.format.set(this.stage() ? bestFormat(t.clientWidth, t.clientHeight) : host.clientWidth < NARROW ? 'post' : 'wide');
        const tall = Math.min(t.clientHeight, t.clientWidth * 16 / 9);
        this.endBottom.set(this.format() === 'story' ? Math.round((t.clientHeight - tall) / 2 + tall * 0.04) : 8);
        // Beim Drehen des Geräts auf derselben Folie bleiben.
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
