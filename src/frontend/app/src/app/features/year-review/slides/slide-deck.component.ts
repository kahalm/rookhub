import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, booleanAttribute, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { uiZoomFactor } from '../../../core/ui-scale';
import { EinkService } from '../../../core/eink.service';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { isBoardHotkey } from '../../../shared/keyboard.util';
import { C, SLIDE_SIZE, SlideFormat } from './slide-draw';
import { Slide } from './slides';

/** Handy, eigene Seite: Höhe von Kopfleiste, Segmenten und Knöpfen; der Rest des Fensters gehört der Folie. */
const AROUND = 140;
/** Schmalere Folienspalte = Handy (Fenster unter 600 px abzüglich Seitenrand). */
const NARROW = 540;
/** Sonst zählt, was wirklich über der Folie steht (Titel, Hinweise); diese Höhe bleibt für die Blätterzeile. */
const CONTROLS = 56;
const MIN_HEIGHT = 320;
/** So viel mehr Fläche muss ein anderes Format füllen, bevor umgeschaltet wird: kein Flackern beim Ziehen am Fenster. */
const MARGIN = 1.08;

/** Das Format, das eine Fläche am besten ausfüllt; das gezeigte (`current`) bleibt, solange ein anderes nicht deutlich besser passt. */
export function bestFormat(width: number, height: number, current?: SlideFormat): SlideFormat {
  const area = (f: SlideFormat) => { const [w, h] = SLIDE_SIZE[f], s = Math.min(width / w, height / h); return s * s * w * h; };
  const best = (['wide', 'post', 'story'] as const).reduce((a, f) => area(f) > area(a) ? f : a);
  return current && area(best) < area(current) * MARGIN ? current : best;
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
         [style.height.px]="height()">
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
    /* Gesperrt gedämpft statt durchscheinend (DESIGN 7), auf der schwarzen Bühne mindestens 4,5:1. Steht hinter der Handy-Regel,
       sonst nähme .step.on dort die volle Farbe. */
    .step:disabled, .edge:disabled { background: transparent; color: color-mix(in srgb, var(--yr-accent) 72%, black); border-style: dashed;
      border-color: currentColor; cursor: default; }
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
  /** Höhe der Folie auf der eigenen Seite; auf der Bühne bestimmt sie der Rahmen. */
  readonly height = signal<number | null>(null);
  /** Breite, für die die Scroll-Stellung gilt. */
  private fitted = 0;
  private readonly eink = inject(EinkService);
  readonly animate = computed(() => !this.eink.enabled());
  private readonly sanitizer = inject(DomSanitizer);
  /** Vertrauen ist hier richtig: das SVG entsteht in `slides.ts`, jeder fremde Text geht dort durch `esc`. */
  readonly rendered = computed(() => this.slides().map(s => this.sanitizer.bypassSecurityTrustHtml(s.svg(this.format()))));
  readonly track = viewChild.required<ElementRef<HTMLElement>>('track');

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement, destroy = inject(DestroyRef);
    afterNextRender(() => {
      const fit = () => {
        const t = this.track().nativeElement, w = t.clientWidth;
        if (!w) return;
        // clientHeight des Dokuments statt innerHeight: die ein- und ausfahrende Adressleiste am Handy ändert es nicht.
        // Beides zählt unter der UI-Größe (zoom) ungezoomt, die Folie dagegen in px der Seite.
        const zoom = uiZoomFactor();
        const around = w < NARROW ? AROUND : (t.getBoundingClientRect().top + window.scrollY) / zoom + CONTROLS;
        const room = this.stage() ? t.clientHeight : Math.max(MIN_HEIGHT, document.documentElement.clientHeight / zoom - around);
        const format = bestFormat(w, room, this.fitted ? this.format() : undefined), [sw, sh] = SLIDE_SIZE[format];
        this.format.set(format);
        this.height.set(this.stage() ? null : Math.round(Math.min(room, w * sh / sw)));
        const tall = Math.min(t.clientHeight, t.clientWidth * 16 / 9);
        this.endBottom.set(this.format() === 'story' ? Math.round((t.clientHeight - tall) / 2 + tall * 0.04) : 8);
        // Beim Drehen des Geräts oder Ziehen am Fenster auf derselben Folie bleiben. Ändert sich nur die Höhe der Seite
        // (Bilder zum Teilen laden), nicht anfassen: sonst spränge die Folie mitten im Wischen zurück.
        if (w === this.fitted) return;
        this.fitted = w;
        t.scrollLeft = this.index() * w;
      };
      fit();
      const observer = new ResizeObserver(fit);
      observer.observe(host);
      // Kommt über den Folien eine Hinweiszeile dazu, ändert sich nur die Höhe der Seite darum herum.
      if (!this.stage()) for (let p = host.parentElement; p && p !== document.body; p = p.parentElement) observer.observe(p);
      // Auf der eigenen Seite ändert eine andere Fensterhöhe die Maße des Elements nicht.
      window.addEventListener('resize', fit);
      destroy.onDestroy(() => { observer.disconnect(); window.removeEventListener('resize', fit); });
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
    // Breite gerade geändert, noch nicht nachgestellt: die alte Scroll-Stellung zeigte eine andere Folie an.
    if (t.clientWidth && t.clientWidth === this.fitted) this.index.set(Math.min(this.slides().length - 1, Math.max(0, Math.round(t.scrollLeft / t.clientWidth))));
  }

  onKey(e: KeyboardEvent): void {
    if (!isBoardHotkey(e) || document.querySelector('.cdk-overlay-backdrop-showing')) return;
    const to = { ArrowLeft: this.index() - 1, ArrowRight: this.index() + 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    this.go(to);
  }
}
