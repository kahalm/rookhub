import { DOCUMENT, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, Signal, TemplateRef, Type, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { BoardLayoutMenuComponent } from '../board-layout/board-layout-menu.component';
import { BoardLayoutService } from '../board-layout/board-layout.service';
import { BottomTab, BottomTabsComponent } from '../bottom-tabs/bottom-tabs.component';
import { SanPipe } from '../chess/san.pipe';
import { EngineToggleComponent } from '../engine-toggle/engine-toggle.component';
import { HeightHandleComponent } from '../height-handle/height-handle.component';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { isBoardHotkey } from '../keyboard.util';
import { ShortcutKeyPipe } from '../shortcuts/shortcut-key.pipe';
import { ShortcutService } from '../shortcuts/shortcut.service';
import { available, shortcutOf } from '../shortcuts/shortcuts';
import { PHONE_QUERY, mediaSignal } from '../layout/wide-media';
import { BoardTapComponent } from '../move-nav/board-tap.component';
import { MoveNavComponent } from '../move-nav/move-nav.component';
import type { BoardBadge } from '../pgn-viewer/board-badge';
import { BoardArrow, ChessBoardComponent } from '../pgn-viewer/chess-board.component';
import type { MoveTaker } from './own-moves.component';
import { ReadingCommentComponent } from './reading-comment.component';
import { ReadingCursor } from './reading-cursor';
import { readingKey, readingShortcuts } from './reading-keys';
import { ReadingMovesComponent } from './reading-moves.component';
import { CommentSplitter, moveLabel } from './reading.util';
import { NoteLineComponent } from './note-line.component';
import { VariationBoardComponent, VariationStep } from './variation-board.component';

/** `1` = Kommentare stehen im Text der Notation, sonst neben dem Brett. */
export const READING_IN_TEXT_KEY = 'rh.reading.commentsInText';
/** Hängt am `body`, solange die Ansicht am Handy den festen Rahmen hat (Regeln in `styles.scss`). */
export const READING_FRAME = 'reading-frame-mode';

/** Engine zur Ansicht, kommt von `appReadingEngine` (features/games): `shared/` kennt sie nicht. */
export interface ReadingEngine {
  on: Signal<boolean>; toggle(): void; arrows(): readonly BoardArrow[];
  /** Fenster mit Linien und Fehlergefahr. */
  panel: Type<unknown>; injector: Injector;
}

export type SecondBoard = 'beside' | 'pair' | null;
export type ReadingTab = 'comment' | 'moves' | 'more';
const TABS: readonly BottomTab<ReadingTab>[] = [
  { id: 'comment', icon: 'chat', label: 'pgnViewer.tabs.comment' },
  { id: 'moves', icon: 'format_list_numbered', label: 'pgnViewer.tabs.moves' },
];
const MORE: BottomTab<ReadingTab> = { id: 'more', icon: 'more_horiz', label: 'pgnViewer.tabs.more' };

/**
 * Eine Partie oder Linie lesen (DESIGN 8.1 „Leseansicht“): Brett mit Zugleiste, daneben der Kommentar zum Zug auf dem Brett und die
 * Notation. Am Handy ein fester Rahmen mit Reitern. Blättern, Varianten und Pfeiltasten gehören dem {@link ReadingCursor} der Seite.
 */
@Component({
  selector: 'app-reading-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgComponentOutlet, NgTemplateOutlet, EngineToggleComponent, MatButtonModule, MatIconModule, TranslatePipe, SanPipe, IconLabelDirective, ChessBoardComponent, BoardTapComponent, MoveNavComponent,
    BottomTabsComponent, ReadingCommentComponent, ReadingMovesComponent, VariationBoardComponent, NoteLineComponent, HeightHandleComponent, BoardLayoutMenuComponent, ShortcutKeyPipe,
  ],
  host: { '[class.phone]': 'phone()', '[class.flow]': 'flow()', '[class.engine-on]': '!!engine()?.on()', '[class.below]': "layout() === 'below'", '[class.columns]': "layout() === 'columns'", '(window:keydown)': 'onKeyDown($event)' },
  template: `
    @let c = cursor();
    <div class="board-col">
      @let main = apart() ? c.mainPosition() : c.position();
      <div class="boards" [class.pair]="pair()" [class.beside]="beside()">
        <div class="board-wrap">
          @if (beside()) { <span class="board-name">{{ 'boardView.main' | translate: { move: mainName() } | san:'text' }}</span> }
          <app-chess-board [fen]="main.fen" [lastMove]="main.lastMove" [flipped]="flipped()" [arrows]="apart() ? mainArrows() : arrows()" [badge]="badge()" [fullscreenMode]="pair() ? 'none' : 'board'"
                           [playable]="!!second() && !apart()" [clickToMove]="false" (userMove)="c.explore([$event.san])" />
          <app-board-tap [always]="phone()" (previous)="mainStep(-1)" (next)="mainStep(1)" />
        </div>
        @if (pair()) { <app-variation-board [view]="variation()!" (play)="c.explore([$event.san], $event.fen)" [taker]="taker()" [flipped]="flipped()" [arrows]="arrows()" (step)="onVariation($event)" (pick)="c.pick($event)" /> }
        @if (beside()) { <app-variation-board part="board" [view]="variation()!" (play)="c.explore([$event.san], $event.fen)" [flipped]="flipped()" [arrows]="apart() ? arrows() : []" /> }
      </div>
      <div class="nav">
        <div class="switches">
          @if (switches(); as more) { <ng-container [ngTemplateOutlet]="more" /> }
          @if (!phone() && !flow() && commented()) {
            <button mat-icon-button type="button" class="beside" [class.on]="!inText()" [attr.aria-pressed]="!inText()" (click)="toggleInText()"
                    [appIconLabel]="'reading.commentBeside' | translate"><mat-icon>chat_bubble_outline</mat-icon></button>
          }
          @if (taker(); as t) {
            <button mat-icon-button type="button" class="write" [disabled]="!t.canNote(apart())" (click)="t.note(apart())" [attr.aria-keyshortcuts]="'note' | shortcutKey: true"
                    [appIconLabel]="('reading.comment' | translate) + ' (' + ('note' | shortcutKey) + ')'"><mat-icon>add_comment</mat-icon></button>
          }
          @if (engine(); as e) { <app-engine-toggle shortcut="engine" [on]="e.on()" (toggled)="toggleEngine(e)" /> }
          @if (!phone() && !inDialog && !flow()) { <app-board-layout-menu /> }
        </div>
        <div class="steps">
          <app-move-nav keys [class.big]="flow()" [atStart]="c.atStart()" [atEnd]="c.atEnd()" (first)="mainStep(-1 / 0)" (previous)="mainStep(-1)" (next)="mainStep(1)" (last)="mainStep(1 / 0)" />
        </div>
      </div>
      @if (flow() && !phone() && taker(); as t) { <app-note-line [taker]="t" [line]="noteLine()" [can]="t.canNote(noteLine())" [move]="noteName()" /> }
      @if (layout() === 'below') { <ng-container [ngTemplateOutlet]="commentBox" /> }
      @if (!phone() && extras(); as more) { <div class="extras"><ng-container [ngTemplateOutlet]="more" /></div> }
    </div>
    @if (layout() === 'columns' && ((commented() && !inText()) || engine()?.on())) {
      <div class="middle"><ng-container [ngTemplateOutlet]="commentBox" /><ng-container [ngTemplateOutlet]="engineBox" /></div>
    }
    <div class="side">
      @if (head(); as top) { <div class="head"><ng-container [ngTemplateOutlet]="top" /></div> }
      @if (!flow() && c.preview()) {
        <button type="button" class="trail on" (click)="c.goTo(c.lineId(), c.index())">
          <mat-icon aria-hidden="true">arrow_back</mat-icon>
          <span><b>{{ 'book.variation.previewing' | translate }}</b>{{ 'reading.backToMove' | translate }}</span>
        </button>
      } @else if (!flow() && c.lineId() !== 0) {
        <button type="button" class="trail on" (click)="c.leave()">
          <mat-icon aria-hidden="true">arrow_back</mat-icon>
          <span><b>{{ 'reading.variation' | translate:{ move: (first(c.lineId()) | san:'text') } }}
              @if (replaced(); as other) { {{ 'reading.instead' | translate:{ move: (other | san:'text') } }} }</b>
            @if (c.line().parent) { {{ 'reading.backToVariation' | translate:{ move: (first(c.line().parent!) | san:'text') } }} }
            @else { {{ 'reading.backToMain' | translate }} }</span>
        </button>
      }
      <div class="info" #info>
        @if (layout() === 'beside') { <ng-container [ngTemplateOutlet]="commentBox" /> }
        @if (layout() !== 'columns') { <ng-container [ngTemplateOutlet]="engineBox" /> }
      </div>
      @if (!phone() && !flow() && layout() === 'beside' && ((commented() && !inText()) || engine()?.on())) { <app-height-handle [box]="info" [withEngine]="!!engine()?.on()" /> }
      @if (beside()) { <app-variation-board part="info" [view]="variation()!" [taker]="taker()" (step)="onVariation($event)" (pick)="c.pick($event)" /> }
      @if (above(); as top) { <div class="above" [class.full]="hideMoves()"><ng-container [ngTemplateOutlet]="top" /></div> }
      @if (!hideMoves() && (!phone() || shownTab() === 'moves')) {
        <div class="box moves-box rh-scroll-hint-y">
          @if (lead(); as before) { <ng-container [ngTemplateOutlet]="before" /> }
          <app-reading-moves [notes]="notes()" [note]="note()" [cursor]="c" [known]="known()" [split]="split()" [flow]="flow()" [inText]="!phone() && inText()" [single]="phone() && !flow()" />
        </div>
      }
      @if (phone() && extras(); as more) {
        <div class="box extras" [class.off]="shownTab() !== 'more'"><ng-container [ngTemplateOutlet]="more" /></div>
      }
      @if (foot(); as end) { <div class="foot"><ng-container [ngTemplateOutlet]="end" /></div> }
    </div>
    @if (phone() && tabs().length > 1) {
      <app-bottom-tabs label="pgnViewer.tabsLabel" [tabs]="tabs()" [selected]="shownTab()" (selectedChange)="tab.set($event)" />
    }
    <ng-template #commentBox>
      @if (!flow() && (phone() ? shownTab() === 'comment' : commented() && !inText())) {
        <div class="box comment-box rh-scroll-hint-y" #comment><app-reading-comment [cursor]="c" [split]="split()" /></div>
      }
    </ng-template>
    <ng-template #engineBox>
      @if (engine(); as e) {
        @if (e.on() && engineVisible()) { <div class="engine-box"><ng-container [ngComponentOutlet]="e.panel" [ngComponentOutletInjector]="e.injector" /></div> }
      }
    </ng-template>
  `,
  styles: [`
    /* --reading-board: Brettbreite, von der Seite gesetzt; --reading-phone-board: Höchstmaß am Handy, wenn der Rahmen nicht das Fenster ist. */
    :host { display: grid; grid-template-columns: var(--reading-board, 480px) minmax(0, 1fr); gap: 16px; }
    /* Weiterscroll-Schatten der Kästen: Grund ist die Seite, in einer Karte deren Fläche; ein Dialog setzt ihn selbst. */
    :host-context(mat-card) { --rh-scroll-bg: var(--mat-card-elevated-container-color, var(--mat-sys-surface-container-low)); }
    .board-col { min-width: 0; }
    .board-wrap { position: relative; }
    app-chess-board { display: block; width: 100%; }
    .nav { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; margin-top: 8px; }
    .steps { display: flex; gap: 4px; }
    .switches { display: flex; gap: 4px; }
    .extras { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
    .beside.on { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    /* So hoch wie die Brettspalte, egal wie lang der Inhalt ist; beide Kästen scrollen innen. */
    .side { display: flex; flex-direction: column; gap: var(--reading-gap, 12px); min-width: 0; height: 0; min-height: 100%; }
    .trail { flex: none; box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100%; min-height: 52px; padding: 4px 12px;
      border: 1px solid var(--mat-sys-outline-variant); border-radius: 4px; background: none; font: inherit; font-size: 0.875rem; text-align: left;
      color: var(--mat-sys-on-surface-variant); }
    .trail.on { border-color: transparent; background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); cursor: pointer; }
    .trail span { min-width: 0; }
    .trail b { display: block; font-weight: 600; }
    .trail mat-icon { flex: none; }
    .trail:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .box { box-sizing: border-box; overflow-y: auto; border: 1px solid var(--mat-sys-outline-variant); border-radius: 4px; }
    .comment-box { flex: 0 0 40%; padding: 12px 16px; }
    :host(.engine-on) .comment-box { flex-basis: 28%; }
    /* Die Leiste einer Variante steht direkt über den Zügen: Kommentar und Engine springen nicht, wenn sie kommt. */
    .trail { order: 1; }
    .moves-box { order: 2; }
    .head, .foot { flex: none; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .foot { order: 3; }
    .engine-box { flex: none; display: flex; flex-direction: column; }
    .info { display: contents; }
    /* Höhe selbst gezogen (app-height-handle): die Züge behalten mindestens 120 px. */
    @media (min-width: 900px) {
      :host(:not(.phone)) .side .info.sized { flex: 0 1 var(--info-height); display: flex; flex-direction: column; gap: 12px; min-height: 0; }
      :host(:not(.phone)) .side .info.sized > .comment-box { flex: 1 1 0; min-height: 60px; }
      :host(:not(.phone)) .side .info.sized > .engine-box { flex: 0 1 auto; min-height: 92px; }
      :host(:not(.phone)) .side .info.sized:has(> .engine-box) { min-height: 164px; }
      :host(:not(.phone)) .side .info.sized:not(:has(> .comment-box)) { flex-basis: auto; min-height: 92px; max-height: var(--info-height); }
      :host(:not(.phone)) .side:has(.info.sized) .moves-box { min-height: 120px; }
    }
    .moves-box { flex: 1 1 0; min-height: 0; padding: 8px 12px; }
    .above { order: 1; display: flex; flex-direction: column; min-width: 0; }
    .above.full { flex: 1 1 0; min-height: 0; }
    app-note-line { display: none; }
    .board-name { position: absolute; top: 0; left: 72px; right: 72px; height: 24px; font-size: 0.8125rem; line-height: 24px; text-align: center; pointer-events: none;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--mat-sys-on-surface-variant); }
    .boards { display: contents; }
    @media (max-width: 375.98px) { :host { --nav-finger: 44px; } .steps, .switches { gap: 0; } }
    @media (max-width: 359.98px) { :host { --nav-finger: 40px; } .switches { --mat-icon-button-state-layer-size: 36px; } }
    .boards.pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
    :host .boards.pair .board-wrap { width: 100%; }
    .boards.beside { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }

    /* Andere Aufteilungen (BoardLayoutService). Alles endet am unteren Fensterrand, im hohen Fenster mit dem Brett. */
    :host { --bottom: 138px; }
    :host-context(.app-fullscreen) { --bottom: 58px; }
    :host(.below) { --beside: min(var(--reading-board, 480px), max(300px, calc(100vh - var(--bottom) - 226px))); grid-template-columns: var(--beside) minmax(0, 1fr); }
    :host(.below) .comment-box, :host(.below.engine-on) .comment-box { margin-top: 8px; height: clamp(124px, calc(100vh - var(--beside) - var(--bottom) - 90px), 260px); }
    :host(.columns) { --beside: min(var(--reading-board, 480px), max(460px, 33vw)); grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); grid-template-columns: var(--beside);
      grid-template-rows: minmax(min(calc(100vh - var(--bottom)), calc(var(--beside) + 340px)), auto); }
    .middle { display: flex; flex-direction: column; gap: 12px; min-width: 0; height: 0; min-height: 100%; }
    .middle .comment-box, :host(.engine-on) .middle .comment-box { flex: 1 1 0; min-height: 120px; }
    .middle .engine-box { flex: 0 1 auto; min-height: 60px; }

    @media (max-width: 899.98px) {
      :host { grid-template-columns: minmax(0, 1fr); }
      /* Unter dem Brett bleibt der Kommentar im Bild. */
      .board-col { width: min(100%, var(--reading-board, 480px), max(300px, calc(100vh - 460px))); margin: 0 auto; }
      .side { height: auto; min-height: 0; }
      .comment-box, :host(.engine-on) .comment-box { flex: none; height: 180px; }
      .moves-box, .above.full { flex: none; max-height: 60vh; }
    }

    /* Lesetext: Kopf, Text und Fuß sind EIN Feld. */
    :host(.flow) .side { gap: 0; border: 1px solid var(--mat-sys-outline-variant); border-radius: 8px; box-sizing: border-box; overflow: hidden; }
    :host(.flow) .side .box { border-width: 1px 0 0; border-radius: 0; }
    :host(.flow) .foot { gap: 0; }
    /* Lesetext am breiten Schirm: wie die Brettansicht, Blättern mittig, dahinter die Schalter, darunter die Kommentarzeile. */
    @media (min-width: 900px) {
      :host(.flow) { gap: 20px; grid-template-columns: var(--reading-boards, var(--reading-board, 480px)) minmax(0, 1fr); }
      :host(.flow) .side { border: 0; border-radius: 0; gap: 8px; }
      :host(.flow) .side .box { border-width: 1px; border-radius: 0 0 10px 10px; }
      :host(.flow) .above { margin-bottom: -8px; }
      :host(.flow) app-note-line { display: block; margin-top: 8px; }
      :host(.flow) .write { display: none; }
      :host(.flow) .nav { display: flex; justify-content: center; gap: 12px; }
      :host(.flow) .steps { order: -1; }
    }
    @media (min-width: 600px) and (max-width: 899.98px) { :host(.flow) .moves-box { height: 180px; } }

    /* Handy: Brett, Zugleiste und Reiter stehen fest, dazwischen scrollt EIN Bereich. */
    :host(.phone) { display: flex; flex-direction: column; gap: 0; min-height: 0; }
    :host(.phone) .board-col { flex: none; width: 100%; }
    :host(.phone) .board-wrap { width: max(200px, min(100%, var(--reading-phone-board, calc(100dvh - 400px)))); margin: 0 auto; }
    :host(.phone) .nav { margin: 0; padding: 4px 0; }
    :host(.phone) .side { flex: 1 1 0; gap: 0; height: auto; min-height: 0; }
    :host(.phone) .trail, :host(.phone) .above, :host(.phone) .moves-box { order: 0; }
    :host(.phone) .trail { border: 0; border-radius: 0; }
    :host(.phone) .box { flex: 1 1 0; height: auto; min-height: 0; max-height: none; padding: 10px 14px; border: 0; border-radius: 0;
      border-top: 1px solid var(--mat-sys-outline-variant); }
    :host(.phone) .engine-box { padding: 8px 12px; border-top: 1px solid var(--mat-sys-outline-variant); }
    :host(.phone) .above.full { flex: 1 1 0; max-height: none; }
    :host(.flow.phone) .side { width: auto; margin: 0 8px 8px; }
    :host(.flow.phone) .engine-box { padding-bottom: 0; }
    :host(.phone) .extras { margin: 0; }
    :host(.phone) .extras.off { display: none; }
    :host(.phone) app-bottom-tabs { flex: none; padding-bottom: env(safe-area-inset-bottom);
      background: var(--mat-sys-surface-container); border-top: 1px solid var(--mat-sys-outline-variant); }
  `],
})
export class ReadingViewComponent {
  readonly cursor = input.required<ReadingCursor>();
  readonly flipped = input(false);
  /** Züge und Kommentare als ein Lesetext statt in zwei Feldern, auch am Handy (ohne Reiter). */
  readonly flow = input(false);
  /** Steht im Lesetext vor dem ersten Zug. */
  readonly lead = input<TemplateRef<unknown> | null>(null);
  /** Macht Züge in Kommentaren antippbar. */
  readonly split = input<CommentSplitter>(text => [{ text }]);

