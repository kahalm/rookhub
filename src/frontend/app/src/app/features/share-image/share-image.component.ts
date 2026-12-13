import { ChangeDetectionStrategy, Component, DestroyRef, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import { forkJoin, of } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { MenuService } from '../../core/menu.service';
import { BoardPhotoService } from '../analysis/board-photo/board-photo.service';
import { MAX_PAGES } from '../games/scoresheet-upload.component';
import { ScoresheetService } from '../games/scoresheet.service';

/**
 * „Was soll mit dem Bild geschehen?“ (1.153.0): Ziel nach „Teilen → RookHub“ (`POST /api/scoresheets/share` leitet mit
 * `?share=<schlüssel>` bzw. `?shareError=<grund>` hierher). Zeigt das geteilte Bild und die zwei Wege: Stellung analysieren
 * (Analysebrett, „Stellung aus Bild“) oder Partieformular einlesen. Die Seite räumt die Ablage NICHT — das tut erst, wer die
 * Bilder übernommen hat; Neuladen und Zurück gehen also, solange die 15 Minuten reichen.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-share-image',
  standalone: true,
  imports: [MatButtonModule, MatCardModule, MatIconModule, MatProgressSpinnerModule, TranslatePipe],
  template: `
    <div class="share-page">
      <h1>{{ 'shareImage.title' | translate }}</h1>
      @if (problem(); as p) {
        <mat-card class="notice" role="alert"><mat-icon>error_outline</mat-icon>
          <p>{{ p.key | translate: { reason: (p.reason ? ('scoresheet.error.' + p.reason | translate) : '') } }}</p></mat-card>
      } @else if (images().length) {
        @if (images().length > 1) { <p class="hint">{{ 'shareImage.pickOne' | translate }}</p> }
        <div class="images" [class.multi]="images().length > 1">
          @for (url of images(); track url; let i = $index) {
            @if (images().length > 1) {
              <button type="button" class="pick" [class.on]="selected() === i" [attr.aria-pressed]="selected() === i" (click)="selected.set(i)">
                <img [src]="url" [alt]="'shareImage.imageAlt' | translate: { n: i + 1 }" />
                <span><mat-icon>{{ selected() === i ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon> {{ 'shareImage.imageAlt' | translate: { n: i + 1 } }}</span>
              </button>
            } @else { <img [src]="url" [alt]="'shareImage.imageAlt' | translate: { n: 1 }" /> }
          }
        </div>
        <div class="ways">
          <mat-card class="way">
            <h2>{{ 'shareImage.analyse' | translate }}</h2>
            <p class="hint">{{ 'shareImage.analyseHint' | translate }}</p>
            <button mat-flat-button color="primary" type="button" class="go-analyse" [disabled]="analysisBlocked() !== null" (click)="analyse()">
              <mat-icon>grid_view</mat-icon> {{ 'shareImage.analyse' | translate }}</button>
            @if (analysisBlocked(); as b) { <p class="why">{{ 'analysis.boardPhoto.error.' + b | translate: { limit: dailyLimit() } }}</p> }
          </mat-card>
          @if (scoresheetAllowed()) {
            <mat-card class="way">
              <h2>{{ 'scoresheet.title' | translate }}</h2>
              <p class="hint">{{ 'shareImage.sheetHint' | translate }}</p>
              <button mat-flat-button color="primary" type="button" class="go-sheet" (click)="readSheet()">
                <mat-icon>document_scanner</mat-icon> {{ 'scoresheet.title' | translate }}</button>
            </mat-card>
          }
        </div>
        <p class="hint">{{ 'shareImage.privacy' | translate }}</p>
      } @else {
        <div class="center"><mat-spinner diameter="36" /></div>
      }
    </div>
  `,
  styles: [`
    .share-page { max-width: 760px; margin: 0 auto; padding: 16px; }
    h1 { margin: 0 0 12px; text-wrap: balance; }
    h2 { margin: 0; font-size: 1.1rem; }
    .hint { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: .9rem; margin: 4px 0 12px; }
    .notice { display: flex; flex-direction: row; align-items: center; gap: 12px; padding: 16px; }
    .notice p { margin: 0; }
    .center { display: flex; justify-content: center; padding: 48px; }
    .images { display: flex; justify-content: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
    .images img { display: block; max-width: 100%; max-height: min(42vh, 420px); object-fit: contain; border-radius: 4px; margin-inline: auto; }
    .images.multi img { max-height: 200px; }
    .pick { flex: 1 1 0; min-width: 96px; max-width: 240px; padding: 8px; border-radius: 12px; cursor: pointer; font: inherit; color: inherit;
      background: none; border: 2px solid color-mix(in srgb, currentColor 14%, transparent); }
    .pick.on { border-color: var(--rh-accent); }
    .pick span { display: flex; align-items: center; justify-content: center; gap: 4px; margin-top: 6px; font-size: .9rem; }
    .ways { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; margin-bottom: 12px; }
    .way { padding: 16px; display: flex; flex-direction: column; }
    .way .hint { flex: 1 1 auto; }
    .why { margin: 8px 0 0; font-size: .9rem; color: var(--rh-warn); }
  `],
})
export class ShareImageComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly sheets = inject(ScoresheetService);
  private readonly boardPhoto = inject(BoardPhotoService);
  private readonly menu = inject(MenuService);
  private readonly destroyRef = inject(DestroyRef);

  readonly images = signal<string[]>([]);
  readonly selected = signal(0);
  /** Warum es nicht weitergeht: i18n-Schlüssel, dazu ggf. der Absagegrund des Servers. */
  readonly problem = signal<{ key: string; reason?: string } | null>(null);
  readonly scoresheetAllowed = signal(false);
  readonly dailyLimit = signal(0);
  private readonly blocked = signal<string | null>(null);
  private readonly analysisAllowed = signal(true);
  readonly analysisBlocked = computed(() => this.analysisAllowed() ? this.blocked() : 'notAvailable');
  private token = '';

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    this.token = q.get('share') ?? '';
    const failed = q.get('shareError');
    if (failed || !this.token) {
      this.problem.set({ key: 'scoresheet.shareFailed', reason: failed ?? 'noFile' });
      return;
    }
    forkJoin({
      images: this.sheets.sharedInfo(this.token).pipe(switchMap(info =>
        forkJoin(Array.from({ length: Math.min(info.count, MAX_PAGES) }, (_, i) => this.sheets.sharedPhoto(this.token, i))))),
      // Ohne Auskunft nicht sperren: der Dialog selbst sagt es dann.
      status: this.boardPhoto.status().pipe(catchError(() => of(null))),
      sheet: this.menu.check('scoresheet').pipe(catchError(() => of(true))),
      analysis: this.menu.check('analysis').pipe(catchError(() => of(true))),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => {
        this.scoresheetAllowed.set(r.sheet);
        this.analysisAllowed.set(r.analysis);
        this.dailyLimit.set(r.status?.dailyLimit ?? 0);
        this.blocked.set(!r.status ? null : r.status.available ? r.status.blocked : 'notAvailable');
        this.images.set(r.images.map(f => URL.createObjectURL(f)));
      },
      error: (e: unknown) => this.problem.set({
        key: e instanceof HttpErrorResponse && e.status === 404 ? 'scoresheet.shareExpired' : 'scoresheet.shareLoadFailed',
      }),
    });
  }

  ngOnDestroy(): void { this.images().forEach(u => URL.revokeObjectURL(u)); }

  // replaceUrl: „Zurück“ soll nicht auf eine Auswahl führen, deren Bild schon übernommen (und geräumt) ist.
  analyse(): void {
    void this.router.navigate(['/analysis'], { queryParams: { sharePhoto: this.token, i: this.selected() }, replaceUrl: true });
  }
  readSheet(): void { void this.router.navigate(['/games/scoresheet'], { queryParams: { share: this.token }, replaceUrl: true }); }
}
