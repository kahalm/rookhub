import { computed, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Observable, forkJoin } from 'rxjs';
import { BoardViewDialogComponent, BoardViewDialogData } from '../../shared/board-view/board-view-dialog.component';
import { BoardArea, BoardViewService, BoardViewSettings } from '../../shared/board-view/board-view.service';
import { SecondBoardMode } from '../../shared/board-view/second-board.component';
import { GAME_TABS, GAME_TAB_INFO, GameTab, GameTabsState } from './game-tabs-state';

/** Eine Stellung mit dem Zug, der zu ihr geführt hat. */
export interface ShownPosition { fen: string; lastMove?: [string, string]; name: string }

/** Ansicht einer Partie: Reiter, zweites Brett, Brettgröße und die eigenen Einstellungen dazu ({@link BoardViewService}). */
export class GameViewController {
  readonly tabs = new GameTabsState();
  readonly split = signal(false);
  readonly mode = signal<SecondBoardMode>('line');
  readonly pinned = signal<ShownPosition | null>(null);
  private readonly dragged = signal<number | null>(null);
  private evalsDefault = false;

  /** Gezogene Brettbreite; `null` = die Seite rechnet selbst. */
  readonly size = computed(() => {
    const s = this.settings.settings(this.host.area());
    return this.dragged() ?? (this.split() ? s.splitSize : s.size) ?? null;
  });

  constructor(private readonly host: { area(): BoardArea; shown(): ShownPosition; setEvals(on: boolean): void; dialogClosed(): void },
    private readonly settings: BoardViewService, private readonly dialog: MatDialog) {}

  /** Einstellungen holen und die Seite danach öffnen. `evalsDefault` = Vorgabe aus dem Profil; `ready` meldet, ob Bewertungen gezeigt werden. */
  open(evalsDefault: Observable<boolean>, ready: (evals: boolean) => void): void {
    forkJoin([evalsDefault, this.settings.load()]).subscribe(([evals]) => {
      this.evalsDefault = evals;
      const s = this.settings.settings(this.host.area());
      if (s.split) this.split.set(true);
      this.openTab(s.tab);
      ready(s.evals ?? evals);
    });
  }

  toggleSplit(): void { this.split.update(on => !on); }

  /** Die Stellung auf dem Brett festhalten; das zweite Brett zeigt sie, auch wenn es noch zu war. */
  pin(): void {
    this.pinned.set(this.host.shown());
    this.mode.set('pin');
    this.split.set(true);
  }

  setMode(mode: SecondBoardMode): void {
    if (mode === 'pin' && !this.pinned()) this.pin(); else this.mode.set(mode);
  }

  sizing(px: number): void { this.dragged.set(px); }

  sized(px: number | null): void {
    this.dragged.set(null);
    this.settings.set(this.host.area(), { [this.split() ? 'splitSize' : 'size']: px ?? undefined });
  }

  customize(): void {
    this.dialog.open<BoardViewDialogComponent, BoardViewDialogData>(BoardViewDialogComponent, {
      width: '480px', maxWidth: '94vw', autoFocus: 'dialog',
      data: {
        area: this.host.area(), defaults: { evals: this.evalsDefault, split: false }, tabs: GAME_TABS.map(id => ({ id, label: GAME_TAB_INFO[id].label })),
        changed: patch => this.apply(patch),
      },
    }).afterClosed().subscribe(() => this.host.dialogClosed());
  }

  private apply(patch: BoardViewSettings): void {
    if (patch.evals !== undefined) this.host.setEvals(patch.evals);
    if (patch.split !== undefined) this.split.set(patch.split);
    this.openTab(patch.tab);
  }

  private openTab(tab: string | undefined): void {
    if (GAME_TABS.includes(tab as GameTab)) this.tabs.open(tab as GameTab);
  }
}