  /** Zeichen am Zielfeld des Zugs, z. B. aus der Auswertung. */
  readonly badge = input<BoardBadge | null>(null);
  /** Was zur Stellung noch dazugehört: breit unter dem Brett, am Handy im Reiter „Extras“. */
  readonly extras = input<TemplateRef<unknown> | null>(null);

  /** Von der Seite: Kopf und Fuß der Spalte neben dem Brett und Schalter vor den eigenen. */
  readonly head = input<TemplateRef<unknown> | null>(null);
  readonly foot = input<TemplateRef<unknown> | null>(null);
  /** Direkt über den Zügen (Reiter, Verzweigungen). */
  readonly above = input<TemplateRef<unknown> | null>(null);
  /** Ein anderer Reiter ist offen, die Seite zeigt seinen Inhalt in {@link above}. */
  readonly hideMoves = input(false);
  readonly switches = input<TemplateRef<unknown> | null>(null);

  /** Je Halbzug der Hauptlinie: schon aus anderen Linien bekannt. Diese stehen blass da, am ersten neuen beginnt die Marke. */
  readonly known = input<readonly boolean[] | null>(null);
  /** Zusatz hinter Zügen, siehe `ReadingMovesComponent`. */
  readonly notes = input<ReadonlyMap<number, unknown> | null>(null);
  readonly note = input<TemplateRef<{ $implicit: unknown }> | null>(null);

