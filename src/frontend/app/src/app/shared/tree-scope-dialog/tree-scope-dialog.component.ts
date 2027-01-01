import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { map, Observable } from 'rxjs';

/** Wie „Als Baum herunterladen" faltet: alles zu EINEM Baum (`course`) oder je Kapitel einer (`chapter`). */
export type TreeScope = 'course' | 'chapter';

/**
 * Rückfrage vor „Als Baum herunterladen" (1.175.0, Wunsch 20.12.2026): ganzer Kurs / ganzes Repertoire als EIN Zugbaum
 * oder je Kapitel ein eigener Baum (eine Partie je Kapitel). `data.kind` wählt nur die Beschriftung (Kurs/Repertoire).
 * Abbrechen liefert `null` — dann wird nichts geladen.
 */
@Component({
  selector: 'app-tree-scope-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'common.treeScope.title' | translate }}</h2>
    <mat-dialog-content>
      <div class="options">
        <button type="button" class="option" data-testid="tree-scope-course" (click)="pick('course')">
          <mat-icon>account_tree</mat-icon>
          <span class="text"><strong>{{ (data.kind === 'repertoire' ? 'common.treeScope.wholeRepertoire' : 'common.treeScope.wholeCourse') | translate }}</strong>
            <span class="desc">{{ 'common.treeScope.wholeDesc' | translate }}</span></span>
        </button>
        <button type="button" class="option" data-testid="tree-scope-chapter" (click)="pick('chapter')">
          <mat-icon>segment</mat-icon>
          <span class="text"><strong>{{ 'common.treeScope.perChapter' | translate }}</strong>
            <span class="desc">{{ 'common.treeScope.perChapterDesc' | translate }}</span></span>
        </button>
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .options { display: flex; flex-direction: column; gap: 8px; }
    .option { font: inherit; color: inherit; text-align: left; cursor: pointer; display: flex; gap: 12px; align-items: flex-start;
      padding: 12px; border-radius: 12px; background: none;
      border: 1px solid color-mix(in srgb, currentColor 25%, transparent); }
    .option:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .option mat-icon { flex: none; }
    .text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .desc { color: var(--mat-sys-on-surface-variant); font-size: 13px; }
  `],
})
export class TreeScopeDialogComponent {
  readonly data = inject<{ kind: 'course' | 'repertoire' }>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<TreeScopeDialogComponent, TreeScope>>(MatDialogRef);

  pick(scope: TreeScope): void { this.ref.close(scope); }
}

/** Fragt mit dem `MatDialog` des Aufrufers → gewählter Umfang oder `null` (abgebrochen). Bewusst eine Funktion statt
 *  eines Dienstes mit `inject()`: die Aufrufer haben ihren MatDialog schon, und ihre Specs bauen sie mit `new`. */
export function askTreeScope(dialog: MatDialog, kind: 'course' | 'repertoire'): Observable<TreeScope | null> {
  return dialog.open<TreeScopeDialogComponent, { kind: 'course' | 'repertoire' }, TreeScope>(
    TreeScopeDialogComponent, { data: { kind }, width: '560px', maxWidth: '94vw', autoFocus: 'dialog' })
    .afterClosed().pipe(map(r => r === 'course' || r === 'chapter' ? r : null));
}
