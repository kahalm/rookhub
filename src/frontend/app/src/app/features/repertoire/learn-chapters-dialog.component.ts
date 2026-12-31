import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, map } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { LearnChapter, quickstarterChapters, uniqueLines } from './learn-chapters';
import { updateRepertoireOfflineSettings } from './repertoire-offline.util';
import { RepertoireTrainingService } from './repertoire-training.service';

export interface LearnChaptersDialogData {
  repertoireId: number;
  repertoireName?: string | null;
  chapters: LearnChapter[];
  skipped: ReadonlySet<string>;
  colorOf: (line: ParsedGame) => string;
  isOpen: (line: ParsedGame) => boolean;
}

/** Ergebnis: die ausgelassenen Kapitel, `undefined` nach Abbrechen. */
export function openLearnChaptersDialog(dialog: MatDialog, data: LearnChaptersDialogData): Observable<string[] | undefined> {
  return dialog.open<LearnChaptersDialogComponent, LearnChaptersDialogData, unknown>(LearnChaptersDialogComponent, {
    data, width: '520px', maxWidth: '94vw', autoFocus: 'dialog',
  }).afterClosed().pipe(map(result => Array.isArray(result) ? result as string[] : undefined));
}

/** „Kapitel zum Lernen“: welche Kapitel der Trainer beim Lernen bringt, je Nutzer und Repertoire am Server (#88). */
@Component({
  selector: 'app-learn-chapters-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule, MatCheckboxModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'repertoireTrainer.learnChapters.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      @if (data.repertoireName) { <p class="subtitle">{{ data.repertoireName }}</p> }
      <p class="hint">{{ 'repertoireTrainer.learnChapters.hint' | translate }}</p>
      @if (quick.length) {
        <div class="quick">
          <button mat-stroked-button class="only-quick" (click)="only(quick)">{{ 'repertoireTrainer.learnChapters.onlyQuick' | translate }}</button>
          <button mat-stroked-button class="no-quick" (click)="without(quick)">{{ 'repertoireTrainer.learnChapters.withoutQuick' | translate }}</button>
        </div>
      }
      <mat-checkbox class="all" [checked]="!skipped().size" [indeterminate]="!!skipped().size && !none()" (change)="$event.checked ? without([]) : only([])">
        {{ 'repertoireTrainer.learnChapters.all' | translate }}</mat-checkbox>
      <div class="chapters">
        @for (c of data.chapters; track c.key) {
          <mat-checkbox [checked]="!skipped().has(c.key)" (change)="toggle(c.key)">
            <span class="name">{{ c.title || ('repertoire.lines.noChapter' | translate) }}</span>
            <span class="hint">{{ (c.open ? 'repertoireTrainer.learnChapters.open' : 'repertoireTrainer.learnChapters.done') | translate: { n: c.open } }}</span>
          </mat-checkbox>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <span class="sum" aria-live="polite">{{ (none() ? 'repertoireTrainer.learnChapters.none' : 'repertoireTrainer.learnChapters.open') | translate: { n: open() } }}</span>
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" class="save" (click)="save()" [disabled]="saving() || none()">{{ 'common.save' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .subtitle { margin: 0 0 8px; font-size: .9rem; color: var(--mat-sys-on-surface-variant);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    p.hint { margin: 0 0 12px; }
    .hint { color: var(--mat-sys-on-surface-variant); font-size: .85rem; line-height: 1.3; }
    .quick { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
    .chapters { display: flex; flex-direction: column; }
    mat-checkbox { display: block; min-height: 44px; }
    .all { font-weight: 500; }
    .chapters .name { display: block; overflow-wrap: anywhere; }
    .chapters .hint { display: block; }
    .sum { flex: 1; font-size: .9rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class LearnChaptersDialogComponent {
  readonly data = inject<LearnChaptersDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<LearnChaptersDialogComponent, string[]>>(MatDialogRef);
  private readonly training = inject(RepertoireTrainingService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  private readonly keys = this.data.chapters.map(c => c.key);
  readonly quick = quickstarterChapters(this.data.chapters);
  /** Nur Kapitel, die es noch gibt. */
  readonly skipped = signal<ReadonlySet<string>>(new Set(this.keys.filter(k => this.data.skipped.has(k))));
  readonly saving = signal(false);
  readonly none = computed(() => this.skipped().size === this.keys.length);
  /** Offene Linien der Auswahl; eine Linie, die in zwei Kapiteln steht, zählt einmal. */
  readonly open = computed(() => uniqueLines(this.data.chapters.filter(c => !this.skipped().has(c.key)).flatMap(c => c.lines), this.data.colorOf)
    .filter(this.data.isOpen).length);

  only(keys: readonly string[]): void { this.without(this.keys.filter(k => !keys.includes(k))); }
  without(keys: readonly string[]): void { this.skipped.set(new Set(keys)); }

  toggle(key: string): void {
    const next = new Set(this.skipped());
    if (!next.delete(key)) next.add(key);
    this.skipped.set(next);
  }

  save(): void {
    if (this.saving() || this.none()) return;
    const chapters = this.keys.filter(k => this.skipped().has(k));
    this.saving.set(true);
    this.training.setSkippedChapters(this.data.repertoireId, chapters).subscribe({
      next: () => {
        updateRepertoireOfflineSettings(this.data.repertoireId, { skippedChapters: chapters });   // No-op ohne Offline-Kopie
        this.ref.close(chapters);
      },
      error: () => {
        this.saving.set(false);
        this.snackbar.warn(this.translate.instant('repertoireTrainer.learnChapters.saveFailed'));
      },
    });
  }
}
