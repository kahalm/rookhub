import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { DateAdapter, MAT_DATE_FORMATS } from '@angular/material/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { pctLocale } from '../../shared/format/pct';
import { LOCALE_DATE_FORMATS, LocaleNativeDateAdapter, formatYmd, parseYmd } from '../../shared/date-field/locale-date-adapter';
import { opponentLabel } from './slides/slides';
import { OwnYearReview, YearReviewSettings, YearReviewWinOption } from './year-review.models';
import { YearReviewService } from './year-review.service';

const TITLES = ['GM', 'IM', 'FM', 'CM', 'NM', 'WGM', 'WIM', 'WFM', 'WCM'] as const;

/** Eigene Angaben zum Rückblick: Training außerhalb von RookHub, Chessable-Werte, Partie und Titel des besten Siegs. */
@Component({
  selector: 'app-year-review-own-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, FormsModule, MatButtonModule, MatDatepickerModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatSelectModule, TranslatePipe],
  providers: [
    { provide: DateAdapter, useClass: LocaleNativeDateAdapter },
    { provide: MAT_DATE_FORMATS, useValue: LOCALE_DATE_FORMATS },
  ],
  template: `
    <h2 mat-dialog-title>{{ 'yearReview.own.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      <p class="hint">{{ 'yearReview.own.intro' | translate }}</p>
      <h3>{{ 'yearReview.own.training' | translate }}</h3>
      <div class="fields">
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
          <mat-label>{{ 'yearReview.own.offlineHours' | translate }}</mat-label>
          <input matInput type="number" min="0" max="8784" step="any" inputmode="decimal" name="offline" [ngModel]="offline()" (ngModelChange)="offline.set($event)" />
          <mat-hint>{{ 'yearReview.own.offlineHint' | translate }}</mat-hint>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>{{ 'yearReview.own.chessableHours' | translate }}</mat-label>
          <input matInput type="number" min="0" max="8784" step="any" inputmode="decimal" name="chessable" [ngModel]="chessable()" (ngModelChange)="chessable.set($event)" />
          <mat-hint>{{ 'yearReview.own.replaceHint' | translate }}</mat-hint>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic">
          <mat-label>{{ 'yearReview.own.chessableMoves' | translate }}</mat-label>
          <input matInput type="number" min="0" max="10000000" step="1" inputmode="numeric" name="moves" [ngModel]="moves()" (ngModelChange)="moves.set($event)" />
          <mat-hint>{{ 'yearReview.own.replaceHint' | translate }}</mat-hint>
        </mat-form-field>
      </div>
      <h3>{{ 'yearReview.own.streak' | translate }}</h3>
      <p class="hint">{{ 'yearReview.own.streakHint' | translate }}</p>
      <div class="fields">
        <mat-form-field appearance="outline">
          <mat-label>{{ 'yearReview.own.streakFrom' | translate }}</mat-label>
          <input matInput [matDatepicker]="from" name="from" [min]="min" [max]="max" [ngModel]="streakFrom()" (ngModelChange)="streakFrom.set($event)" />
          <mat-datepicker-toggle matIconSuffix [for]="from" /><mat-datepicker #from [startAt]="min" />
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'yearReview.own.streakTo' | translate }}</mat-label>
          <input matInput [matDatepicker]="to" name="to" [min]="min" [max]="max" [ngModel]="streakTo()" (ngModelChange)="streakTo.set($event)" />
          <mat-datepicker-toggle matIconSuffix [for]="to" /><mat-datepicker #to [startAt]="streakFrom() ?? min" />
        </mat-form-field>
      </div>
      <h3>{{ 'yearReview.slides.glance.bestWin' | translate }}</h3>
      @if (wins(); as list) {
        @if (list.length) {
          <div class="fields">
            <mat-form-field appearance="outline" class="wide">
              <mat-label>{{ 'yearReview.own.game' | translate }}</mat-label>
              <mat-select name="game" canSelectNullableOptions [value]="game()" (valueChange)="pick($event)" #gameSelect>
                <mat-select-trigger><span class="chosen">{{ gameSelect.triggerValue }}</span></mat-select-trigger>
                <mat-option [value]="null">{{ 'yearReview.own.gameAuto' | translate }}</mat-option>
                @for (w of list; track w.id) {
                  <mat-option [value]="w.id">{{ label(w) }}@if (w.opponentRating) { ({{ w.opponentRating }})}@if (w.date) {, {{ w.date | date: 'mediumDate' : undefined : locale }}}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>{{ 'yearReview.own.opponentTitle' | translate }}</mat-label>
              <mat-select name="title" canSelectNullableOptions [value]="title()" (valueChange)="title.set($event)">
                <mat-option [value]="null">{{ 'yearReview.own.titleAuto' | translate }}</mat-option>
                @for (t of titles; track t) { <mat-option [value]="t">{{ t }}</mat-option> }
              </mat-select>
            </mat-form-field>
          </div>
        } @else {
          <p class="hint">{{ 'yearReview.own.noWins' | translate }}</p>
        }
      }
      @if (problem(); as key) { <p class="error" role="alert">{{ key | translate }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close [disabled]="busy()">{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button type="button" class="save" (click)="save()" [disabled]="busy()">{{ 'common.save' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    h3 { margin: 20px 0 8px; font-size: 1rem; font-weight: 600; }
    .hint { margin: 0 0 12px; color: var(--mat-sys-on-surface-variant); }
    .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); gap: 12px 16px; }
    /* Hinweise unter den Feldern dürfen mehrzeilig sein: subscriptSizing=dynamic, sonst liegen sie auf dem nächsten Feld. */
    .wide { grid-column: 1 / -1; }
    /* Gewählte Partie: langer Gegnername bricht um, statt mit „…“ zu enden. */
    .chosen { display: block; white-space: normal; overflow-wrap: anywhere; }
    .error { color: var(--rh-danger, var(--mat-sys-error)); margin: 12px 0 0; }
  `],
})
export class YearReviewOwnDialogComponent {
  readonly data = inject<OwnYearReview>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<YearReviewOwnDialogComponent, OwnYearReview>>(MatDialogRef);
  private readonly service = inject(YearReviewService);
  readonly locale = pctLocale(inject(TranslateService).currentLang());

