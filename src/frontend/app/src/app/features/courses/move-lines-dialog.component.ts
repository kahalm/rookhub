import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { ChapterFieldComponent } from './line-editor/chapter-field.component';

export interface MoveLinesDialogData { count: number; chapters: string[] }
export interface MoveLinesDialogResult { chapter: string | null }

/** Zielkapitel für die angekreuzten Linien. `chapter: null` = „ohne Kapitel“; Abbrechen schließt ohne Ergebnis. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-move-lines-dialog',
  imports: [MatDialogModule, MatButtonModule, TranslatePipe, ChapterFieldComponent],
  template: `
    <h2 mat-dialog-title>{{ (data.count === 1 ? 'courses.move.titleOne' : 'courses.move.title') | translate: { count: data.count } }}</h2>
    <mat-dialog-content><app-chapter-field class="field" [chapters]="data.chapters" [(value)]="chapter" /></mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" class="go" [mat-dialog-close]="{ chapter: chapter().trim() || null }">{{ 'courses.move.button' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: ['.field { padding-top: 8px; }'],
})
export class MoveLinesDialogComponent {
  readonly data = inject<MoveLinesDialogData>(MAT_DIALOG_DATA);
  readonly chapter = signal('');
}
