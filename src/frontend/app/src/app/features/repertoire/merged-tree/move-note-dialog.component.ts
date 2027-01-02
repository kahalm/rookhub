import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { Observable, map } from 'rxjs';
import type { MoveNote } from '../../../core/repertoire.service';
import { SanPipe } from '../../../shared/chess/san.pipe';

/** Zeichen und der Schlüssel ihres Namens (`repertoire.mergedTree.note.names.…`). */
const SIGNS = [['!!', 'brilliant'], ['!', 'good'], ['!?', 'interesting'], ['?!', 'dubious'], ['?', 'mistake'], ['??', 'blunder']] as const;
const EVALUATIONS = [['+−', 'whiteWins'], ['±', 'whiteBetter'], ['⩲', 'whiteSlightly'], ['=', 'equal'], ['∞', 'unclear'],
  ['⩱', 'blackSlightly'], ['∓', 'blackBetter'], ['−+', 'blackWins']] as const;
/** Wie `OwnLineNotes.MaxCommentLength` am Server. */
export const NOTE_COMMENT_MAX = 2000;

export interface MoveNoteDialogData { san: string; note: MoveNote; }

/** Die neue Notiz oder `null` = abgebrochen. */
export function openMoveNoteDialog(dialog: MatDialog, data: MoveNoteDialogData): Observable<MoveNote | null> {
  return dialog.open<MoveNoteDialogComponent, MoveNoteDialogData, MoveNote>(MoveNoteDialogComponent, {
    // Mit Maus und Tastatur (Taste „n“) gleich schreiben; am Finger nicht, die Bildschirmtastatur verdeckte die Zeichen.
    data, width: '440px', maxWidth: '94vw', autoFocus: matchMedia('(pointer: coarse)').matches ? 'dialog' : 'textarea',
  }).afterClosed().pipe(map(r => r || null));
}

/** Zugzeichen, Bewertung und Kommentar an einem eigenen Zug; ein zweiter Tipp nimmt ein Zeichen zurück. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-move-note-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatTooltipModule, TranslatePipe, SanPipe],
  template: `
    <h2 mat-dialog-title>{{ 'repertoire.mergedTree.note.title' | translate: { san: (data.san | san) } }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      <div class="symbols signs" role="group" [attr.aria-label]="'repertoire.mergedTree.note.sign' | translate">
        @for (s of signs; track s[0]) {
          @let name = 'repertoire.mergedTree.note.names.' + s[1] | translate;
          <button mat-stroked-button type="button" [attr.aria-pressed]="sign() === s[0]" [attr.aria-label]="name" [matTooltip]="name"
                  (click)="sign.set(sign() === s[0] ? null : s[0])">{{ s[0] }}</button>
        }
      </div>
      <div class="symbols evaluations" role="group" [attr.aria-label]="'repertoire.mergedTree.evaluation' | translate">
        @for (e of evaluations; track e[0]) {
          @let name = 'repertoire.mergedTree.note.names.' + e[1] | translate;
          <button mat-stroked-button type="button" [attr.aria-pressed]="evaluation() === e[0]" [attr.aria-label]="name" [matTooltip]="name"
                  (click)="evaluation.set(evaluation() === e[0] ? null : e[0])">{{ e[0] }}</button>
        }
      </div>
      <mat-form-field appearance="outline" class="comment" subscriptSizing="dynamic">
        <mat-label>{{ 'repertoire.mergedTree.note.comment' | translate }}</mat-label>
        <textarea matInput rows="3" [attr.maxlength]="max" [value]="comment()" (input)="comment.set($any($event.target).value)"></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" type="button" class="done" (click)="done()">{{ 'repertoire.mergedTree.note.done' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .symbols { display: grid; gap: 8px; margin-bottom: 12px; }
    .signs { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    .evaluations { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    @media (max-width: 379.98px) { .signs { grid-template-columns: repeat(3, minmax(0, 1fr)); } }   /* sonst unter 44 px breit */
    .symbols button { min-width: 0; min-height: 44px; padding: 0; font-size: 1.1rem; font-weight: 600;
      font-family: Roboto, 'RookHub Symbols', sans-serif; }
    .symbols [aria-pressed='true'] { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .comment { width: 100%; margin-top: 4px; }
  `],
})
export class MoveNoteDialogComponent {
  readonly data = inject<MoveNoteDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<MoveNoteDialogComponent, MoveNote>>(MatDialogRef);
  readonly signs = SIGNS;
  readonly evaluations = EVALUATIONS;
  readonly max = NOTE_COMMENT_MAX;
  readonly sign = signal(this.data.note.sign ?? null);
  readonly evaluation = signal(this.data.note.evaluation ?? null);
  readonly comment = signal(this.data.note.comment ?? '');

  done(): void {
    this.ref.close({ sign: this.sign(), evaluation: this.evaluation(), comment: this.comment().trim() || null });
  }
}
