import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { Observable, map } from 'rxjs';
import type { MergedTreeRepertoire } from '../../../core/repertoire.service';

/** Ergebnis: die Id des Repertoires, mit dem es losgeht, `null` nach Abbrechen. */
export function openTrainLinesDialog(dialog: MatDialog, repertoires: readonly MergedTreeRepertoire[]): Observable<number | null> {
  return dialog.open<TrainLinesDialogComponent, readonly MergedTreeRepertoire[], unknown>(TrainLinesDialogComponent, {
    data: repertoires, width: '560px', maxWidth: '94vw', autoFocus: 'dialog',
  }).afterClosed().pipe(map(result => (typeof result === 'number' ? result : null)));
}

/** „Linien wiederholen“ bei mehreren Repertoires: mit welchem anfangen? Die übrigen folgen im Trainer. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-train-lines-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'repertoire.mergedTree.repeatChoose' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      @for (r of repertoires; track r.id) {
        <button mat-stroked-button type="button" class="rep" [mat-dialog-close]="r.id">
          <span class="name">{{ r.name }}</span>
          <span class="count">{{ (r.mainlineCount === 1 ? 'repertoire.mergedTree.repeatCountOne' : 'repertoire.mergedTree.repeatCount')
            | translate: { count: r.mainlineCount } }}</span>
        </button>
      }
      <p class="hint">{{ 'repertoire.mergedTree.repeatHint' | translate }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .rep { display: flex; width: 100%; height: auto; min-height: 44px; padding-block: 6px; margin-bottom: 8px; }
    .rep ::ng-deep .mdc-button__label { display: flex; flex: 1; align-items: center; justify-content: space-between; gap: 12px; }
    .name { min-width: 0; overflow-wrap: anywhere; text-align: start; }
    .count { flex: none; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .hint { margin: 0; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class TrainLinesDialogComponent {
  readonly repertoires = inject<readonly MergedTreeRepertoire[]>(MAT_DIALOG_DATA);
}
