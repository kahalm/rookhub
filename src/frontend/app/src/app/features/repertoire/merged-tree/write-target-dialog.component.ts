import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { EMPTY, Observable, filter, map, switchMap } from 'rxjs';
import type { Repertoire } from '../../../core/models';
import type { MergedTreeRepertoire, RepertoireService } from '../../../core/repertoire.service';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { CreateRepertoireDialogComponent } from '../create-repertoire-dialog.component';
import { addWriteColor, removeWriteColor, writesColor } from './merged-tree.util';

export interface WriteTargetRef { id: number; name: string; }

export interface WriteTargetDialogData {
  candidates: readonly WriteTargetRef[];
  /** Jetziges Ziel der Farbe. */
  current: number | null;
}

/** Id eines Kandidaten, „neu anlegen“, „nicht mehr schreiben“; `null` = abgebrochen. */
export type WriteTargetChoice = number | 'new' | 'none' | null;

export function openWriteTargetDialog(dialog: MatDialog, data: WriteTargetDialogData): Observable<WriteTargetChoice> {
  return dialog.open<WriteTargetDialogComponent, WriteTargetDialogData, unknown>(WriteTargetDialogComponent, {
    data, width: '560px', maxWidth: '94vw', autoFocus: 'dialog',
  }).afterClosed().pipe(map(r => (typeof r === 'number' || r === 'new' || r === 'none' ? r : null)));
}

/**
 * Schreibziel einer Farbe wählen und beim Server setzen. Liefert das neue Ziel, `null` nach „nicht mehr schreiben“, und nichts,
 * wenn sich nichts geändert hat. `stillThere`: ist die Seite noch offen? Sonst geht kein Fenster mehr auf. Geteilte, Vorbereitungen und ganz gesperrte Repertoires stehen nicht zur Wahl.
 */
export function chooseWriteTarget(
  api: RepertoireService, dialog: MatDialog, repertoires: readonly MergedTreeRepertoire[], color: TrainColor,
  stillThere: () => boolean,
): Observable<WriteTargetRef | null> {
  const current = repertoires.find(r => !r.shared && writesColor(r.writeTarget, color));
  const use = (target: WriteTargetRef, before: MergedTreeRepertoire['writeTarget']) =>
    api.setWriteTarget(target.id, addWriteColor(before, color)).pipe(map(() => target));
  return api.list().pipe(
    filter(stillThere),
    switchMap(list => {
      // Die Sperre nennt nur die Repertoire-Übersicht, nicht der Baum.
      // Auf die andere Farbe festgelegte ebenso.
      const locked = new Set(list.filter(r => (r.ownEditsLocked && !r.ownLinesAllowed) || (r.color && r.color !== color)).map(r => r.id));
      const candidates = repertoires.filter(r => !r.shared && !r.prep && !locked.has(r.id)).map(r => ({ id: r.id, name: r.name }));
      return openWriteTargetDialog(dialog, { candidates, current: current?.id ?? null });
    }),
    switchMap(choice => {
      if (choice === null) return EMPTY;
      if (choice === 'none') {
        return current ? api.setWriteTarget(current.id, removeWriteColor(current.writeTarget, color)).pipe(map(() => null)) : EMPTY;
      }
      if (choice === 'new') {
        const ref = dialog.open(CreateRepertoireDialogComponent, { width: '400px', maxWidth: '95vw' });
        ref.componentInstance?.onlyColor.set(color);   // `?.`: Test-Doubles
        return ref.afterClosed().pipe(
          filter(Boolean),
          switchMap(dto => api.create(dto) as Observable<Repertoire>),
          switchMap(created => use({ id: created.id, name: created.name }, 'none')),
        );
      }
      const chosen = repertoires.find(r => r.id === choice);
      return chosen && chosen.id !== current?.id ? use({ id: chosen.id, name: chosen.name }, chosen.writeTarget) : EMPTY;
    }),
  );
}

/** „Schreiben in“: in welches Repertoire neue Züge dieser Farbe gehen. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-write-target-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'repertoire.mergedTree.writeTitle' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      @for (r of data.candidates; track r.id) {
        <button mat-stroked-button type="button" class="rep" [attr.aria-pressed]="r.id === data.current" [mat-dialog-close]="r.id">
          <span class="name">{{ r.name }}</span>
          @if (r.id === data.current) { <mat-icon>check</mat-icon> }
        </button>
      } @empty {
        <p>{{ 'repertoire.mergedTree.writeEmpty' | translate }}</p>
      }
      <p class="hint">{{ 'repertoire.mergedTree.writeHint' | translate }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button type="button" class="new" mat-dialog-close="new">
        <mat-icon>add</mat-icon>{{ 'repertoire.mergedTree.writeNew' | translate }}
      </button>
      @if (data.current !== null) {
        <button mat-button type="button" class="stop" mat-dialog-close="none">{{ 'repertoire.mergedTree.writeStop' | translate }}</button>
      }
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .rep { display: flex; width: 100%; height: auto; min-height: 44px; padding-block: 6px; margin-bottom: 8px; }
    .rep ::ng-deep .mdc-button__label { display: flex; flex: 1; align-items: center; justify-content: space-between; gap: 12px; }
    .name { min-width: 0; overflow-wrap: anywhere; text-align: start; }
    .hint { margin: 0; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class WriteTargetDialogComponent {
  readonly data = inject<WriteTargetDialogData>(MAT_DIALOG_DATA);
}