  readonly titles = TITLES;
  readonly label = opponentLabel;
  private readonly year = this.data.review.year;
  readonly min = new Date(this.year, 0, 1);
  readonly max = parseYmd(this.data.review.through);
  private readonly s = this.data.settings;
  readonly offline = signal(toHours(this.s.extraOfflineMinutes));
  readonly chessable = signal(toHours(this.s.chessableMinutes));
  readonly moves = signal<number | null>(this.s.chessableMoves);
  readonly streakFrom = signal<Date | null>(parseYmd(this.s.chessableStreakFrom));
  readonly streakTo = signal<Date | null>(parseYmd(this.s.chessableStreakTo));
  readonly game = signal<number | null>(this.s.bestWinGameId);
  readonly title = signal<string | null>(this.s.bestWinTitle);
  readonly wins = signal<YearReviewWinOption[] | null>(null);
  readonly busy = signal(false);
  private readonly saveFailed = signal(false);
  private readonly tried = signal(false);
  readonly problem = computed(() => this.tried() && this.invalid() ? this.invalid() : this.saveFailed() ? 'yearReview.own.saveFailed' : null);

  constructor() {
    this.service.wins(this.year).subscribe({ next: w => this.wins.set(w), error: () => this.wins.set([]) });
  }

  /** Andere Partie: ein von Hand gesetzter Titel gehörte zum vorigen Gegner. */
  pick(id: number | null): void {
    this.game.set(id);
    this.title.set(null);
  }

  private invalid(): string | null {
    const hours = [this.offline(), this.chessable()], moves = this.moves();
    if (hours.some(h => h != null && !(h >= 0 && h <= 8784)) || (moves != null && !(Number.isInteger(moves) && moves >= 0 && moves <= 10_000_000))) return 'yearReview.own.badNumber';
    const from = this.streakFrom(), to = this.streakTo();
    if (!from && !to) return null;
    return from && to && from >= this.min && from <= to && (!this.max || to <= this.max) ? null : 'yearReview.own.badStreak';
  }

  save(): void {
    this.tried.set(true);
    this.saveFailed.set(false);
    if (this.invalid()) return;
    const title = this.title();
    const settings: YearReviewSettings = {
      extraOfflineMinutes: toMinutes(this.offline()), chessableMinutes: toMinutes(this.chessable()), chessableMoves: this.moves(),
      chessableStreakFrom: formatYmd(this.streakFrom()) || null, chessableStreakTo: formatYmd(this.streakTo()) || null,
      // Ein Titel gehört zu einer bestimmten Partie: ohne Auswahl zur automatisch gefundenen (erste der Liste).
      bestWinGameId: this.game() ?? (title ? this.wins()?.[0]?.id ?? null : null), bestWinTitle: title, hideOpponent: this.s.hideOpponent,
    };
    this.busy.set(true);
    this.service.saveSettings(this.year, settings).subscribe({
      next: own => this.ref.close(own),
      error: () => { this.busy.set(false); this.saveFailed.set(true); },
    });
  }
}

const toHours = (minutes: number | null): number | null => minutes == null ? null : Math.round(minutes / 6) / 10;
const toMinutes = (hours: number | null): number | null => hours == null ? null : Math.round(hours * 60);
