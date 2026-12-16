import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe } from '@ngx-translate/core';
import { LatestRequest } from '../../shared/latest-request.util';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { ShareUnavailableComponent } from '../../shared/share-unavailable/share-unavailable.component';
import { SlideShowComponent } from './slides/slide-show.component';
import { YearReview } from './year-review.models';
import { YearReviewService } from './year-review.service';

/** Öffentlicher Rückblick `/year/:token`: nur die Folien. */
@Component({
  selector: 'app-shared-year-review',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, LoadErrorComponent, LoadingSpinnerComponent, ShareUnavailableComponent, SlideShowComponent],
  template: `
    <div class="page">
      @if (review(); as r) {
        <h1>{{ (r.name ? 'yearReview.sharedTitle' : 'yearReview.title') | translate: { name: r.name, year: r.year } }}</h1>
        <app-slide-show [review]="r" />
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
    h1 { margin: 0 0 16px; overflow-wrap: anywhere; }
  `],
})
export class SharedYearReviewComponent {
  private readonly service = inject(YearReviewService);
  private readonly request = new LatestRequest();
  private token = '';
  readonly review = signal<YearReview | null>(null);
  readonly gone = signal(false);
  readonly failed = signal(false);

  constructor() {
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
