import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

export type TreeTab = 'moves' | 'lines' | 'train' | 'options';

const TABS: readonly { id: TreeTab; icon: string }[] = [
  { id: 'moves', icon: 'account_tree' }, { id: 'lines', icon: 'filter_list' },
  { id: 'train', icon: 'fitness_center' }, { id: 'options', icon: 'tune' },
];

/** Leiste unten (Handy): die vier Reiter, bei offenem Entwurf stattdessen Zurück, Verwerfen und Speichern. */
@Component({
  selector: 'app-tree-bottom-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    @if (draft()) {
      <div class="draft-actions">
        <button mat-button type="button" class="bar-back" (click)="back.emit()">
          <mat-icon>undo</mat-icon>{{ 'common.back' | translate }}
        </button>
        <button mat-button type="button" class="draft-discard" [disabled]="discardDisabled()" (click)="discard.emit()">
          {{ 'repertoire.mergedTree.discard' | translate }}
        </button>
        <button mat-flat-button color="primary" type="button" class="draft-save" [disabled]="saveDisabled()" (click)="save.emit()">
          {{ 'common.save' | translate }}
        </button>
      </div>
    } @else {
      <nav class="tabs">
        @for (t of tabs; track t.id) {
          <button type="button" [class]="'tab tab-' + t.id" [attr.aria-pressed]="tab() === t.id" (click)="tabChange.emit(t.id)">
            <mat-icon>{{ t.icon }}</mat-icon>
            <span>{{ 'repertoire.mergedTree.tabs.' + t.id | translate }}</span>
          </button>
        }
      </nav>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; padding-bottom: env(safe-area-inset-bottom);
      background: var(--mat-sys-surface-container); border-top: 1px solid var(--mat-sys-outline-variant); }
    .tabs { display: flex; }
    .tab { flex: 1; min-width: 0; min-height: 56px; display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 2px; padding: 4px 2px; border: 0; background: none; font: inherit; font-size: 0.75rem; cursor: pointer;
      color: var(--mat-sys-on-surface-variant); }
    .tab span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tab mat-icon { box-sizing: content-box; padding: 2px 14px; border-radius: 999px; }
    .tab[aria-pressed='true'] { color: var(--mat-sys-primary); }
    .tab[aria-pressed='true'] mat-icon { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .tab:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .draft-actions { display: flex; align-items: center; gap: 8px; min-height: 56px; padding: 0 8px; }
    .draft-actions button { min-height: 44px; }
    .draft-save { flex: 1; min-width: 0; }
  `],
})
export class TreeBottomBarComponent {
  readonly tab = input<TreeTab>('moves');
  readonly draft = input(false);
  readonly saveDisabled = input(false);
  readonly discardDisabled = input(false);
  readonly tabChange = output<TreeTab>();
  readonly back = output<void>();
  readonly discard = output<void>();
  readonly save = output<void>();
  readonly tabs = TABS;
}
