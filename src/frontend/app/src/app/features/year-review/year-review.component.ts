import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, of, switchMap } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { copyText } from '../../shared/clipboard.util';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { LatestRequest } from '../../shared/latest-request.util';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { SlideShowComponent } from './slides/slide-show.component';
import { YearReviewOwnDialogComponent } from './year-review-own-dialog.component';
import { OwnYearReview, RatingSource } from './year-review.models';
import { YearReviewService, defaultReviewYear } from './year-review.service';
import { publicOrigin } from '../../core/partner-site';

export const POLL_MS = 4000;
const POLL_TRIES = 30;

/** Eigener Jahresrückblick: Folien, Bilder, eigene Angaben und der öffentliche Link. */
@Component({
  selector: 'app-year-review',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule, MatSlideToggleModule, RouterLink, TranslatePipe, LoadErrorComponent,
    LoadingSpinnerComponent, SlideShowComponent],
  template: `
    <div class="page">
      <div class="head">
        <h1>{{ 'yearReview.title' | translate }}</h1>
        @if (own(); as o) {
          <div class="tools">
            @if (years().length > 1) {
              <mat-form-field appearance="outline" subscriptSizing="dynamic" class="year">
                <mat-label>{{ 'yearReview.year' | translate }}</mat-label>
                <mat-select [value]="o.review.year" (valueChange)="openYear($event)">
                  @for (y of years(); track y) { <mat-option [value]="y">{{ y }}</mat-option> }
                </mat-select>
              </mat-form-field>
            }
            <button mat-stroked-button type="button" class="edit" (click)="edit(o)"><mat-icon>edit</mat-icon>{{ 'yearReview.own.title' | translate }}</button>
          </div>
        }
      </div>
      @if (failed()) {
        <app-load-error (retry)="load()" />
      } @else if (unknownYear()) {
        <p class="note">{{ 'yearReview.noYear' | translate: { year: year() } }} <a routerLink="/year-review">{{ 'yearReview.toCurrent' | translate }}</a></p>
      } @else if (own()) {
        @let o = own()!;
        @if (o.externalPending && polling()) {
          <p class="note" role="status"><mat-icon>sync</mat-icon><span>{{ 'yearReview.external.pending' | translate }}</span></p>
        } @else if (o.externalFailed.length) {
          <p class="note"><mat-icon>cloud_off</mat-icon><span>{{ 'yearReview.external.failed' | translate: { sources: names(o.externalFailed) } }}</span></p>
        }
        @if (o.externalMissing.length) {
          <p class="note"><mat-icon>link</mat-icon><span>{{ 'yearReview.external.missing' | translate: { sources: names(o.externalMissing) } }}
            <a routerLink="/profile">{{ 'yearReview.external.toProfile' | translate }}</a></span></p>
        }
        <app-slide-show [review]="o.review">
          <div empty class="empty-links">
            <a mat-flat-button routerLink="/puzzles">{{ 'yearReview.empty.puzzles' | translate }}</a>
            <a mat-stroked-button routerLink="/courses">{{ 'yearReview.empty.courses' | translate }}</a>
          </div>
          <section class="share">
            <h2>{{ 'yearReview.link.title' | translate }}</h2>
            <p>{{ 'yearReview.link.text' | translate }}</p>
            <mat-slide-toggle class="link-toggle" [checked]="!!o.shareToken" [disabled]="busy()" (change)="toggleLink($event, o)">{{ 'yearReview.link.toggle' | translate }}</mat-slide-toggle>
            @if (o.shareToken) {
              <div class="link">
                <a [href]="link(o)" target="_blank" rel="noopener">{{ link(o) }}</a>
                <button mat-stroked-button type="button" class="copy" (click)="copy(o)"><mat-icon>content_copy</mat-icon>{{ 'yearReview.link.copy' | translate }}</button>
              </div>
            }
            @if (o.review.bestWin) {
              <mat-slide-toggle class="name-toggle" [checked]="!o.settings.hideOpponent" [disabled]="busy()" (change)="toggleName($event, o)">{{ 'yearReview.link.showOpponent' | translate }}</mat-slide-toggle>
            }
          </section>
        </app-slide-show>
      } @else {
        <app-loading-spinner />
      }
    </div>
  `,
  styles: [`
    .page { max-width: min(var(--page-max-width), 96vw); margin: 16px auto; padding: 0 16px 32px; }
    .head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin-bottom: 16px; }
    h1 { margin: 0; }
    h2 { margin: 0; }
    @media (max-width: 599.98px) { .head { gap: 16px; } }
    .tools { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
    .year { width: 120px; }
    .note { display: flex; align-items: center; flex-wrap: nowrap; gap: 8px; margin: 0 0 12px; }
    .note mat-icon { flex: none; }
    .share { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; margin-top: 32px; }
    .share p { margin: 0; max-width: 70ch; }
    .link { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
    .link a { overflow-wrap: anywhere; }
    .empty-links { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
  `],
})
export class YearReviewComponent {
  private readonly service = inject(YearReviewService);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly confirm = inject(ConfirmService);
  private readonly snack = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly year = signal(defaultReviewYear());
  readonly own = signal<OwnYearReview | null>(null);
  readonly failed = signal(false);
  readonly unknownYear = signal(false);
  readonly busy = signal(false);
  readonly polling = signal(false);
  readonly years = computed(() => {
    const first = this.own()?.firstYear ?? this.year(), now = new Date().getFullYear();
    return Array.from({ length: Math.max(1, now - first + 1) }, (_, i) => now - i);
  });

