import { computed, signal } from '@angular/core';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import type { ShortcutId } from '../../shared/shortcuts/shortcuts';

export type GameTab = 'moves' | 'review' | 'lookup';
export const GAME_TABS: readonly GameTab[] = ['moves', 'review', 'lookup'];
export const GAME_TAB_INFO: Record<GameTab, { icon: string; label: string; key: ShortcutId }> = {
  moves: { icon: 'account_tree', label: 'games.study.tab.moves', key: 'tabMoves' },
  review: { icon: 'insights', label: 'games.review.title', key: 'tabReview' },
  lookup: { icon: 'menu_book', label: 'games.study.tab.lookup', key: 'tabLookup' },
};
const TAB_KEY = 'rookhub_game_tab';

/** Welcher Reiter der eigenen Partie offen ist: anfangs „Züge“, danach der zuletzt gewählte (je Gerät gemerkt). */
export class GameTabsState {
  private readonly chosen = signal<GameTab>(GAME_TABS.find(t => t === readRaw(localStore(), TAB_KEY)) ?? 'moves');
  readonly active = this.chosen.asReadonly();
  readonly movesShown = computed(() => this.chosen() === 'moves');

  /** Ohne sich die Wahl zu merken (eigene Einstellung „Reiter beim Öffnen“). */
  open(tab: GameTab): void { this.chosen.set(tab); }

  select(tab: GameTab): void {
    this.chosen.set(tab);
    writeRaw(localStore(), TAB_KEY, tab);
  }
}
