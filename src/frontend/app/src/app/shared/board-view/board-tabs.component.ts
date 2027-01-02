import { ChangeDetectionStrategy, Component, ElementRef, inject, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ShortcutKeyPipe } from '../shortcuts/shortcut-key.pipe';
import { BOARD_TABS, BoardTab, BoardTabsState } from './board-tabs-state';

/**
 * Reiter der Brettansicht: „Züge“ und je nach Seite „Auswertung“, „Stellung“, „Linien“, „Raum“, „Nachschlagen“. Die Auswahl hält {@link BoardTabsState};
 * die Zugliste selbst steht daneben im Raster der Seite, hier ist nur ihr Reiter. Inhalte: `<ng-container ngProjectAs="[tab=lookup]">`.
 *
 * Alle Inhalte bleiben im DOM: der Rückblick liefert der Partieseite auch ungewählt die Aufgaben, den
 * Analysestand und die Zeichen der Zugliste, und Eingaben überstehen den Wechsel.
 */
@Component({
  selector: 'app-board-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe, ShortcutKeyPipe],
  template: `
    <div class="tabs" role="tablist" [attr.aria-label]="'games.study.tab.label' | translate" (keydown)="onKeydown($event)">
      @for (id of state().ids; track id) {
        @let shut = state().locked().includes(id);
        <button type="button" role="tab" [disabled]="shut" [attr.title]="shut ? (lockedHint() | translate) : null" [id]="'board-tab-' + id" [attr.aria-controls]="'board-panel-' + id" [attr.aria-selected]="state().active() === id"
                [attr.tabindex]="state().active() === id ? 0 : -1" [attr.data-tab]="id" [attr.aria-keyshortcuts]="info[id].key | shortcutKey: true" (click)="state().select(id)">
          <mat-icon aria-hidden="true">{{ shut ? 'lock' : info[id].icon }}</mat-icon><span class="name">{{ info[id].label | translate }}</span>
          @if (id === 'review' && progress(); as p) { <span class="count">{{ p.done }}/{{ p.total }}</span> }
        </button>
      }
    </div>
    @if (state().ids.includes('review')) {
      <div class="panel" role="tabpanel" id="board-panel-review" aria-labelledby="board-tab-review" [hidden]="state().active() !== 'review'"><ng-content select="[tab=review]" /></div>
    }
    @if (state().ids.includes('setup')) {
      <div class="panel" role="tabpanel" id="board-panel-setup" aria-labelledby="board-tab-setup" [hidden]="state().active() !== 'setup'"><ng-content select="[tab=setup]" /></div>
    }
    @if (state().ids.includes('lines')) {
      <div class="panel" role="tabpanel" id="board-panel-lines" aria-labelledby="board-tab-lines" [hidden]="state().active() !== 'lines'"><ng-content select="[tab=lines]" /></div>
    }
    @if (state().ids.includes('room')) {
      <div class="panel" role="tabpanel" id="board-panel-room" aria-labelledby="board-tab-room" [hidden]="state().active() !== 'room'"><ng-content select="[tab=room]" /></div>
    }
    @if (state().ids.includes('lookup')) {
      <div class="panel" role="tabpanel" id="board-panel-lookup" aria-labelledby="board-tab-lookup" [hidden]="state().active() !== 'lookup'"><ng-content select="[tab=lookup]" /></div>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; min-width: 0; box-sizing: border-box; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 10px; overflow: hidden; }
    .tabs { display: flex; flex: none; container-type: inline-size; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .tabs button { display: flex; align-items: center; justify-content: center; gap: 6px; flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 4px 6px;
      border: 0; border-bottom: 2px solid transparent; background: none; color: inherit; font: inherit; font-size: 0.875rem; cursor: pointer; }
    .tabs button:disabled { opacity: 0.5; cursor: default; }
    .tabs button:enabled:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .tabs button:focus-visible { outline: 2px solid var(--rh-accent); outline-offset: -2px; }
    .tabs button[aria-selected=true] { font-weight: 600; color: var(--rh-accent); border-bottom-color: var(--rh-accent); background: color-mix(in srgb, var(--rh-accent) 8%, transparent); }
    .tabs mat-icon { flex: none; font-size: 20px; width: 20px; height: 20px; }
    .name { overflow-wrap: anywhere; }
    .count { font-size: 0.75rem; font-variant-numeric: tabular-nums; }
    .panel { display: flex; flex-direction: column; gap: 10px; padding: 12px; min-height: 0; overflow: auto; }
    .panel[hidden] { display: none; }
    /* Knöpfe und Hinweise der Seite direkt im Reiter */
    .panel ::ng-deep > button { align-self: flex-start; }
    .panel ::ng-deep > .tab-note { margin: 0; font-size: 0.85rem; color: var(--mat-sys-on-surface-variant); }
    @media (max-width: 480px) { .tabs button { flex-direction: column; gap: 0; font-size: 0.75rem; } }
    /* Schmale Spalte (Tablet): nebeneinander bräche der Name mitten im Wort um. */
    @container (max-width: 380px) { .tabs button { flex-direction: column; gap: 0; font-size: 0.75rem; } }
  `],
})
export class BoardTabsComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly state = input.required<BoardTabsState>();
  /** Laufende Partie-Analyse: der Fortschritt steht am Reiter, auch wenn ein anderer gewählt ist. */
  readonly progress = input<{ done: number; total: number } | null>(null);
  /** Warum ein gesperrter Reiter zu ist. */
  readonly lockedHint = input('');
  readonly info = BOARD_TABS;

  /** ←/→, Pos1/Ende zwischen den Reitern; die Taste blättert dann nicht zusätzlich in der Partie. */
  onKeydown(e: KeyboardEvent): void {
    const ids: readonly BoardTab[] = this.state().ids.filter(t => !this.state().locked().includes(t)), at = ids.indexOf(this.state().active()), n = ids.length;
    const to = { ArrowRight: (at + 1) % n, ArrowLeft: (at + n - 1) % n, Home: 0, End: n - 1 }[e.key];
    if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    this.state().select(ids[to]);
    this.host.nativeElement.querySelector<HTMLElement>(`[data-tab=${ids[to]}]`)?.focus();
  }
}