  private readonly request = new LatestRequest();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  /** Ohne Jahr in der Adresse: gibt es das Vorjahr (Januar) für ein neues Konto nicht, gilt das laufende. */
  private fallback = false;

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(p => {
      const year = Number(p.get('year'));
      this.fallback = !year;
      this.year.set(year || defaultReviewYear());
      this.load();
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  load(): void {
    this.stop();
    const year = this.year();
    this.own.set(null);
    this.failed.set(false);
    this.unknownYear.set(false);
    this.tries = 0;
    // Erst die Zeitzone melden (sie bestimmt die Tagesstunden) und fällige Abrufe anstoßen; geht das schief, gibt es die Zahlen trotzdem.
    this.request.run(this.service.refresh(year, timeZone()).pipe(catchError(() => of(null)), switchMap(() => this.service.own(year))), {
      next: own => this.show(own),
      error: (e: unknown) => {
        const missing = (e as HttpErrorResponse)?.status === 404, now = new Date().getFullYear();
        if (missing && this.fallback && year !== now) {
          this.fallback = false;
          this.year.set(now);
          this.load();
        } else (missing ? this.unknownYear : this.failed).set(true);
      },
    });
  }

  private show(own: OwnYearReview): void {
    this.own.set(own);
    const again = own.externalPending && this.tries++ < POLL_TRIES;
    this.polling.set(again);
    if (again) this.timer = setTimeout(() => this.request.run(this.service.own(own.review.year), { next: o => this.show(o), error: () => this.polling.set(false) }), POLL_MS);
  }

  /** Gespeicherter Stand: eine noch offene Nachfrage kennt ihn nicht. Gehört er zu einem anderen Jahr, bleibt die Ansicht. */
  private accept(saved: OwnYearReview): void {
    if (saved.review.year !== this.year()) return;
    this.stop();
    this.show(saved);
  }

  private stop(): void {
    clearTimeout(this.timer);
    this.request.cancel();
  }

  openYear(year: number): void { void this.router.navigate(['/year-review', year]); }

  names(sources: readonly RatingSource[]): string {
    return sources.map(s => ({ fide: 'FIDE', chesscom: 'chess.com', lichess: 'Lichess' })[s]).join(', ');
  }

  edit(own: OwnYearReview): void {
    this.dialog.open<YearReviewOwnDialogComponent, OwnYearReview, OwnYearReview>(YearReviewOwnDialogComponent, {
      data: own, width: '640px', maxWidth: '94vw', autoFocus: 'dialog',
    }).afterClosed().subscribe(saved => { if (saved) this.accept(saved); });
  }

  link(own: OwnYearReview): string { return `${publicOrigin()}/year/${own.shareToken}`; }

  copy(own: OwnYearReview): void {
    const url = this.link(own);
    void copyText(url).then(ok => ok ? this.snack.copy(this.translate.instant('yearReview.link.copied')) : this.snack.warn(url, { duration: 0 }));
  }

  toggleLink(e: MatSlideToggleChange, own: OwnYearReview): void {
    if (e.checked) {
      this.setLink(true, own, e);
      return;
    }
    this.confirm.ask('yearReview.link.offConfirm', undefined, { confirm: this.translate.instant('yearReview.link.off') })
      .subscribe(ok => { if (ok) this.setLink(false, own, e); else e.source.checked = true; });
  }

  private setLink(enabled: boolean, own: OwnYearReview, e: MatSlideToggleChange): void {
    this.busy.set(true);
    this.service.share(own.review.year, enabled).subscribe({
      next: r => {
        this.busy.set(false);
        const shown = this.own();
        this.accept({ ...(shown?.review.year === own.review.year ? shown : own), shareToken: r.token });
      },
      error: () => { e.source.checked = !enabled; this.saveFailed(); },
    });
  }

  toggleName(e: MatSlideToggleChange, own: OwnYearReview): void {
    this.busy.set(true);
    this.service.saveSettings(own.review.year, { ...own.settings, hideOpponent: !e.checked }).subscribe({
      next: saved => { this.busy.set(false); this.accept(saved); },
      error: () => { e.source.checked = !e.checked; this.saveFailed(); },
    });
  }

  private saveFailed(): void {
    this.busy.set(false);
    this.snack.warn(this.translate.instant('yearReview.own.saveFailed'));
  }
}

function timeZone(): string | null {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}
