import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostAttributeToken, OnInit, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { BoardLayoutMenuComponent } from '../../shared/board-layout/board-layout-menu.component';
import { BoardLayoutService } from '../../shared/board-layout/board-layout.service';
import { BOARD_FRAME_STYLES } from '../../shared/board-view/board-frame.styles';
import { BoardGripComponent } from '../../shared/board-view/board-grip.component';
import { BoardTabsComponent } from '../../shared/board-view/board-tabs.component';
import { BoardTabsState } from '../../shared/board-view/board-tabs-state';
import { BoardTapNavDirective } from '../../shared/board-view/board-tap';
import { BoardViewController, ShownPosition } from '../../shared/board-view/board-view-controller';
import { BoardArea, BoardViewService } from '../../shared/board-view/board-view.service';
import { moveName } from '../../shared/board-view/move-name';
import { MoveNavComponent } from '../../shared/move-nav/move-nav.component';
import { SecondBoardComponent } from '../../shared/board-view/second-board.component';
import { SanPipe } from '../../shared/chess/san.pipe';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { PHONE_QUERY, mediaSignal } from '../../shared/layout/wide-media';
import { BoardArrow, BoardCircle, ChessBoardComponent, UserBoardMove } from '../../shared/pgn-viewer/chess-board.component';
import { HasPresentation, PresentView, movesText, shapeArrows } from '../../shared/present/present-frame';
import { PresentService } from '../../shared/present/present.service';
import { MoveTaker, OwnMovesComponent } from '../../shared/reading/own-moves.component';
import { pathOfCursor, placeOf } from '../../shared/reading/own-moves';
import { ReadingCommentComponent } from '../../shared/reading/reading-comment.component';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import { readingKey, readingShortcuts } from '../../shared/reading/reading-keys';
import { ReadingMovesComponent } from '../../shared/reading/reading-moves.component';
import { READING_IN_TEXT_KEY } from '../../shared/reading/reading-view.component';
import { CommentSplitter, ReadingArrow, splitOwnComment } from '../../shared/reading/reading.util';
import { ShortcutKeyPipe } from '../../shared/shortcuts/shortcut-key.pipe';
import { ShortcutService } from '../../shared/shortcuts/shortcut.service';
import { ShortcutId, available, shortcutOf } from '../../shared/shortcuts/shortcuts';
import { mainline } from '../analysis/analysis-tree';
import { OpeningExplorerComponent } from '../analysis/opening-explorer.component';
import { PositionLookupTabsComponent } from '../analysis/position-lookup/position-lookup-tabs.component';
import { PositionMenuComponent } from '../analysis/position-menu.component';
import { RoomLauncherService } from '../analysis/room/room-launcher.service';
import { BoardEnginePanelComponent } from '../games/board-engine-panel.component';
import { BoardEngineService } from '../games/board-engine.service';
import { GameStudyHeadComponent } from '../games/game-study-head.component';
import { pathShown } from '../repertoire/shown-path';
import { LineNotesComponent } from './line-notes.component';
import type { LineStore } from './line-store';
import { LineStudyStore } from './line-study-store';
import { nodeOf, treeOf } from './line-tree';
import { LINE_VIEW_STYLES } from './line-view.styles';

/** Zeichnungen einer Stellung; ein Pfeil auf sein eigenes Feld ist ein Kreis. */
function drawn({ arrows }: { arrows: readonly ReadingArrow[] }): { arrows: BoardArrow[]; circles: BoardCircle[] } {
  return {
    arrows: arrows.filter(a => a.from !== a.to) as BoardArrow[],
    circles: arrows.filter(a => a.from === a.to).map(a => ({ square: a.from, brush: a.brush ?? 'green' })),
  };
}

/**
 * Eine Linie aus Repertoire oder Kurs in der gemeinsamen Brettansicht: links Brett, Knöpfe und Kommentarzeile, rechts Reiter und Züge.
 * Wo man steht, hält der {@link ReadingCursor} der Seite; wohin eigene Züge gehen, entscheidet ihre {@link LineStore}.
 */
