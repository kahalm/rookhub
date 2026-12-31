import { computed, signal } from '@angular/core';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';

export type GameTab = 'moves' | 'review' | 'lookup';
export const GAME_TABS: readonly GameTab[] = ['moves', 'review', 'lookup'];
const TAB_KEY = 'rookhub_game_tab';

/** Welcher Reiter der eigenen Partie offen ist: anfangs „Züge“, danach der zuletzt gewählte (je Gerät gemerkt). */
export class GameTabsState {
  private readonly chosen = signal<GameTab>(GAME_TABS.find(t => t === readRaw(localStore(), TAB_KEY)) ?? 'moves');
  readonly active = this.chosen.asReadonly();
  readonly movesShown = computed(() => this.chosen() === 'moves');

  select(tab: GameTab): void {
    this.chosen.set(tab);
    writeRaw(localStore(), TAB_KEY, tab);
  }
}
