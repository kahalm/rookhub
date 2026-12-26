import { Injectable, computed, signal } from '@angular/core';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { mediaSignal } from '../layout/wide-media';

/** `beside` = alles rechts neben dem Brett, `below` = Kommentar unter dem Brett, `columns` = Brett | Kommentar und Engine | Züge. */
export type BoardLayout = 'beside' | 'below' | 'columns';
export const BOARD_LAYOUTS: readonly { id: BoardLayout; label: string }[] = [
  { id: 'beside', label: 'reading.layout.beside' },
  { id: 'below', label: 'reading.layout.below' },
  { id: 'columns', label: 'reading.layout.columns' },
];
export const BOARD_LAYOUT_KEY = 'rh.board.layout';

/** Aufteilung von Brett, Kommentar, Engine und Zügen, je Gerät gemerkt und für alle Bretter gemeinsam (DESIGN 8.1). */
@Injectable({ providedIn: 'root' })
export class BoardLayoutService {
  private readonly wide = mediaSignal('(min-width: 900px)');
  private readonly veryWide = mediaSignal('(min-width: 1180px)');
  private readonly wanted = signal<BoardLayout>(BOARD_LAYOUTS.find(l => l.id === readRaw(localStore(), BOARD_LAYOUT_KEY))?.id ?? 'beside');

  /** Was in dieses Fenster passt; bei nur einem gibt es nichts zu wählen. */
  readonly available = computed(() => BOARD_LAYOUTS.filter(l => l.id === 'beside' || (l.id === 'below' ? this.wide() : this.veryWide())));
  /** Passt das gewählte nicht, gilt die Vorgabe; die Wahl bleibt gemerkt. */
  readonly layout = computed<BoardLayout>(() => this.available().some(l => l.id === this.wanted()) ? this.wanted() : 'beside');

  choose(layout: BoardLayout): void {
    this.wanted.set(layout);
    writeRaw(localStore(), BOARD_LAYOUT_KEY, layout);
  }
}