  /** Zweites Brett für Varianten, nur mit `flow`: neben dem Text oder, solange man in einer Variante ist, neben dem großen Brett. */
  readonly second = input<SecondBoard>(null);
  readonly variation = computed(() => this.second() ? this.cursor().variation(this.split()) : null);
  /** Die Variante läuft auf dem zweiten Brett, das große bleibt bei der Linie. */
  readonly apart = computed(() => !!this.variation()?.position);
  /** Zwei gleich große Bretter nebeneinander. */
  readonly beside = computed(() => this.second() === 'beside');
  readonly mainName = computed(() => { const c = this.cursor(), m = c.lines()[0].moves[c.mainIndex()]; return m ? moveLabel(m) : '–'; });
  readonly pair = computed(() => this.second() === 'pair' && this.apart());

  readonly engine = signal<ReadingEngine | null>(null);
  /** Ausprobierte Züge übernehmen und Kommentare schreiben (`injectMoveTaker` in features/repertoire); ohne = nicht möglich. */
  readonly taker = input<MoveTaker | null>(null);

  readonly phone = mediaSignal(PHONE_QUERY);
  /** Ohne einen einzigen Kommentar entfallen Kasten und Schalter; am Handy bleibt der Reiter, solange er Varianten anbietet. */
  readonly commented = computed(() => this.cursor().lines().some(l => l.intro || l.moves.some(m => m.comment)));
  readonly tabs = computed(() => this.flow() ? [] : [...(this.commented() || this.cursor().lines().length > 1 ? TABS : TABS.slice(1)), ...(this.extras() ? [MORE] : [])]);
  readonly tab = signal<ReadingTab>('comment');
  readonly shownTab = computed(() => (this.tabs().some(t => t.id === this.tab()) ? this.tab() : 'moves'));
  readonly inText = signal(readInText());
  /** Am Handy steht die Engine über den Zügen. */
  readonly engineVisible = computed(() => !this.phone() || this.shownTab() === 'moves');
  private readonly commentBox = viewChild<ElementRef<HTMLElement>>('comment');

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly layouts = inject(BoardLayoutService);
  /** Im Partiefenster (Dialog) ist die Höhe eine andere, dort bleibt es bei der Vorgabe. */
  readonly inDialog = !!inject(MatDialogRef, { optional: true });
  readonly layout = computed(() => this.phone() || this.inDialog || this.flow() ? 'beside' : this.layouts.layout());

