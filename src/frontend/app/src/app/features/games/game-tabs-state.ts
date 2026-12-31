import { computed, signal } from '@angular/core';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';

export type GameTab = 'moves' | 'review' | 'lookup';
const TAB_KEY = 'rookhub_game_tab';
const ALL: readonly GameTab[] = ['moves', 'review', 'lookup'];
const ROOM = 190, KEEP = 150, NOTES = 110, MARGIN = 34;

/**
 * Wo die Reiter der eigenen Partie stehen und welcher offen ist. Füllt das Brett die Höhe, stehen sie rechts, und die Zugliste ist
 * einer von ihnen („Züge“, anfangs offen). Ist unter der Kommentarzeile Platz, stehen „Auswertung“ und „Nachschlagen“ dort
 * ({@link below}) und rechts bleibt allein die Zugliste. Der zuletzt gewählte Reiter wird je Gerät gemerkt.
 */
export class GameTabsState {
  readonly below = signal(false);
  private readonly chosen = signal<GameTab>(this.stored());
  readonly tabs = computed(() => this.below() ? ALL.slice(1) : ALL);
  readonly active = computed<GameTab>(() => this.tabs().includes(this.chosen()) ? this.chosen() : 'lookup');
  readonly movesShown = computed(() => this.below() || this.active() === 'moves');

  select(tab: GameTab): void {
    this.chosen.set(tab);
    writeRaw(localStore(), TAB_KEY, tab);
  }

  /**
   * Platz neu bestimmen: ab 190 px unter der Kommentarzeile dorthin, zurück erst unter 150 px. Die Kommentarzeile zählt mit einer festen
   * Höhe, und während ein Textfeld den Fokus hat, bleibt alles stehen — Tippen löst also nie einen Wechsel aus.
   */
  measure(body: HTMLElement): void {
    if (/^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName ?? '')) return;
    const nav = body.querySelector('.nav');
    if (!nav) return;   // Fehler-Training
    const wide = window.matchMedia('(min-width: 769px)').matches;
    this.place(wide ? window.innerHeight - MARGIN - NOTES - (nav.getBoundingClientRect().bottom + window.scrollY) : 0);
  }

  /** `room` = freie Höhe unter der Kommentarzeile. */
  place(room: number): void {
    const below = room >= (this.below() ? KEEP : ROOM);
    if (below === this.below()) return;
    this.below.set(below);
    // Rechts verdeckte ein gewählter Reiter sonst ungefragt die Zugliste.
    this.chosen.set(below ? this.stored() : 'moves');
  }

  private stored(): GameTab {
    const s = readRaw(localStore(), TAB_KEY) as GameTab;
    return ALL.includes(s) ? s : 'moves';
  }
}
