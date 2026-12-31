import { Component, ElementRef, Inject, OnInit, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { CourseService, CourseListItem, CourseChapter } from '../courses/course.service';
import { WeeklyService, weeklyScheduledAtUtc } from './weekly.service';
import { WeeklyScheduleFieldsComponent } from './weekly-schedule-fields.component';
import { SnackbarService } from '../../core/snackbar.service';
import { apiErrorText } from '../../core/api-error';

/** Prefill für den Dialog: vorgeschlagener Termin (wie beim PGN-Upload). */
export interface WeeklyFromChapterDialogData {
  date: string;   // YYYY-MM-DD
  time: string;   // HH:mm
  /** Vorbelegtes Buch + Kapitel (Solver-Index) — aus dem ⋮-Menü eines Kapitels auf der Kursseite. */
  bookId?: number;
  chapterIndex?: number;
}

/**
 * Admin-Dialog „Wochenpost aus Buch-Kapitel": Buch wählen → dessen Kapitel laden → ein Kapitel wählen,
 * Termin/Titel/Beschreibung setzen, anlegen. Der Wochenpost spiegelt dann live die Puzzles dieses Kapitels.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-weekly-from-chapter-dialog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatFormFieldModule, MatSelectModule,
    MatInputModule, MatButtonModule, MatIconModule, TranslatePipe, WeeklyScheduleFieldsComponent,
  ],
  template: `
    <h2 mat-dialog-title>{{ 'weekly.fromChapter.title' | translate }}</h2>
    <mat-dialog-content>
      <div class="fc-form">
        <mat-form-field appearance="outline">
          <mat-label>{{ 'weekly.fromChapter.book' | translate }}</mat-label>
          <mat-select required [(ngModel)]="bookId" (selectionChange)="onBookChange()" [disabled]="loadingBooks"
                      (openedChange)="onBookPanelToggle($event)">
            <div class="fc-search" (click)="$event.stopPropagation()">
              <mat-icon>search</mat-icon>
              <input #bookSearch matInput [(ngModel)]="bookFilter" [ngModelOptions]="{ standalone: true }"
                     [placeholder]="'weekly.fromChapter.searchBook' | translate"
                     (keydown)="$event.stopPropagation()" (click)="$event.stopPropagation()">
            </div>
            @for (b of filteredBooks; track b.bookId) {
              <mat-option [value]="b.bookId">{{ b.displayName }} ({{ b.puzzleCount }})</mat-option>
            }
            @if (filteredBooks.length === 0) {
              <div class="fc-nomatch">{{ 'weekly.fromChapter.noMatch' | translate }}</div>
            }
          </mat-select>
          @if (loadingBooks) { <mat-hint>{{ 'common.loading' | translate }}</mat-hint> }
        </mat-form-field>

        <mat-form-field appearance="outline">
          <mat-label>{{ 'weekly.fromChapter.chapter' | translate }}</mat-label>
          <mat-select required [(ngModel)]="chapterIndex" [disabled]="!bookId || loadingChapters"
                      (openedChange)="onChapterPanelToggle($event)">
            @if (chapters.length > 6) {
              <div class="fc-search" (click)="$event.stopPropagation()">
                <mat-icon>search</mat-icon>
                <input #chapterSearch matInput [(ngModel)]="chapterFilter" [ngModelOptions]="{ standalone: true }"
                       [placeholder]="'weekly.fromChapter.searchChapter' | translate"
                       (keydown)="$event.stopPropagation()" (click)="$event.stopPropagation()">
              </div>
            }
            @for (c of filteredChapters; track c.index) {
              <mat-option [value]="c.index">{{ c.name || ('weekly.fromChapter.noChapter' | translate) }} ({{ c.puzzleCount }})</mat-option>
            }
            @if (chapters.length > 0 && filteredChapters.length === 0) {
              <div class="fc-nomatch">{{ 'weekly.fromChapter.noMatch' | translate }}</div>
            }
          </mat-select>
          @if (loadingChapters) { <mat-hint>{{ 'common.loading' | translate }}</mat-hint> }
          @else if (bookId && chapters.length === 0) { <mat-hint>{{ 'weekly.fromChapter.noChapters' | translate }}</mat-hint> }
          <!-- d9-rk-weekly-dialog-hinweis-abstand: kein „Erst ein Buch wählen.“ mehr am Kapitelfeld — den Grund nennt die
               Knopfleiste (.why, DESIGN 2 Nr. 8: ein Hinweis je Grund); am Feld wirkte er wie ein Hinweis zum Datum. -->
        </mat-form-field>

        <div class="fc-row">
          <app-weekly-schedule-fields [(date)]="date" [(time)]="time" />
        </div>

        <mat-form-field appearance="outline">
          <!-- UI-Sweep 2026-11-10 (d10-rk-wochenpost-optional-im-label): „Optional“ als Hinweis unter dem Feld, nicht im Label -->
          <mat-label>{{ 'weekly.fields.title' | translate }}</mat-label>
          <input matInput [(ngModel)]="title" [placeholder]="'weekly.fromChapter.titlePlaceholder' | translate">
          <mat-hint>{{ 'common.optional' | translate }}</mat-hint>
        </mat-form-field>

        <mat-form-field appearance="outline">
          <!-- UI-Sweep 2026-11-10 (d10-rk-wochenpost-optional-im-label): „Optional“ als Hinweis unter dem Feld, nicht im Label -->
          <mat-label>{{ 'weekly.fields.description' | translate }}</mat-label>
          <input matInput [(ngModel)]="description" maxlength="500"
                 [placeholder]="'weekly.upload.descriptionPlaceholder' | translate">
          <mat-hint>{{ 'common.optional' | translate }}</mat-hint>
        </mat-form-field>
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <!-- d7-rk-gesperrter-knopf-ohne-grund: gesperrtes „Anlegen“ sagt, was fehlt (DESIGN 5.4). -->
      @if (blockReason && !saving) { <span class="why" role="status">{{ blockReason | translate }}</span> }
      <button mat-button (click)="ref.close()">{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary"
              [disabled]="!canCreate() || saving" (click)="create()">
        <mat-icon>add</mat-icon> {{ 'weekly.fromChapter.create' | translate }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    .fc-form { display: flex; flex-direction: column; gap: 8px; min-width: 340px; }
    .fc-row { display: flex; gap: 12px; }
    .fc-search {
      display: flex; align-items: center; gap: 6px;
      padding: 4px 12px 6px; position: sticky; top: 0; z-index: 1;
      background: var(--mat-select-panel-background-color, #fff);
      border-bottom: 1px solid rgba(0,0,0,.12);
    }
    .fc-search mat-icon { font-size: 18px; width: 18px; height: 18px; opacity: .6; }
    .fc-search input { flex: 1; border: none; outline: none; background: transparent;
      font: inherit; color: inherit; padding: 4px 0; }
    .fc-nomatch { padding: 10px 16px; opacity: .6; font-size: .9rem; }
    /* Knopfleiste mit Grund (.why): global in styles.scss (DESIGN 5.6, d8-rk-dialog-aktionen-umbruch). */
    @media (max-width: 480px) { .fc-form { min-width: 0; } }
  `],
})
export class WeeklyFromChapterDialogComponent implements OnInit {
  @ViewChild('bookSearch') bookSearch?: ElementRef<HTMLInputElement>;
  @ViewChild('chapterSearch') chapterSearch?: ElementRef<HTMLInputElement>;
  books: CourseListItem[] = [];
  chapters: CourseChapter[] = [];
  bookId: number | null = null;
  chapterIndex: number | null = null;
  bookFilter = '';
  chapterFilter = '';
  date = '';
  time = '19:00';
  title = '';
  description = '';
  loadingBooks = false;
  loadingChapters = false;
  saving = false;

  constructor(
    public ref: MatDialogRef<WeeklyFromChapterDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: WeeklyFromChapterDialogData,
    private courses: CourseService,
    private weekly: WeeklyService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
  ) {
    this.date = data?.date ?? '';
    this.time = data?.time ?? '19:00';
  }

  ngOnInit(): void {
    this.loadingBooks = true;
    this.courses.getCourses().subscribe({
      next: list => {
        this.books = list; this.loadingBooks = false;
        if (this.data?.bookId != null && list.some(b => b.bookId === this.data.bookId)) {
          this.bookId = this.data.bookId;
          this.onBookChange(this.data.chapterIndex ?? null);
        }
      },
      error: () => { this.loadingBooks = false; this.snackbar.info(this.translate.instant('weekly.fromChapter.loadBooksFailed'), { action: 'common.ok', duration: 3000 }); },
    });
  }

  get filteredBooks(): CourseListItem[] {
    const q = this.bookFilter.trim().toLowerCase();
    if (!q) return this.books;
    return this.books.filter(b => b.displayName.toLowerCase().includes(q));
  }

  get filteredChapters(): CourseChapter[] {
    const q = this.chapterFilter.trim().toLowerCase();
    if (!q) return this.chapters;
    return this.chapters.filter(c => (c.name ?? '').toLowerCase().includes(q));
  }

  /** Beim Öffnen der Buch-Auswahl: Filter zurücksetzen + Suchfeld fokussieren. */
  onBookPanelToggle(opened: boolean): void {
    if (!opened) { this.bookFilter = ''; return; }
    setTimeout(() => this.bookSearch?.nativeElement.focus(), 0);
  }

  onChapterPanelToggle(opened: boolean): void {
    if (!opened) { this.chapterFilter = ''; return; }
    setTimeout(() => this.chapterSearch?.nativeElement.focus(), 0);
  }

  /** @param preselect Kapitel, das nach dem Laden gewählt wird (Vorbelegung), sonst keins. */
  onBookChange(preselect: number | null = null): void {
    this.chapterIndex = null;
    this.chapters = [];
    this.chapterFilter = '';
    if (!this.bookId) return;
    this.loadingChapters = true;
    this.courses.getChapters(this.bookId).subscribe({
      next: ch => {
        this.chapters = ch; this.loadingChapters = false;
        if (preselect != null && ch.some(c => c.index === preselect)) this.chapterIndex = preselect;
      },
      error: () => { this.loadingChapters = false; this.snackbar.info(this.translate.instant('weekly.fromChapter.loadChaptersFailed'), { action: 'common.ok', duration: 3000 }); },
    });
  }

  /** Warum „Anlegen“ gesperrt ist (i18n-Schlüssel) — null, wenn alles gewählt ist. */
  get blockReason(): string | null {
    if (this.bookId == null) return 'weekly.fromChapter.needBook';
    if (this.chapterIndex == null) return 'weekly.fromChapter.needChapter';
    if (!this.date || !this.time) return 'weekly.fromChapter.needSchedule';
    return null;
  }

  canCreate(): boolean {
    return this.bookId != null && this.chapterIndex != null && !!this.date && !!this.time;
  }

  create(): void {
    if (!this.canCreate()) return;
    this.saving = true;
    const scheduledAt = weeklyScheduledAtUtc(this.date, this.time);
    this.weekly.createFromChapter(this.bookId!, this.chapterIndex!, scheduledAt, this.title.trim() || undefined, this.description.trim() || undefined)
      .subscribe({
        next: post => { this.saving = false; this.ref.close(post); },
        error: err => {
          this.saving = false;
          this.snackbar.info(apiErrorText(err, this.translate, 'weekly.fromChapter.createFailed'), { action: 'common.ok', duration: 4000 });
        },
      });
  }
}
