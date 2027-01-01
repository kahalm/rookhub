import { signal } from '@angular/core';
import { injectOptional } from '../../core/inject-optional';
import { BoardTab, BoardTabsState } from '../../shared/board-view/board-tabs-state';
import { BoardViewService } from '../../shared/board-view/board-view.service';

const FREE: readonly BoardTab[] = [], LOCKED: readonly BoardTab[] = ['lookup'];

/** Rahmen des Trainers wie in der Brettansicht: Reiter und gezogene Brettgröße (dieselbe wie bei den Linien im Repertoire). In einer Komponente anlegen. */
export class TrainerFrame {
  readonly tabs = new BoardTabsState(['moves', 'lookup'], 'rookhub_trainer_tab');
  private readonly view = injectOptional(BoardViewService);
  private readonly dragged = signal<number | null>(null);

  /** `two` = zwei Bretter nebeneinander; sie haben ihre eigene Größe. */
  constructor(private readonly two: () => boolean) {}

  load(): void { this.view?.load().subscribe(); }

  /** Breite EINES Bretts in px; `null` = die Seite rechnet selbst. */
  get hand(): number | null {
    const s = this.view?.settings('repertoires');
    return this.dragged() ?? (this.two() ? s?.splitSize : s?.size) ?? null;
  }
  sizing(px: number): void { this.dragged.set(px); }
  sized(px: number | null): void {
    this.dragged.set(null);
    this.view?.set('repertoires', { [this.two() ? 'splitSize' : 'size']: px ?? undefined });
  }

  /** „Nachschlagen“ zeigt die Lösung: zu, solange man noch löst. */
  lock(locked: boolean): void { this.tabs.locked.set(locked ? LOCKED : FREE); }
  get lookup(): boolean { return this.tabs.active() === 'lookup'; }
}
