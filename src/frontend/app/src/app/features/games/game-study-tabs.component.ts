import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, inject, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { GameTab, GameTabsState } from './game-tabs-state';

const TABS: Record<GameTab, { icon: string; label: string }> = {
  moves: { icon: 'account_tree', label: 'games.study.tab.moves' },
  review: { icon: 'insights', label: 'games.review.title' },
  lookup: { icon: 'menu_book', label: 'games.study.tab.lookup' },
};

/**
 * Reiter der eigenen Partie: Züge | Auswertung | Nachschlagen. Platz und Auswahl hält {@link GameTabsState}; die Zugliste selbst steht
 * daneben im Raster der Seite, hier ist nur ihr Reiter.
 *
 * Alle Inhalte bleiben im DOM und werden nie umgehängt: der Rückblick liefert der Seite auch ungewählt die Aufgaben, den
 * Analysestand und die Zeichen der Zugliste, und Eingaben überstehen den Wechsel.
 */
@Component({
  selector: 'app-game-study-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe],
  template: `
    <div class="tabs" role="tablist" [attr.aria-label]="'games.study.tab.label' | translate" (keydown)="onKeydown($event)">
      @for (id of state().tabs(); track id) {
        <button type="button" role="tab" [id]="'game-tab-' + id" [attr.aria-controls]="'game-panel-' + id" [attr.aria-selected]="state().active() === id"
                [attr.tabindex]="state().active() === id ? 0 : -1" [attr.data-tab]="id" (click)="state().select(id)">
          <mat-icon aria-hidden="true">{{ info[id].icon }}</mat-icon><span class="name">{{ info[id].label | translate }}</span>
          @if (id === 'review' && progress(); as p) { <span class="count">{{ p.done }}/{{ p.total }}</span> }
        </button>
      }
    </div>
    <div class="panel" role="tabpanel" id="game-panel-review" aria-labelledby="game-tab-review" [hidden]="state().active() !== 'review'"><ng-content select="[tab=review]" /></div>
    <div class="panel" role="tabpanel" id="game-panel-lookup" aria-labelledby="game-tab-lookup" [hidden]="state().active() !== 'lookup'"><ng-content select="[tab=lookup]" /></div>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; min-width: 0; box-sizing: border-box; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 10px; overflow: hidden; }
    .tabs { display: flex; flex: none; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .tabs button { display: flex; align-items: center; justify-content: center; gap: 6px; flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 4px 6px;
      border: 0; border-bottom: 2px solid transparent; background: none; color: inherit; font: inherit; font-size: 0.875rem; cursor: pointer; }
    .tabs button:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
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
  `],
})
export class GameStudyTabsComponent implements OnInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly state = input.required<GameTabsState>();
  /** Laufende Partie-Analyse: der Fortschritt steht am Reiter, auch wenn ein anderer gewählt ist. */
  readonly progress = input<{ done: number; total: number } | null>(null);
  readonly info = TABS;

  private observer?: ResizeObserver;
  private readonly measure = (): void => {
    const body = this.host.nativeElement.closest<HTMLElement>('.body');
    if (body) this.state().measure(body);
  };

  ngOnInit(): void {
    window.addEventListener('resize', this.measure);
    const body = this.host.nativeElement.closest('.body');
    if (!body || typeof ResizeObserver === 'undefined') return;
    this.observer = new ResizeObserver(this.measure);
    this.observer.observe(body);
  }

  ngOnDestroy(): void {
    window.removeEventListener('resize', this.measure);
    this.observer?.disconnect();
  }

  /** ←/→, Pos1/Ende zwischen den Reitern; die Taste blättert dann nicht zusätzlich in der Partie. */
  onKeydown(e: KeyboardEvent): void {
    const ids = this.state().tabs(), at = ids.indexOf(this.state().active()), n = ids.length;
    const to = { ArrowRight: (at + 1) % n, ArrowLeft: (at + n - 1) % n, Home: 0, End: n - 1 }[e.key];
    if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    this.state().select(ids[to]);
    this.host.nativeElement.querySelector<HTMLElement>(`[data-tab=${ids[to]}]`)?.focus();
  }
}
