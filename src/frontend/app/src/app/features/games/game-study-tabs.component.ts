import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';

export type GameStudyTab = 'comment' | 'review' | 'lookup';
const TAB_KEY = 'rookhub_game_tab';
const TABS: readonly { id: GameStudyTab; icon: string; label: string }[] = [
  { id: 'comment', icon: 'edit_note', label: 'games.study.tab.comment' },
  { id: 'review', icon: 'insights', label: 'games.review.title' },
  { id: 'lookup', icon: 'menu_book', label: 'games.study.tab.lookup' },
];

/**
 * Reiter der eigenen Partie: Kommentar | Auswertung | Nachschlagen. Der zuletzt gewählte wird je Gerät gemerkt, anfangs ist es
 * „Kommentar“. Der Baustein weiß nicht, wo er steht — den Platz vergibt allein das Raster der Seite.
 *
 * Alle Inhalte bleiben im DOM: der Rückblick liefert der Seite auch ungewählt die Aufgaben, den Analysestand und die Zeichen der
 * Zugliste, ein angefangener Kommentar geht beim Wechseln nicht verloren.
 */
@Component({
  selector: 'app-game-study-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe],
  template: `
    <div class="tabs" role="tablist" [attr.aria-label]="'games.study.tab.label' | translate" (keydown)="onKeydown($event)">
      @for (t of tabs(); track t.id) {
        <button type="button" role="tab" [id]="'game-tab-' + t.id" [attr.aria-controls]="'game-panel-' + t.id" [attr.aria-selected]="active() === t.id"
                [attr.tabindex]="active() === t.id ? 0 : -1" [attr.data-tab]="t.id" (click)="select(t.id)">
          <mat-icon aria-hidden="true">{{ t.icon }}</mat-icon><span class="name">{{ t.label | translate }}</span>
          @if (t.id === 'review' && progress(); as p) { <span class="count">{{ p.done }}/{{ p.total }}</span> }
        </button>
      }
    </div>
    <div class="panel" role="tabpanel" id="game-panel-comment" aria-labelledby="game-tab-comment" [hidden]="active() !== 'comment'"><ng-content select="[tab=comment]" /></div>
    <div class="panel" role="tabpanel" id="game-panel-review" aria-labelledby="game-tab-review" [hidden]="active() !== 'review'"><ng-content select="[tab=review]" /></div>
    <div class="panel" role="tabpanel" id="game-panel-lookup" aria-labelledby="game-tab-lookup" [hidden]="active() !== 'lookup'"><ng-content select="[tab=lookup]" /></div>
  `,
  styles: [`
    :host { display: block; min-width: 0; box-sizing: border-box; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 10px; overflow: hidden; }
    .tabs { display: flex; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .tabs button { display: flex; align-items: center; justify-content: center; gap: 6px; flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 4px 6px;
      border: 0; border-bottom: 2px solid transparent; background: none; color: inherit; font: inherit; font-size: 0.875rem; cursor: pointer; }
    .tabs button:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .tabs button:focus-visible { outline: 2px solid var(--rh-accent); outline-offset: -2px; }
    .tabs button[aria-selected=true] { font-weight: 600; color: var(--rh-accent); border-bottom-color: var(--rh-accent); background: color-mix(in srgb, var(--rh-accent) 8%, transparent); }
    .tabs mat-icon { flex: none; font-size: 20px; width: 20px; height: 20px; }
    .name { overflow-wrap: anywhere; }
    .count { font-size: 0.75rem; font-variant-numeric: tabular-nums; }
    .panel { display: flex; flex-direction: column; gap: 10px; padding: 12px; }
    .panel[hidden] { display: none; }
    /* Knöpfe und Hinweise der Seite direkt im Reiter */
    .panel ::ng-deep > button { align-self: flex-start; }
    .panel ::ng-deep > .tab-note { margin: 0; font-size: 0.85rem; color: var(--mat-sys-on-surface-variant); }
    @media (max-width: 480px) { .tabs button { flex-direction: column; gap: 0; font-size: 0.75rem; } }
  `],
})
export class GameStudyTabsComponent {
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Hat die Partie eine eigene Analyse? Ohne lesbares PGN gibt es nichts anzumerken. */
  readonly withComment = input(true);
  /** Laufende Partie-Analyse: der Fortschritt steht am Reiter, auch wenn ein anderer gewählt ist. */
  readonly progress = input<{ done: number; total: number } | null>(null);

  private readonly chosen = signal<GameStudyTab>(TABS.find(t => t.id === readRaw(localStore(), TAB_KEY))?.id ?? 'comment');
  readonly tabs = computed(() => this.withComment() ? TABS : TABS.filter(t => t.id !== 'comment'));
  readonly active = computed(() => this.tabs().some(t => t.id === this.chosen()) ? this.chosen() : 'lookup');

  select(tab: GameStudyTab): void {
    this.chosen.set(tab);
    writeRaw(localStore(), TAB_KEY, tab);
  }

  /** Wie {@link select}, aber sofort gezeichnet: ein Feld im Reiter kann danach gleich den Fokus nehmen. */
  show(tab: GameStudyTab): void { this.select(tab); this.cdr.detectChanges(); }

  /** ←/→, Pos1/Ende zwischen den Reitern; die Taste blättert dann nicht zusätzlich in der Partie. */
  onKeydown(e: KeyboardEvent): void {
    const ids = this.tabs().map(t => t.id), at = ids.indexOf(this.active()), n = ids.length;
    const to = { ArrowRight: (at + 1) % n, ArrowLeft: (at + n - 1) % n, Home: 0, End: n - 1 }[e.key];
    if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    this.select(ids[to]);
    this.host.nativeElement.querySelector<HTMLElement>(`[data-tab=${ids[to]}]`)?.focus();
  }
}
