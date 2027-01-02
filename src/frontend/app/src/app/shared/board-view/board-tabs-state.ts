import { computed, signal } from '@angular/core';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import type { ShortcutId } from '../shortcuts/shortcuts';

/** Alle Reiter der Brettansicht; welche es gibt, sagt die Seite. Die Taste zählt nach dem Platz: 1, 2, 3. */
export const BOARD_TABS = {
  moves: { icon: 'account_tree', label: 'games.study.tab.moves', key: 'tabMoves' },
  review: { icon: 'insights', label: 'games.review.title', key: 'tabReview' },
  setup: { icon: 'grid_view', label: 'boardView.tabSetup', key: 'tabReview' },
  lines: { icon: 'list', label: 'courses.browse.lines', key: 'tabReview' },
  room: { icon: 'groups', label: 'boardView.tabRoom', key: 'tabReview' },
  lookup: { icon: 'menu_book', label: 'games.study.tab.lookup', key: 'tabLookup' },
} as const satisfies Record<string, { icon: string; label: string; key: ShortcutId }>;
export type BoardTab = keyof typeof BOARD_TABS;

/** Welcher Reiter offen ist: anfangs „Züge“, danach der zuletzt gewählte (je Seite am Gerät gemerkt). */
export class BoardTabsState {
  private readonly chosen = signal<BoardTab>('moves');
  /** Gerade nicht wählbar (der Trainer: solange man noch löst). Die gemerkte Wahl bleibt und gilt danach wieder. */
  readonly locked = signal<readonly BoardTab[]>([]);
  readonly active = computed<BoardTab>(() => this.locked().includes(this.chosen()) ? 'moves' : this.chosen());
  readonly movesShown = computed(() => this.active() === 'moves');

  constructor(readonly ids: readonly BoardTab[], private readonly storeKey: string) { this.open(readRaw(localStore(), storeKey)); }

  /** Ohne sich die Wahl zu merken (eigene Einstellung „Reiter beim Öffnen“); Unbekanntes zählt nicht. */
  open(tab: string | null | undefined): void {
    const id = this.ids.find(t => t === tab);
    if (id) this.chosen.set(id);
  }

  select(tab: BoardTab): void {
    if (this.locked().includes(tab)) return;
    this.chosen.set(tab);
    writeRaw(localStore(), this.storeKey, tab);
  }

  /** Der Reiter zu seiner Taste; `false` = die Taste gehört zu keinem. */
  selectByKey(key: ShortcutId): boolean {
    const tab = this.ids.find(t => BOARD_TABS[t].key === key && !this.locked().includes(t));
    if (tab) this.select(tab);
    return !!tab;
  }
}
