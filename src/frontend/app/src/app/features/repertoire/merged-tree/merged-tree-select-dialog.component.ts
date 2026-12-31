import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { Observable, map } from 'rxjs';
import type { MergedTreeRepertoire } from '../../../core/repertoire.service';

export interface MergedTreeSelectDialogData {
  repertoires: readonly MergedTreeRepertoire[];
  selected: ReadonlySet<number>;
  /** Schreibziel der Farbe. */
  writeTarget?: number;
  /** Immer ausgewählt, das Kästchen ist fest: das Schreibziel, im Baum eines einzelnen Repertoires dieses. */
  fixed?: number;
  /** Hinweis unter der Liste. */
  hintKey?: string;
}

/** Ergebnis: die angehakten Ids, `null` nach Abbrechen. */
export function openMergedTreeSelectDialog(dialog: MatDialog, data: MergedTreeSelectDialogData): Observable<ReadonlySet<number> | null> {
  return dialog.open<MergedTreeSelectDialogComponent, MergedTreeSelectDialogData, unknown>(MergedTreeSelectDialogComponent, {
    data, width: '560px', maxWidth: '94vw', autoFocus: 'dialog',
  }).afterClosed().pipe(map(result => (result instanceof Set ? result as ReadonlySet<number> : null)));
}

/** Welche Repertoires der Gesamtbaum zusammenfasst. Angewandt wird erst mit „Übernehmen“. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-merged-tree-select-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatCheckboxModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'repertoire.mergedTree.choose' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      @for (g of groups; track g.key) {
        <section>
          <div class="group-head">
            <h3>{{ g.key | translate }}</h3>
            <button mat-button type="button" class="all" (click)="setAll(g.items, true)">{{ 'repertoire.subset.all' | translate }}</button>
            <button mat-button type="button" class="none" (click)="setAll(g.items, false)">{{ 'repertoire.subset.none' | translate }}</button>
          </div>
          @for (r of g.items; track r.id) {
            <mat-checkbox class="rep" [checked]="selected().has(r.id)" [disabled]="r.id === data.fixed" (change)="toggle(r.id, $event.checked)">
              <span class="name">{{ r.name }}</span>
              @if (r.shared) { <span class="badge">{{ 'positionInReps.sharedBadge' | translate }}</span> }
              @if (r.id === data.writeTarget) { <span class="badge">{{ 'repertoire.mergedTree.writeBadge' | translate }}</span> }
              @if (r.prep) { <span class="badge">{{ 'repertoire.mergedTree.prepBadge' | translate }}</span> }
            </mat-checkbox>
          }
        </section>
      }
      <p class="hint">{{ (data.hintKey ?? 'repertoire.mergedTree.chooseHint') | translate }}@if (data.writeTarget != null && !data.hintKey) { {{ ' ' }}{{ 'repertoire.mergedTree.chooseHintTarget' | translate }}}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" class="apply" (click)="apply()">
        {{ 'repertoire.mergedTree.apply' | translate: { selected: count(), total: data.repertoires.length } }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    section { margin-bottom: 12px; }
    .group-head { display: flex; align-items: center; gap: 4px; }
    .group-head h3 { flex: 1; margin: 0; font-size: 1rem; font-weight: 600; }
    .rep { display: block; --mat-checkbox-disabled-label-color: var(--mat-sys-on-surface-variant); }
    .name { overflow-wrap: anywhere; }
    .badge { display: inline-block; margin-left: 6px; padding: 1px 7px; border-radius: 999px; font-size: 0.72rem; white-space: nowrap;
      background: color-mix(in srgb, currentColor 10%, transparent); }
    .hint { margin: 0; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class MergedTreeSelectDialogComponent {
  readonly data = inject<MergedTreeSelectDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<MergedTreeSelectDialogComponent, ReadonlySet<number>>>(MatDialogRef);

  readonly selected = signal<ReadonlySet<number>>(new Set(this.data.selected));
  readonly count = computed(() => this.data.repertoires.filter(r => this.selected().has(r.id)).length);

  readonly groups = [
    { key: 'repertoire.mergedTree.groupOwn', items: this.data.repertoires.filter(r => !r.shared && !r.prep) },
    { key: 'repertoire.list.sectionSharedWithMe', items: this.data.repertoires.filter(r => r.shared) },
    { key: 'repertoire.mergedTree.groupPrep', items: this.data.repertoires.filter(r => !r.shared && r.prep) },
  ].filter(g => g.items.length > 0);

  toggle(id: number, on: boolean): void {
    this.selected.update(s => { const next = new Set(s); if (on) next.add(id); else next.delete(id); return next; });
  }

  setAll(items: readonly MergedTreeRepertoire[], on: boolean): void {
    this.selected.update(s => { const next = new Set(s); for (const r of items) if (on) next.add(r.id); else if (r.id !== this.data.fixed) next.delete(r.id); return next; });
  }

  apply(): void { this.ref.close(this.selected()); }
}
