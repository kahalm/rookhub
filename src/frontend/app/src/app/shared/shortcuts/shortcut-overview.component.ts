import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { SHORTCUTS, SHORTCUT_GROUPS, ShortcutId } from './shortcuts';

const SYMBOLS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
const NAMED = new Set(['Shift', 'Home', 'End', 'PageUp', 'PageDown', 'Escape', 'Enter', ' ', ...Object.keys(SYMBOLS)]);

/** Eine Taste auf dem Schild: Zeichen oder übersetzter Name. */
interface Cap { text: string | null; name: string | null }
const cap = (key: string): Cap => ({ text: SYMBOLS[key] ?? (NAMED.has(key) ? null : key.toUpperCase()), name: NAMED.has(key) ? (key === ' ' ? 'Space' : key) : null });
const ROWS = SHORTCUTS.map(s => ({ id: s.id, group: s.group, keys: s.keys.map(k => k.split(/(?<=Shift)\+/).map(cap)) }));

@Component({
  selector: 'app-shortcut-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatDialogModule, NgTemplateOutlet, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'shortcuts.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      <section class="here">
        <h3>{{ 'shortcuts.here' | translate }}</h3>
        @if (here.length) { <ng-container [ngTemplateOutlet]="list" [ngTemplateOutletContext]="{ $implicit: here }" /> }
        @else { <p class="none">{{ (known ? 'shortcuts.none' : 'shortcuts.unknown') | translate }}</p> }
      </section>
      <h3 class="all">{{ 'shortcuts.all' | translate }}</h3>
      <div class="groups">
        @for (g of groups; track g.id) {
          <section>
            <h4>{{ 'shortcuts.group.' + g.id | translate }}</h4>
            <ng-container [ngTemplateOutlet]="list" [ngTemplateOutletContext]="{ $implicit: g.rows }" />
          </section>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end"><button mat-flat-button mat-dialog-close>{{ 'common.close' | translate }}</button></mat-dialog-actions>

    <ng-template #list let-rows>
      <dl>
        @for (r of rows; track r.id) {
          <div>
            <dt>{{ 'shortcuts.action.' + r.id | translate }}</dt>
            <dd>
              @for (keys of r.keys; track $index) {
                @if ($index) { <span class="or">{{ 'shortcuts.or' | translate }}</span> }
                <span class="combo">@for (c of keys; track $index) {@if ($index) {<span aria-hidden="true">+</span>}<kbd [attr.aria-label]="c.text && c.name ? ('shortcuts.key.' + c.name | translate) : null">{{ c.text ?? ('shortcuts.key.' + c.name | translate) }}</kbd>}</span>
              }
            </dd>
          </div>
        }
      </dl>
    </ng-template>
  `,
  styles: [`
    h3 { margin: 0 0 4px; font-size: 1rem; font-weight: 600; color: var(--mat-sys-on-surface); }
    h3.all { margin-top: 24px; }
    h4 { margin: 0; padding: 12px 0 4px; font-size: .875rem; font-weight: 600; color: var(--mat-sys-on-surface-variant); }
    .none { margin: 0; color: var(--mat-sys-on-surface-variant); }
    dl { margin: 0; }
    dl > div { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 36px; padding: 4px 0; box-sizing: border-box;
      border-top: 1px solid var(--mat-sys-outline-variant); }
    dl > div:first-child { border-top: 0; }
    dt { color: var(--mat-sys-on-surface); }
    dd { flex: none; margin: 0; display: flex; justify-content: flex-end; align-items: center; gap: 6px; }
    .combo { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
    .or { font-size: .8rem; color: var(--mat-sys-on-surface-variant); }
    kbd { min-width: 28px; padding: 2px 6px; box-sizing: border-box; text-align: center; font: inherit; font-size: .85rem; color: var(--mat-sys-on-surface);
      border: 1px solid var(--mat-sys-outline); border-radius: 4px; }
    @media (min-width: 720px) {
      .here dl, .groups { columns: 2; column-gap: 32px; }
      .here dl > div, .groups > section { break-inside: avoid; }
      .here dl > div { border-top: 0; }
    }
  `],
})
export class ShortcutOverviewComponent {
  private readonly active = inject<ReadonlySet<ShortcutId> | null>(MAT_DIALOG_DATA);
  readonly known = !!this.active;
  readonly here = ROWS.filter(r => this.active?.has(r.id));
  readonly groups = SHORTCUT_GROUPS.map(id => ({ id, rows: ROWS.filter(r => r.group === id) }));
}
