import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { BoardGameTime, BoardGameTimeService } from './board-game-time.service';

const MAX_MINUTES = 720;

/** Trainingszeit einer Partie am Brett: woher der Wert kommt, warum sie evtl. nicht zählt, und eigene Angabe. */
@Component({
  selector: 'app-board-game-time-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'games.boardTime.title' | translate }}</h2>
    <mat-dialog-content>
      <p class="why">{{ 'games.boardTime.info.' + (data.reason ?? data.origin) | translate }}</p>
      @switch (data.reason) {
        @case ('noDate') { <a mat-stroked-button class="fix" [routerLink]="['/games', data.gameId, 'edit']" mat-dialog-close>{{ 'games.boardTime.addDate' | translate }}</a> }
        @case ('future') { <a mat-stroked-button class="fix" [routerLink]="['/games', data.gameId, 'edit']" mat-dialog-close>{{ 'games.boardTime.addDate' | translate }}</a> }
        @case ('notOwn') { <a mat-stroked-button class="fix" [routerLink]="['/games', data.gameId, 'edit']" mat-dialog-close>{{ 'games.boardTime.setSide' | translate }}</a> }
        @case ('duplicate') { <a mat-stroked-button class="fix" [routerLink]="['/games', data.duplicateOf]" mat-dialog-close>{{ 'games.boardTime.openOther' | translate }}</a> }
      }
      @if (editable) {
        <div class="fields">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'games.boardTime.hours' | translate }}</mat-label>
            <input matInput type="number" inputmode="numeric" min="0" max="12" name="hours" [ngModel]="hours()" (ngModelChange)="hours.set($event)" />
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'games.boardTime.minutes' | translate }}</mat-label>
            <input matInput type="number" inputmode="numeric" min="0" max="59" name="minutes" [ngModel]="minutes()" (ngModelChange)="minutes.set($event)" />
          </mat-form-field>
        </div>
        <div class="more">
          @if (data.origin === 'own') {
            <button mat-button class="auto" [disabled]="saving()" (click)="save(null)">{{ 'games.boardTime.auto' | translate }}</button>
          }
          @if (data.reason !== 'excluded' && data.reason !== 'unproven') {
            <button mat-button class="exclude" [disabled]="saving()" (click)="save(0)">{{ 'games.boardTime.exclude' | translate }}</button>
          }
        </div>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ (editable ? 'common.cancel' : 'common.close') | translate }}</button>
      @if (editable) {
        <button mat-flat-button color="primary" class="save" [disabled]="saving() || total() === null" (click)="save(total())">{{ 'common.save' | translate }}</button>
      }
    </mat-dialog-actions>
  `,
  styles: [`
    .why { margin: 0 0 12px; }
    .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding-top: 6px; }
    .more { display: flex; flex-wrap: wrap; gap: 4px 8px; margin-top: 8px; }
  `],
})
export class BoardGameTimeDialogComponent {
  readonly data = inject<BoardGameTime>(MAT_DIALOG_DATA);
  private ref = inject<MatDialogRef<BoardGameTimeDialogComponent, BoardGameTime>>(MatDialogRef);
  private service = inject(BoardGameTimeService);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);

  /** Ohne Datum, fremd oder doppelt hilft eine eigene Dauer nicht — da führt der Knopf zur Ursache. */
  readonly editable = this.data.reason === null || ['excluded', 'notClassical', 'unproven'].includes(this.data.reason);
  private readonly start = Math.round((this.data.seconds || this.data.autoSeconds) / 60);
  readonly hours = signal<number | null>(Math.floor(this.start / 60));
  readonly minutes = signal<number | null>(this.start % 60);
  readonly saving = signal(false);
  /** Summe in Minuten, `null` = ungültig (0 heißt „nicht mitzählen“ und hat einen eigenen Knopf). */
  readonly total = computed(() => {
    const h = Number(this.hours() ?? 0), m = Number(this.minutes() ?? 0), sum = h * 60 + m;
    return Number.isInteger(h) && Number.isInteger(m) && h >= 0 && m >= 0 && m < 60 && sum > 0 && sum <= MAX_MINUTES ? sum : null;
  });

  save(minutes: number | null): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.service.set(this.data.gameId!, minutes).subscribe({
      next: t => this.ref.close(t),
      error: () => { this.saving.set(false); this.snackbar.warn(this.translate.instant('games.boardTime.saveError')); },
    });
  }
}
