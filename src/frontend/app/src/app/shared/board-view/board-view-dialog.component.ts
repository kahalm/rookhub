import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { BoardArea, BoardViewService, BoardViewSettings, OWN_MOVES_TO } from './board-view.service';

/** Was der Dialog über die Seite wissen muss. */
export interface BoardViewDialogData {
  area: BoardArea;
  /** Was ohne eigene Einstellung gilt. */
  defaults: Required<Pick<BoardViewSettings, 'evals' | 'split'>>;
  tabs: readonly { id: string; label: string }[];
  /** Jede Änderung gilt sofort auf der offenen Seite. */
  changed(patch: BoardViewSettings): void;
}

/** Leer = der zuletzt gewählte Reiter. */
const LAST_TAB = '';

/** „Ansicht anpassen“: gilt für einen Bereich, für Handy und PC getrennt, und lässt sich auf die Vorgabe zurücksetzen. */
@Component({
  selector: 'app-board-view-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatDialogModule, MatFormFieldModule, MatSelectModule, MatSlideToggleModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'boardView.title' | translate }}</h2>
    <mat-dialog-content>
      <p class="scope">{{ 'boardView.scope.' + view.device() | translate: { area: 'boardView.area.' + data.area | translate } }}</p>
      @for (row of switches; track row.id) {
        <div class="row">
          <mat-slide-toggle [class]="'set-' + row.id" labelPosition="before" [checked]="current()[row.id]" (change)="toggle(row.id, $event.checked)">{{ row.label | translate }}</mat-slide-toggle>
          <small>{{ row.hint | translate }}@if (isChanged(row.id)) { <b class="changed">{{ 'boardView.changed' | translate }}</b> }</small>
        </div>
      }
      @if (data.area === 'repertoires') {
        <div class="row tab">
          <mat-form-field subscriptSizing="dynamic">
            <mat-label>{{ 'boardView.save.title' | translate }}</mat-label>
            <mat-select class="set-save" [value]="own().save ?? saveTo[0]" (valueChange)="set({ save: $event === saveTo[0] ? undefined : $event })">
              @for (to of saveTo; track to) { <mat-option [value]="to">{{ 'boardView.save.' + to | translate }}</mat-option> }
            </mat-select>
          </mat-form-field>
          @if (own().save === 'direct') { <small class="direct-hint">{{ 'boardView.save.directHint' | translate }}</small> }
          @if (isChanged('save')) { <small><b class="changed">{{ 'boardView.changed' | translate }}</b></small> }
        </div>
      }
      <div class="row tab">
        <mat-form-field subscriptSizing="dynamic">
          <mat-label>{{ 'boardView.tab' | translate }}</mat-label>
          <mat-select class="set-tab" [value]="own().tab ?? last" (valueChange)="set({ tab: $event || undefined })">
            <mat-option [value]="last">{{ 'boardView.tabLast' | translate }}</mat-option>
            @for (t of data.tabs; track t.id) { <mat-option [value]="t.id">{{ t.label | translate }}</mat-option> }
          </mat-select>
        </mat-form-field>
        @if (isChanged('tab')) { <small><b class="changed">{{ 'boardView.changed' | translate }}</b></small> }
      </div>
      @if (view.device() === 'pc') {
        <p class="size">{{ 'boardView.size' | translate }}@if (isChanged('size') || isChanged('splitSize')) { <b class="changed">{{ 'boardView.changed' | translate }}</b> }</p>
      }
      @if (view.deviceOnly || view.notSaved()) { <p class="not-saved" role="status">{{ (view.deviceOnly ? 'boardView.deviceOnly' : 'boardView.notSaved') | translate }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" class="reset" [disabled]="!anyChange()" (click)="reset()">{{ 'boardView.reset' | translate }}</button>
      <button mat-flat-button type="button" mat-dialog-close>{{ 'common.close' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    p { margin: 0 0 12px; color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; }
    .row { padding: 8px 0; border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .row small { display: block; font-size: 0.8125rem; color: var(--mat-sys-on-surface-variant); }
    .tab { padding: 14px 0; }
    mat-slide-toggle, mat-form-field { width: 100%; }
    mat-slide-toggle { --mat-slide-toggle-label-text-size: 1rem; min-height: 44px; }
    mat-slide-toggle ::ng-deep .mat-internal-form-field { width: 100%; min-height: 44px; justify-content: space-between; }
    mat-slide-toggle ::ng-deep label { margin: 0 auto 0 0; padding: 0; }
    .changed { margin-left: 6px; color: var(--rh-warn); }
    .size { margin: 12px 0 0; }
    .not-saved { margin: 12px 0 0; color: var(--rh-error); }
  `],
})
export class BoardViewDialogComponent {
  readonly data = inject<BoardViewDialogData>(MAT_DIALOG_DATA);
  readonly view = inject(BoardViewService);
  readonly last = LAST_TAB;
  readonly saveTo = OWN_MOVES_TO;
  /** Linien aus Repertoires und Kursen haben keine Bewertungen. */
  readonly switches = ([
    { id: 'evals', label: 'boardView.evals', hint: 'boardView.evalsHint' },
    { id: 'split', label: 'boardView.split', hint: 'boardView.splitHint' },
  ] as const).filter(s => s.id !== 'evals' || (this.data.area !== 'repertoires' && this.data.area !== 'courses'));

  readonly own = computed(() => this.view.settings(this.data.area));
  readonly current = computed(() => ({ ...this.data.defaults, ...this.own() }));
  readonly anyChange = computed(() => (Object.keys(this.own()) as (keyof BoardViewSettings)[]).some(k => this.isChanged(k)));

  isChanged(key: keyof BoardViewSettings): boolean {
    const v = this.own()[key];
    return v !== undefined && v !== (this.data.defaults as BoardViewSettings)[key];
  }

  toggle(key: 'evals' | 'split', on: boolean): void { this.set({ [key]: on }); }

  set(patch: BoardViewSettings): void {
    this.view.set(this.data.area, patch);
    this.data.changed(patch);
  }

  reset(): void {
    this.view.reset(this.data.area);
    this.data.changed(this.data.defaults);
  }
}