  constructor() {
    const body = inject(DOCUMENT).body;
    effect(() => { body.classList.toggle(READING_FRAME, this.phone() && !this.host.closest('.cdk-overlay-container')); });
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => body.classList.remove(READING_FRAME));
    inject(ShortcutService).offer(this.host, () => [...readingShortcuts(this.cursor(), this.split()), ...available([!!this.engine(), 'engine'], [!!this.taker()?.canNote(this.noteLine()), 'note'])], destroyRef);
    // Ein neuer Kommentar beginnt oben, auch wenn der vorige gescrollt war.
    effect(() => {
      this.cursor().move();
      const box = this.commentBox()?.nativeElement;
      if (box) box.scrollTop = 0;
    });
  }

  mainArrows(): BoardArrow[] { return this.cursor().mainPosition().arrows as BoardArrow[]; }

  /** Schritt der Leiste unter den Brettern; ±∞ = Anfang und Ende. */
  mainStep(by: number): void {
    const c = this.cursor();
    if (Number.isFinite(by)) { if (by < 0) c.previous(); else c.next(); }
    else if (by < 0) c.first(); else c.last();
  }

  onVariation(step: VariationStep): void {
    const c = this.cursor();
    if (step === 'down') c.down(this.split()); else c[step]();
  }

  arrows(): BoardArrow[] {
    const engine = this.engine(), own = this.cursor().position().arrows as BoardArrow[];
    return engine?.on() && this.engineVisible() ? [...own, ...engine.arrows()] : own;
  }

  toggleEngine(engine: ReadingEngine): void {
    // Am Handy im Reiter „Kommentar“ ist sie nicht zu sehen: dann holt der Knopf sie her, statt sie auszuschalten.
    const hidden = !this.engineVisible();
    if (hidden) this.tab.set('moves');
    if (!(hidden && engine.on())) engine.toggle();
  }

  first(lineId: number): string { return moveLabel(this.cursor().lines()[lineId].moves[0]); }

  /** Der Zug, den die Variante ersetzt. */
  replaced(): string {
    const { parent, at } = this.cursor().line();
    const other = parent === null ? undefined : this.cursor().lines()[parent].moves[at];
    return other ? moveLabel(other) : '';
  }

  toggleInText(): void {
    this.inText.update(v => !v);
    try { localStorage.setItem(READING_IN_TEXT_KEY, this.inText() ? '1' : '0'); } catch { /* gesperrter Speicher: gilt bis zum Neuladen */ }
  }

  /** Die Taste meint den eigenen Zug auf dem zweiten Brett, sonst den der Linie. */
  noteLine(): boolean { return this.apart() && !this.cursor().own(); }

  noteName(): string { return this.noteLine() || !this.cursor().preview() ? (this.cursor().move() ? moveLabel(this.cursor().move()!) : '') : this.cursor().part()?.move ?? ''; }

  onKeyDown(event: KeyboardEvent): void {
    if (!isBoardHotkey(event, this.host)) return;
    const c = this.cursor(), engine = this.engine(), id = shortcutOf(event);
    if (id === 'engine' && engine) { event.preventDefault(); this.toggleEngine(engine); return; }
    if (id === 'note' && this.taker()?.canNote(this.noteLine())) { event.preventDefault(); this.taker()!.note(this.noteLine()); return; }
    if (id === 'out' && this.inDialog) return;
    if (readingKey(id, c, this.split())) event.preventDefault();
  }
}

function readInText(): boolean {
  try { return localStorage.getItem(READING_IN_TEXT_KEY) === '1'; } catch { return false; }
}