@Component({
  selector: 'app-line-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet, MatButtonModule, MatCardModule, MatIconModule, MatMenuModule, TranslatePipe, SanPipe, IconLabelDirective, ShortcutKeyPipe, ChessBoardComponent, SecondBoardComponent,
    BoardTapNavDirective, MoveNavComponent, BoardGripComponent, BoardTabsComponent, BoardLayoutMenuComponent, ReadingMovesComponent, ReadingCommentComponent, OwnMovesComponent, BoardEnginePanelComponent,
    GameStudyHeadComponent, LineNotesComponent, OpeningExplorerComponent, PositionLookupTabsComponent, PositionMenuComponent,
  ],
  providers: [BoardEngineService],
  templateUrl: './line-view.component.html',
  styles: [BOARD_FRAME_STYLES, LINE_VIEW_STYLES],
  host: { '(window:keydown)': 'onKeyDown($event)', '(document:visibilitychange)': 'flush()', '(window:pagehide)': 'flush()' },
})
export class LineViewComponent implements HasPresentation, OnInit {
  readonly area = input.required<BoardArea>();
  readonly cursor = input.required<ReadingCursor>();
  /** Beim Linienwechsel lädt die Seite zuerst den Cursor mit `store.lines()`, dann gibt sie die neue Ablage herein. */
  readonly store = input.required<LineStore>();
  readonly title = input('');
  readonly chips = input<readonly string[]>([]);
  readonly flipped = input(false);
  /** Macht Züge in Kommentaren antippbar. */
  readonly split = input<CommentSplitter>(text => [{ text }]);
  /** Übernahme in ein Repertoire nach Wahl, solange nichts von selbst gespeichert wird. */
  readonly taker = input<MoveTaker | null>(null);
  /** Diagramme mit unmöglicher Stellung lassen sich nur ansehen. */
  readonly playable = input(true);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly translate = inject(TranslateService);
  private readonly auth = inject(AuthService);
  private readonly rooms = inject(RoomLauncherService);
  private readonly layouts = inject(BoardLayoutService);
  readonly engine = inject(BoardEngineService);
  readonly present = inject(PresentService);
  private readonly board = viewChild(ChessBoardComponent);
  private readonly notes = viewChild(LineNotesComponent);

  /** Attribut `with-lines`: die Seite bringt ihre Linienliste mit, sie bekommt einen eigenen Reiter. */
  readonly withLines = inject(new HostAttributeToken('with-lines'), { optional: true }) !== null;
  readonly tabs = this.withLines ? new BoardTabsState(['moves', 'lines', 'lookup'], 'rookhub_course_tab') : new BoardTabsState(['moves', 'lookup'], 'rookhub_line_tab');
  readonly view: BoardViewController = new BoardViewController({
    area: () => this.area(), shown: () => this.shown(), setEvals: () => undefined, dialogClosed: () => undefined,
  }, inject(BoardViewService), inject(MatDialog), this.tabs);

  readonly phone = mediaSignal(PHONE_QUERY);
  readonly coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  readonly turned = signal(false);
  /** Kommentare im Text der Zugliste; `false` = in einem eigenen Feld. */
  readonly inText = signal(readRaw(localStore(), READING_IN_TEXT_KEY) !== '0');
  readonly commented = computed(() => this.cursor().lines().some(l => l.intro || l.moves.some(m => m.comment)));
  readonly inTextShown = computed(() => this.inText() || this.phone() || !this.commented());
  readonly layout = computed(() => this.phone() || this.view.split() ? 'beside' : this.layouts.layout());

  /** Neben dem zweiten Brett bleibt das erste bei der Linie, solange man in einer Variante ist. */
  readonly apart = computed(() => this.view.split() && this.view.mode() === 'line' && this.cursor().away());
  readonly path = computed(() => { const c = this.cursor(); return c.preview() ? pathShown(c) : pathOfCursor(c); });
  /** An Zügen, die nur im Kommentar oder in einer Engine-Linie stehen, gibt es noch nichts anzumerken. */
  readonly notable = computed(() => this.playable() && (!this.cursor().preview() || !!placeOf(this.cursor().lines(), this.path())));
  readonly name = computed(() => { const c = this.cursor(); return moveName(c.position().fen, c.preview() ? this.path().at(-1) : c.move()?.san); });
  readonly mainName = computed(() => { const c = this.cursor(); return moveName(c.mainPosition().fen, c.lines()[0].moves[c.mainIndex()]?.san) || this.translate.instant('gameAnalysis.startPosition') as string; });
  readonly arrows = computed<BoardArrow[]>(() => [...drawn(this.cursor().position()).arrows, ...(this.engine.on() ? this.engine.session()?.arrows() ?? [] : [])]);
  readonly mainArrows = computed(() => drawn(this.cursor().mainPosition()).arrows);
  readonly circles = computed(() => drawn(this.apart() ? this.cursor().mainPosition() : this.cursor().position()).circles);

  constructor() {
    const destroyRef = inject(DestroyRef);
    effect(() => {
      const lines = this.store().lines();
      untracked(() => { if (this.cursor().lines() !== lines) this.show(pathOfCursor(this.cursor())); });
    });
    effect(() => {
      const on = this.engine.on(), fen = this.cursor().position().fen;
      untracked(() => { if (on) this.engine.show(fen, true); else this.engine.release(); });
    });
    inject(ShortcutService).offer(this.host, () => this.shortcuts(), destroyRef);
    destroyRef.onDestroy(() => this.engine.release());
  }

  ngOnInit(): void { this.view.open(of(false), () => undefined); }

  get loggedIn(): boolean { return this.auth.isLoggedIn; }

  /** Zug auf dem Brett. Steht er schon da, geht man nur hin; sonst wird er eine eigene Variante. */
  play(move: UserBoardMove, first = false): void {
    const c = this.cursor();
    if (first && this.apart()) c.goTo(0, c.mainIndex());
    this.playSans([move.san]);
  }

