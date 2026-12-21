import { ChangeDetectionStrategy, Component, ElementRef, booleanAttribute, computed, effect, inject, input, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { scan } from 'rxjs/operators';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MatIconModule } from '@angular/material/icon';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { YearReview } from '../year-review.models';
import { SlideDeckComponent } from './slide-deck.component';
import { canvasMeasure } from './slide-draw';
import { loadSlideFonts } from './slide-fonts';
import { SlideGalleryComponent } from './slide-gallery.component';
import { buildSlides, slideIds } from './slides';
import { publicOrigin } from '../../../core/partner-site';

/** Folien eines Rückblicks: auf der eigenen Seite samt Bildern zum Teilen, beim öffentlichen Link (`only`) nur die Folien als Bühne. */
@Component({
  selector: 'app-slide-show',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, MatIconModule, LoadingSpinnerComponent, SlideDeckComponent, SlideGalleryComponent],
  host: { '[class.only]': 'only() && !empty()' },
  template: `
    @if (empty()) {
      <div class="empty">
        <mat-icon>calendar_month</mat-icon>
        <p>{{ 'yearReview.empty.text' | translate: { year: review().year } }}</p>
        <ng-content select="[empty]" />
      </div>
    } @else if (!fontsReady()) {
      <app-loading-spinner />
    } @else {
      <app-slide-deck [slides]="slides()" [stage]="only()"><ng-content select="[end]" ngProjectAs="[end]" /></app-slide-deck>
      <ng-content />
      @if (!only()) { <app-slide-gallery [slides]="slides()" [year]="review().year" /> }
    }
  `,
  styles: [`
    :host(.only) { display: block; height: 100%; }
    .empty { display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; padding: 48px 16px; }
    .empty mat-icon { font-size: 48px; width: 48px; height: 48px; opacity: 0.6; }
    .empty p { margin: 0; max-width: 52ch; }
  `],
})
export class SlideShowComponent {
  readonly review = input.required<YearReview>();
  /** Nur die Folien, in voller Höhe, ohne Bilder zum Teilen. */
  readonly only = input(false, { transform: booleanAttribute });

  private readonly translate = inject(TranslateService);
  /** Zählt mit, wenn eine Sprachdatei nachgeladen ist. */
  private readonly texts = toSignal(this.translate.onTranslationRefresh.pipe(scan(n => n + 1, 0)));
  private readonly measure = canvasMeasure();
  readonly fontsReady = signal(false);
  readonly empty = computed(() => slideIds(this.review()).length === 0);
  readonly slides = computed(() => {
    const lang = this.translate.currentLang() || 'en';
    this.texts();
    return buildSlides({
      review: this.review(), lang, measure: this.measure, host: new URL(publicOrigin()).host,
      t: (key, params) => this.translate.instant(key, params),
    });
  });

  constructor() {
    // Fehlt das Einhorn, zeigte der Browser sein Symbol für kaputte Bilder in voller Größe über dem Titel. `error` steigt nicht auf: abfangen.
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement.addEventListener('error', e => {
      if (e.target instanceof SVGImageElement) e.target.style.display = 'none';
    }, true);
    // Erst mit geladener Schrift messen: sonst stimmten Umbruch und Größen nicht.
    effect(onCleanup => {
      const r = this.review();
      const sample = [r.name, ...r.courses.map(c => c.name), r.bestWin?.opponent, r.bestWin?.event].join('') + 'äőšİ…';
      let alive = true;
      void loadSlideFonts(sample).then(() => { if (alive) this.fontsReady.set(true); });
      onCleanup(() => { alive = false; });
    });
  }
}
