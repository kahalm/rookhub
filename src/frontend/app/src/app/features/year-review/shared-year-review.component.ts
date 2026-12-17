import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe } from '@ngx-translate/core';
import { AuthService } from '../../core/auth.service';
import { LatestRequest } from '../../shared/latest-request.util';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { ShareUnavailableComponent } from '../../shared/share-unavailable/share-unavailable.component';
import { SlideShowComponent } from './slides/slide-show.component';
import { C } from './slides/slide-draw';
import { slideIds } from './slides/slides';
import { YearReview } from './year-review.models';
import { YearReviewService } from './year-review.service';

/** Solange sie am `body` hängt, ist die Seite genau fensterhoch (Regeln in `styles.scss`). */
const STAGE_MODE = 'slide-stage-mode';

/** Öffentlicher Rückblick `/year/:token`: nur die Folien, als Bühne über die ganze Seite; Gäste finden am Ende den Weg zum Konto. */
@Component({
  selector: 'app-shared-year-review',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslatePipe, LoadErrorComponent, LoadingSpinnerComponent, ShareUnavailableComponent, SlideShowComponent],
  template: `
    <div class="page" [class.show]="showing()">
      @if (review(); as r) {
        <h1 [class.cdk-visually-hidden]="showing()">{{ (r.name ? 'yearReview.sharedTitle' : 'yearReview.title') | translate: { name: r.name, year: r.year } }}</h1>
        <app-slide-show only [review]="r">
          <ng-container ngProjectAs="[end]">
            @if (guest) { <a class="join" routerLink="/register" [style.background]="accent">{{ 'nav.register' | translate }}</a> }
          </ng-container>
        </app-slide-show>
      } @else if (gone()) {
        <app-share-unavailable textKey="yearReview.link.unavailable" />
      } @else if (failed()) {
        <app-load-error (retry)="load()" />
      } @else {
        <app-loading-spinner />
      }
    </div>
  `,
  styles: [`
    .page { max-width: min(var(--page-max-width), 96vw); margin: 16px auto; padding: 0 16px 32px; }
    .page.show { position: relative; width: 100%; max-width: none; height: 100%; margin: 0; padding: 0; }
    h1 { margin: 0 0 16px; overflow-wrap: anywhere; }
    .join { display: inline-flex; align-items: center; min-height: 44px; padding: 0 20px; border-radius: 4px; color: black; font-weight: 600; text-decoration: none; white-space: nowrap; }
    .join:focus-visible { outline: 2px solid white; outline-offset: 2px; }
  `],
})
export class SharedYearReviewComponent {
  private readonly service = inject(YearReviewService);
  private readonly request = new LatestRequest();
  private token = '';
  readonly review = signal<YearReview | null>(null);
  readonly gone = signal(false);
  readonly failed = signal(false);
  readonly showing = computed(() => { const r = this.review(); return !!r && slideIds(r).length > 0; });
  readonly guest = !inject(AuthService).isLoggedIn;
  readonly accent = C.orange;

  constructor() {
    const body = inject(DOCUMENT).body;
    effect(() => { body.classList.toggle(STAGE_MODE, this.showing()); });
    inject(DestroyRef).onDestroy(() => body.classList.remove(STAGE_MODE));
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(p => {
      this.token = p.get('token') ?? '';
      this.load();
    });
  }

  load(): void {
    this.review.set(null);
    this.gone.set(false);
    this.failed.set(false);
    this.request.run(this.service.shared(this.token), {
      next: r => this.review.set(r),
      error: (e: unknown) => ((e as HttpErrorResponse)?.status === 404 ? this.gone : this.failed).set(true),
    });
  }
}
