import { Component, OnInit, ChangeDetectionStrategy, ChangeDetectorRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { IsoDateFieldComponent } from '../../../shared/date-field/iso-date-field.component';
import { AdminService, DailyPuzzleInfo } from '../../../core/admin.service';
import { bookDisplayName } from '../../puzzles/book-title.util';
import { apiErrorText } from '../../../core/api-error';

/**
 * Admin-Tab „Tagespuzzle": zeigt das Tagespuzzle eines UTC-Datums und erlaubt das Neu-Generieren.
 * Aus <c>AdminComponent</c> ausgegliedert; self-contained (nur AdminService).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-admin-daily-puzzle',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatCardModule, MatButtonModule, MatIconModule,
    MatFormFieldModule, MatInputModule, TranslatePipe, HelpHintComponent, LoadingSpinnerComponent, IsoDateFieldComponent,
  ],
  templateUrl: './admin-daily-puzzle.component.html',
  styleUrl: './admin-daily-puzzle.component.scss',
})
export class AdminDailyPuzzleComponent implements OnInit {
  readonly today = new Date().toISOString().slice(0, 10);
  dailyDate = new Date().toISOString().slice(0, 10);
  dailyPuzzle: DailyPuzzleInfo | null = null;
  /** Buchtitel statt Dateiname (DESIGN 2.7); die LineId steht als Tooltip an der Puzzle-ID. */
  readonly bookName = bookDisplayName;
  dailyLoading = false;
  dailyRegenerating = false;
  /** Admin-Seite OnPush + Angular 22: nach HTTP selbst markieren, sonst bleibt der Ladekreis stehen (UI-Sweep 10.11.2026). */
  private readonly cdr = inject(ChangeDetectorRef);

  constructor(
    private adminService: AdminService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
    private confirm: ConfirmService,
  ) {}

  ngOnInit(): void {
    this.loadDailyPuzzle();
  }

  /** yyyy-MM-dd → yyyyMMdd für die API-Route. */
  private compactDate(d: string): string {
    return (d || '').replace(/-/g, '');
  }

  loadDailyPuzzle(): void {
    const date = this.compactDate(this.dailyDate);
    if (date.length !== 8) return;
    this.dailyLoading = true;
    this.dailyPuzzle = null;
    this.adminService.getDailyPuzzle(date).subscribe({
      next: p => { this.dailyPuzzle = p; this.dailyLoading = false; this.cdr.markForCheck(); },
      error: err => {
        this.dailyLoading = false;
        this.cdr.markForCheck();
        // 404 = noch kein Tagespuzzle für dieses Datum (z. B. leerer Pool) — kein Fehler-Toast nötig.
        if (err.status !== 404) {
          this.snackbar.info(apiErrorText(err, this.translate, 'admin.daily.errors.load'));
        }
      }
    });
  }

  regenerateDailyPuzzle(): void {
    const date = this.compactDate(this.dailyDate);
    if (date.length !== 8) return;
    this.confirm.ask('admin.daily.regenerateConfirm', undefined, { confirm: this.translate.instant('admin.daily.regenerate') }).subscribe(ok => {
      if (!ok) return;

      this.dailyRegenerating = true;
      this.cdr.markForCheck();
      this.adminService.regenerateDailyPuzzle(date).subscribe({
        next: p => {
          this.dailyPuzzle = p;
          this.dailyRegenerating = false;
          this.cdr.markForCheck();
          this.snackbar.info(this.translate.instant('admin.daily.regenerated'));
        },
        error: err => {
          this.dailyRegenerating = false;
          this.cdr.markForCheck();
          this.snackbar.info(apiErrorText(err, this.translate, 'admin.daily.errors.regenerate'));
        }
      });
    });
  }
}
