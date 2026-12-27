import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, effect, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { BottomTab, BottomTabsComponent } from '../../../shared/bottom-tabs/bottom-tabs.component';

export type TreeTab = 'moves' | 'lines' | 'train' | 'options';

const TABS: readonly BottomTab<TreeTab>[] = ([
  ['moves', 'account_tree'], ['lines', 'filter_list'], ['train', 'fitness_center'], ['options', 'tune'],
] as const).map(([id, icon]) => ({ id, icon, label: `repertoire.mergedTree.tabs.${id}` }));

/** Leiste unten (Handy): die vier Reiter, bei offenem Entwurf stattdessen Zurück, Verwerfen und Speichern. */
@Component({
  selector: 'app-tree-bottom-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, BottomTabsComponent],
  host: { '(focusin)': 'focused = true', '(focusout)': 'onFocusOut($event)' },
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
      <app-bottom-tabs label="repertoire.mergedTree.tabsLabel" [tabs]="tabs" [selected]="tab()" (selectedChange)="tabChange.emit($event)" />
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; padding-bottom: env(safe-area-inset-bottom);
      background: var(--mat-sys-surface-container); border-top: 1px solid var(--mat-sys-outline-variant); }
    .draft-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; min-height: 56px; padding: 4px 8px; box-sizing: border-box; }
    .draft-actions button { min-height: 44px; max-width: 100%; }
    .draft-save { flex: 1 1 auto; }   /* Grundmaß ist der Text: bei großer Schrift eine eigene Zeile */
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

  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** Der Tastaturfokus stand zuletzt in der Leiste, auch wenn sein Knopf inzwischen gesperrt oder weg ist. */
  focused = false;

  constructor() {
    // Reiter und Entwurfsleiste ersetzen einander; der Fokus fiele dabei auf die Seite zurück.
    effect(() => {
      this.draft();
      if (!this.focused) return;
      afterNextRender(() => queueMicrotask(() => {   // im Zeichnen selbst löste focus() ein zweites aus (NG0101)
        if (document.activeElement !== document.body) return;
        this.host.querySelector<HTMLElement>('.tab[aria-pressed="true"], .bar-back')?.focus({ preventScroll: true });
      }), { injector: this.injector });
    });
  }

  onFocusOut(event: FocusEvent): void { if (event.relatedTarget) this.focused = false; }
}