  playSans(sans: readonly string[]): void {
    const path = [...this.path(), ...sans];
    this.store().play(path);
    this.show(path);
  }

  /** Zur Zugfolge gehen; gibt es sie nicht (mehr), zu dem, was davon steht. */
  show(path: readonly string[]): void {
    const c = this.cursor(), lines = this.store().lines();
    if (c.lines() !== lines) c.lines.set(lines);
    for (let end = path.length; end >= 0; end--) {
      const place = placeOf(lines, path.slice(0, end));
      if (place) { c.goTo(place.line, place.index); return; }
    }
  }

  toLine(): void { const c = this.cursor(); c.goTo(0, c.mainIndex()); }

  flush(): void { this.notes()?.save(); this.store().flush(); }

  toggleInText(): void {
    this.inText.update(v => !v);
    writeRaw(localStore(), READING_IN_TEXT_KEY, this.inText() ? '1' : '0');
  }

  private shown(): ShownPosition {
    const { fen, lastMove } = this.cursor().position();
    return { fen, lastMove, name: this.name() || this.translate.instant('gameAnalysis.startPosition') };
  }

  secondPosition(): ShownPosition { return (this.view.mode() === 'pin' ? this.view.pinned() : null) ?? this.shown(); }

  secondTitle(): string {
    if (this.view.mode() === 'pin') return this.view.pinned()?.name ?? '';
    return this.translate.instant(this.cursor().away() ? 'boardView.line' : 'boardView.lineEmpty', { move: this.name() });
  }

  roomPossible(): boolean { return this.loggedIn && this.playable(); }

  /** Kommentare des Kurses bleiben draußen: in den Raum kommen auch Gäste. */
  openRoom(): void {
    const store = this.store(), root = treeOf(store.lines()), current = nodeOf(root, this.path()) ?? root;
    // Nur wenn der Raum am Ende dieselbe Analyse wiederfindet; eigene Züge hinter der Linie gäben ihm eine andere Kennung.
    const study = store instanceof LineStudyStore && mainline(root).length === store.base[0].moves.length;
    this.rooms.open({ title: [this.title(), ...this.chips()].filter(Boolean).join(' · ').slice(0, 120), root, current, ...(study && { study: true }) });
  }

  presentView(): PresentView | null {
    const c = this.cursor(), board = this.board(), p = c.position(), lines = c.lines();
    if (!board) return null;
    const move = this.name(), engine = this.engine.on() ? this.engine.session() : null;
    const comment = c.preview() ? null : splitOwnComment(c.move()?.comment ?? c.line().intro, text => [{ text }]).map(x => x.text).join(' ').trim();
    return {
      fen: p.fen, lastMove: p.lastMove, flipped: board.viewColor === 'black', title: this.title(), move: move || null,
      arrows: [...p.arrows.map(a => ({ from: a.from, to: a.to, color: a.brush })), ...shapeArrows(board.drawn())],
      engineArrows: engine?.arrows().map(a => ({ from: a.from, to: a.to, color: a.brush })),
      moves: movesText(lines[0].startFen, this.path()), comment, evaluation: engine?.lines()[0]?.evalText, lines: engine?.lines(), depth: engine?.depth(),
    };
  }

  shortcuts(): ShortcutId[] {
    const path = this.path();
    return [...readingShortcuts(this.cursor(), this.split()), ...available([true, 'engine', 'split', 'pin', 'tabMoves', 'tabLookup', 'customize'], [this.withLines, 'tabReview'], [this.notable() && (!!path.length || this.store().startNote), 'note'],
      [!!path.length && this.notable() && !this.store().inBase(path), 'removeLine'], [this.roomPossible(), 'room'])];
  }

  onKeyDown(event: KeyboardEvent): void {
    if (!isBoardHotkey(event, this.host)) return;
    const id = shortcutOf(event);
    if (readingKey(id, this.cursor(), this.split())) { event.preventDefault(); return; }
    // Gehalten wiederholt sich nur das Blättern.
    if (id && !event.repeat && this.shortcuts().includes(id) && this.viewShortcut(id)) event.preventDefault();
  }

  private viewShortcut(id: ShortcutId): boolean {
    switch (id) {
      case 'engine': this.engine.toggle(); return true;
      case 'split': this.view.toggleSplit(); return true;
      case 'pin': this.view.pin(); return true;
      case 'tabMoves': case 'tabReview': case 'tabLookup': return this.tabs.selectByKey(id);
      case 'customize': this.view.customize(); return true;
      case 'removeLine': this.notes()?.remove(); return true;
      case 'room': this.openRoom(); return true;
      case 'note':
        if (!this.notes()?.focus()) { this.tabs.select('moves'); setTimeout(() => this.notes()?.focus()); }
        return true;
      default: return false;
    }
  }
}
