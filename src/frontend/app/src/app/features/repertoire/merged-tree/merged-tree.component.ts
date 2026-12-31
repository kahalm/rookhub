import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, Injector, OnInit, afterNextRender, afterRenderEffect,
  computed, effect, inject, linkedSignal, signal, untracked, viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, finalize, switchMap, timeout } from 'rxjs';
import { MergedTreeMove, MergedTreeRepertoire, MergedTreeResult, RepertoireScope, RepertoireService } from '../../../core/repertoire.service';
import { apiErrorText } from '../../../core/api-error';
import { AuthService } from '../../../core/auth.service';
import { SnackbarService } from '../../../core/snackbar.service';
import type { LeaveConfirm } from '../../../core/unsaved-changes.guard';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { isBoardHotkey } from '../../../shared/keyboard.util';
import { ShortcutId, available, shortcutOf } from '../../../shared/shortcuts/shortcuts';
import { LatestRequest } from '../../../shared/latest-request.util';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { ChessBoardComponent, UserBoardMove } from '../../../shared/pgn-viewer/chess-board.component';
import { START_FEN } from '../../../shared/pgn-viewer/pgn-parser';
import { cardDate } from '../../../shared/player-card/card-lang';
import { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { whiteToMove } from '../../../shared/chess/fen-side';
import { localizeSan } from '../../../shared/chess/keyboard-move.util';
import { spokenNotation } from '../../../shared/chess/san-notation';
import { ExplorerPosition, RepertoireExplorerService, readExplorerSettings, saveExplorerSettings } from '../repertoire-explorer.service';
import { explorerSummary } from '../explorer-rating-range';
import { openExplorerSettingsDialog } from '../explorer-settings-dialog.component';
import {
  LIST_TIMEOUT_MS, PENDING_POLL_MAX, PENDING_POLL_MS, PositionRepertoiresComponent,
} from '../position-repertoires.component';
import { normalizeFen } from '../position-filter.util';
import { canonSan, sameArrows, treeArrows } from '../repertoire-tree-arrows.util';
import { RepertoireTreeComponent, TreeMove } from '../repertoire-tree.component';
import { moveTrends } from '../move-trend.util';
import { TreePopularityService } from '../tree-popularity.service';
import { BoardEnginePanelComponent } from '../../games/board-engine-panel.component';
import { BoardLayoutMenuComponent } from '../../../shared/board-layout/board-layout-menu.component';
import { BoardLayoutService } from '../../../shared/board-layout/board-layout.service';
import { EngineToggleComponent } from '../../../shared/engine-toggle/engine-toggle.component';
import { HeightHandleComponent } from '../../../shared/height-handle/height-handle.component';
import { draftKey, draftOf, knownLength } from './draft.util';
import { StockfishService } from '../../puzzles/stockfish.service';
import { MergedTreePrefsService } from './merged-tree-prefs.service';
import { OwnLineRemovalService, OwnLinesChangedService } from './own-line-removal.service';
import { openMergedTreeSelectDialog } from './merged-tree-select-dialog.component';
import { openTrainLinesDialog } from './train-lines-dialog.component';
import { WriteTargetRef, chooseWriteTarget } from './write-target-dialog.component';
import {
  DEFAULT_SCOPE, TreeStep, isSelected, missingDatabaseMoves, movesParam, parseColor, pruneScope,
  parseOnly, replayMoves, requestKey, scopeForSelection, sortByEvaluation, sortByPopularity, TrainMode, readTrainMode, writeTrainMode,
  writesColor, displacedLast, findMove, isPending, isStart,
} from './merged-tree.util';
import { PositionCommentsComponent } from './position-comments.component';
import { TreeBottomBarComponent, TreeTab } from './tree-bottom-bar.component';
import { moveMarks } from './move-mark.util';
import { MoveNotesService, noteSigns } from './move-notes.service';
import { PositionNotesService } from './position-notes.service';
import { TreeRolesService } from './tree-roles.service';
import { TreeDisplayService } from './tree-display.service';
import { BoardEngineService } from '../../games/board-engine.service';
import { TreeEvaluationService } from './tree-evaluation.service';
import { TREE_NARROW, TreeFrameBarDirective, useTreeFrame } from './tree-frame';
import { TreeListBarComponent } from './tree-list-bar.component';
import { TreeMoveRowComponent } from './tree-move-row.component';
import { TreeOptionsComponent } from './tree-options.component';
import { TreeShareService } from './tree-share.service';
import { RepertoireShareButtonComponent } from '../share/repertoire-share-button.component';
import { TreeGameReplayComponent } from './tree-game-replay.component';
import { openTreePlayerDialog } from './tree-player-dialog.component';
import { TreePlayerGamesComponent } from './tree-player-games.component';
import { TreePlayerGamesService } from './tree-player-games.service';
import { TreePlayerRowComponent } from './tree-player-row.component';
import { PlayerRole, TreePlayer } from './tree-player.util';

/** So viele Antworten merkt sich die Seite (je Stellung, Farbe und Auswahl). */
const CACHE_MAX = 300;

/** Gespeicherte Linie, die der Baum noch nicht zeigt; `known` = so viele Halbzüge kannte er schon vorher. */
interface SavedLine { id: number; name: string; color: TrainColor; sans: readonly string[]; known: number; }

interface Answer { key: string; fen: string; color: TrainColor; result: MergedTreeResult; }

type View = 'loading' | 'error' | 'noRepertoires' | 'noneSelected' | 'noLines' | 'unknown' | 'unknownWithMoves' | 'end' | 'moves';

/**
 * Gesamtbaum `/repertoires/tree`: ein Zugbaum über alle gewählten Repertoires einer Farbe. Es zählt die STELLUNG, nicht die
 * Zugfolge — der Server schlägt jede Folgestellung im Stellungsindex nach und nennt je Zug die Herkunft.
 *
 * Der Zugpfad steht in der Adresse (`?moves=e4,c5`) und wird nur von dort gelesen; so geht Browser-Zurück einen Zug zurück.
 * Die Farbe aus der Adresse gilt beim Öffnen, danach die der Seite: sonst drehte Browser-Zurück über einen Farbwechsel
 * hinweg auch die Farbe zurück.
 *
 * Mit `?only=12` ist es der Baum eines einzelnen Repertoires (Knopf „Baum“ auf dessen Seite). Diese Auswahl gilt nur für den
 * Aufruf; die gemerkte des Gesamtbaums bleibt, wie sie ist.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-merged-tree',
  standalone: true,
  imports: [
    RouterLink, MatButtonModule, MatButtonToggleModule, MatIconModule, MatMenuModule, MatTooltipModule, TranslatePipe, HelpHintComponent, IconLabelDirective,
    LoadErrorComponent, LoadingSpinnerComponent, ChessBoardComponent, RepertoireTreeComponent, PositionRepertoiresComponent, PositionCommentsComponent,
    NgTemplateOutlet, TreeBottomBarComponent, TreeFrameBarDirective, TreeListBarComponent, TreeMoveRowComponent, TreeOptionsComponent, TreePlayerRowComponent,
    TreePlayerGamesComponent, TreeGameReplayComponent, BoardEnginePanelComponent, EngineToggleComponent, HeightHandleComponent, BoardLayoutMenuComponent,
    RepertoireShareButtonComponent,
  ],
  providers: [TreePopularityService, MergedTreePrefsService, OwnLineRemovalService, TreePlayerGamesService, TreeEvaluationService, BoardEngineService, TreeDisplayService, StockfishService, PositionNotesService, MoveNotesService, TreeRolesService, TreeShareService],
  templateUrl: './merged-tree.component.html',
  styleUrls: ['./merged-tree.component.scss'],
  host: { '[class.frame]': 'mobile()' },
})
export class MergedTreeComponent implements OnInit, LeaveConfirm {
  private readonly api = inject(RepertoireService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly confirm = inject(ConfirmService);
  readonly removal = inject(OwnLineRemovalService);
  private readonly ownLines = inject(OwnLinesChangedService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly prefs = inject(MergedTreePrefsService);
  readonly popularity = inject(TreePopularityService);
  readonly playerGames = inject(TreePlayerGamesService);
  private readonly evaluation = inject(TreeEvaluationService);
  readonly engine = inject(BoardEngineService);
  private readonly notes = inject(PositionNotesService);
  readonly moveNotes = inject(MoveNotesService);
  readonly roles = inject(TreeRolesService);
  private readonly explorer = inject(RepertoireExplorerService);
  private readonly auth = inject(AuthService);
  private readonly sources = toSignal(this.explorer.sources(), { initialValue: null });
  private readonly board = viewChild<ChessBoardComponent>('board');

  // ─── Zustand ───

  /** Farbe und Auswahl; `null`, bis der gespeicherte Stand da ist. */
  readonly scope = signal<RepertoireScope | null>(null);
  readonly steps = signal<readonly TreeStep[]>([]);
  readonly fen = computed(() => this.steps().at(-1)?.fen ?? START_FEN);
  /** Die gezeigte Antwort. Beim Laden bleibt die vorige stehen, damit der Baum nicht leer blitzt. */
  private readonly answer = signal<Answer | null>(null);
  /** Alle lesbaren Repertoires aus der jüngsten Antwort (für die Auswahl). */
  readonly repertoires = signal<readonly MergedTreeRepertoire[]>([]);
  readonly loading = signal(false);
  readonly error = signal<unknown>(null);
  readonly display = inject(TreeDisplayService);
  readonly boardFullscreen = signal(false);
  readonly share = inject(TreeShareService);

  // ─── Baum eines einzelnen Repertoires ───

  /** Das Repertoire, dessen Baum es ist; `null` = Gesamtbaum. */
  readonly origin = computed(() => this.scope()?.only?.[0] ?? null);
  readonly originName = computed(() => this.repertoires().find(r => r.id === this.origin())?.name ?? null);
  /** Teilen geht nur mit genau einem Repertoire: ein öffentlicher Link gehört zu einem. */
  readonly shareable = computed(() => {
    const ids = this.selectedIds();
    return ids.size === 1 && !this.draft() ? this.repertoires().find(r => ids.has(r.id))! : null;
  });
  readonly shareTarget = () => {
    const rep = this.shareable();
    return rep && this.share.target(rep, this.steps().map(s => s.san), this.fen(), this.scope()!.color === 'b');
  };

  // ─── Entwurf und Schreibziel ───

  /** Vom Nutzer gespielte Züge, die der Baum nicht kannte (`draftKey`). Aus der Adresse allein entsteht kein Entwurf. */
  private readonly unknown = signal<ReadonlySet<string>>(new Set());
  readonly draft = computed(() => {
    const scope = this.scope(), sans = this.steps().map(s => s.san);
    return scope ? draftOf(sans, knownLength(sans, this.unknown(), scope.color), scope.color) : null;
  });
  readonly writeTarget = computed((): MergedTreeRepertoire | null => {
    const color = this.scope()?.color;
    return (color && this.repertoires().find(r => !r.shared && writesColor(r.writeTarget, color))) || null;
  });
  /** Die Linie, die gerade geschrieben wird. */
  readonly saving = signal<SavedLine | null>(null);
  /** Gespeichert, aber der Baum kennt die Züge noch nicht. Sie sind kein Entwurf mehr. */
  private readonly awaitingIndex = signal<readonly SavedLine[]>([]);
  /** Der Baum fragt nicht mehr nach (aufgegeben oder gescheitert): darauf wartet dann auch das Speichern nicht. */
  readonly pollEnded = signal(false);
  readonly saveBusy = computed(() =>
    this.saving() !== null || (!this.pollEnded() && this.awaitingIndex().some(s => s.color === this.scope()?.color)));
  /** Der Zugpfad ist ganz gespeichert, der Baum zeigt ihn aber noch nicht. */
  readonly savedWaiting = computed(() => {
    const sans = this.steps().map(s => s.san);
    return !this.draft() && this.awaitingIndex().some(s => sans.length > s.known && this.covers(s, sans));
  });
  /** Notiz am letzten Zug des Entwurfs, für die Anzeige. */
  readonly draftNote = computed((): string | null => {
    const draft = this.draft(), note = draft && this.moveNotes.draftNote(this.scope()!.color, draft.moves);
    return note ? [note.sign, note.evaluation, note.comment].filter(Boolean).join(' ') : null;
  });
  private choosingTarget = false;

  /** Der Zug, der zur gezeigten Stellung führte, wie ihn die Antwort zur Stellung davor kennt. */
  private readonly lastMoveInTree = computed(() => {
    const scope = this.scope(), last = this.steps().at(-1);
    if (!scope || !last || this.stale() || this.draft()) return null;
    return this.removal.parentMove(requestKey(this.parentFen(), scope), last.san);
  });
  readonly canRemove = computed(() => this.lastMoveInTree()?.ownFile === true);
  /** Repertoires, deren Kurszug man hier kommentieren kann. Mit mir geteilte und Vorbereitungen nehmen nichts auf; über eine andere Zugfolge erreicht, gibt es
   *  keine Linie, an der die Notiz hinge. */
  readonly noteHomes = computed(() => {
    const move = this.canRemove() ? null : this.lastMoveInTree();
    const ids = new Set(move?.repertoires.filter(r => !r.transposition).map(r => r.id));
    return this.repertoires().filter(r => ids.has(r.id) && !r.shared && !r.prep);
  });
  /** Im Schreibziel, aber hier nicht zu entfernen, und warum: keine Linie des Ziels geht diesen Weg, oder nur hochgeladene. */
  readonly notRemovable = computed((): 'otherOrderOnly' | 'uploadedOnly' | null => {
    const move = this.lastMoveInTree(), target = this.writeTarget()?.id;
    const source = move?.ownFile ? undefined : move?.repertoires.find(r => r.id === target);
    return source ? (source.transposition ? 'otherOrderOnly' : 'uploadedOnly') : null;
  });
  private parentFen(): string { return this.steps().at(-2)?.fen ?? START_FEN; }

  private readonly key = computed(() => { const s = this.scope(); return s && requestKey(this.fen(), s); });
  /** Die Antwort gehört (noch) nicht zur Stellung auf dem Brett. */
  readonly stale = computed(() => this.error() !== null || this.answer() === null || this.answer()!.key !== this.key());

  // ─── Anzeige ───

  readonly lastMove = computed((): [string, string] | undefined => {
    const s = this.steps().at(-1);
    return s && [s.from, s.to];
  });
  readonly crumbs = computed(() => {
    const known = this.draft()?.knownUntil ?? Infinity;
    const scope = this.scope(), steps = this.steps(), sans = steps.map(s => s.san);
    this.answer();   // mit ihr füllt sich `cache`, der selbst nicht beobachtbar ist
    return sans.map((san, i) => ({ san, depth: i + 1, draft: i >= known, sign: scope ? this.signsAt(scope, steps, i, i >= known) : '' }));
  });

  /** Zeichen am Zug `i` des Zugpfads: dieselben wie in der Liste davor, auch keine, wenn die Repertoires verschieden urteilen. */
  private signsAt(scope: RepertoireScope, steps: readonly TreeStep[], i: number, draft: boolean): string {
    const path = steps.slice(0, i + 1).map(s => s.san);
    if (draft) return noteSigns(this.moveNotes.draftNote(scope.color, path));
    const listed = moveMarks(this.cache.get(requestKey(steps[i - 1]?.fen ?? START_FEN, scope))).get(canonSan(steps[i].san));
    return noteSigns(listed ?? this.moveNotes.savedNote(scope.color, path));
  }

  readonly moves = computed((): TreeMove[] => {
    const a = this.answer();
    if (!a || this.error() !== null) return [];
    const names = new Map(a.result.repertoires.map(r => [r.id, r.name]));
    const resting = new Set(this.roles.resting(a)), roleOf = (m: MergedTreeMove) => {
      const role = this.roles.roleOf(m, a);
      return role !== 'alternative' && resting.has(m) ? null : role;   // verdrängt: dafür gibt es „Auch spielen“
    };
    return a.result.moves.map(m => ({
      displaced: resting.has(m), role: roleOf(m), own: m.repertoires.some(r => !!r.ownLineCount && !a.result.repertoires.find(x => x.id === r.id)?.shared),
      san: m.san, count: m.lineCount, transposition: m.transposition, variationOnly: m.variationOnly,
      sources: m.repertoires.map(s => ({ id: s.id, name: names.get(s.id) ?? '', count: s.lineCount, transposition: s.transposition })),
    }));
  });

  /** Zugstatistik nur zur Stellung der gezeigten Liste: beide Antworten kommen unabhängig voneinander. */
  readonly shownPopularity = linkedSignal<{ answer: Answer | null; fen: string | null; position: ExplorerPosition | null }, ExplorerPosition | null>({
    source: () => ({ answer: this.answer(), fen: this.popularity.fen(), position: this.popularity.position() }),
    computation: (now, prev) => {
      if (now.answer && now.fen !== null && normalizeFen(now.fen) === normalizeFen(now.answer.fen)) return now.position;
      return prev && prev.source.answer === now.answer ? prev.value : null;
    },
  });

  /** Trend je Zug, nur zur gezeigten Statistik. */
  readonly trends = computed(() => {
    const recent = this.display.trendOn() ? this.popularity.recent() : null, shown = this.shownPopularity();
    return moveTrends(shown, recent && recent.of === shown ? recent.position : null);
  });

  /** Die Liste: die Züge der Auswahl, auf Wunsch dazu die Datenbankzüge. Nach Linien stehen die am Ende, sonst
   *  dazwischen. Verdrängte Züge stehen in jeder Reihenfolge hinter den eigenen. */
  readonly shownMoves = computed((): readonly TreeMove[] => {
    const popularity = this.shownPopularity();
    const all = [...displacedLast(this.moves()), ...this.databaseMoves()];
    switch (this.display.sort()) {
      case 'popularity': return displacedLast(sortByPopularity(all, popularity));
      case 'evaluation': return displacedLast(sortByEvaluation(all, this.evaluations(), whiteToMove(this.answer()?.fen ?? this.fen())));
      default: return all;
    }
  });

  /** Bewertung je Zug der Liste; `null` = ausgeschaltet. */
  readonly evaluations = computed(() => (this.display.evaluationOn() ? this.evaluation.evaluations() : null));

  /** Zeichen aus den Repertoires je Zug der Liste („Qc2!“). */
  readonly marks = computed(() => moveMarks(this.answer()?.result));

  private readonly databaseMoves = computed((): TreeMove[] => {
    const settings = this.popularity.settings();
    // Ohne Auswahl fehlte jeder Zug — dann sagt der Leersatz, was zu tun ist.
    if (!this.display.databaseMovesOn() || !settings || this.error() !== null || this.selectedIds().size === 0) return [];
    return missingDatabaseMoves(this.moves(), this.shownPopularity(), settings.thresholdPercent)
      .map(san => ({ san, count: 0, databaseOnly: true }));
  });

  // ─── Statistik eines Spielers ───

  /** Seine Partien stehen in der Spielervorbereitung; ohne deren Recht fehlt die Auswahl, ein gemerkter Spieler gilt nicht. */
  readonly canFilterPlayer = computed(() => this.auth.has('prep.view'));
  readonly player = computed(() => (this.canFilterPlayer() ? this.prefs.player() : null));
  /** Seine Züge oder die seiner Gegner, je nachdem, wer am Zug ist. Seine Farbe steht in der Statistik selbst: nach einem Farbwechsel
   *  gehört die gezeigte Antwort des Baums noch zur alten Farbe. */
  readonly playerText = computed((): string | null => {
    const player = this.player(), a = this.answer(), position = this.shownPopularity();
    if (!player || !a || !position) return null;
    this.translate.currentLang();
    if (this.popularity.tooDeep()) return this.translate.instant('repertoire.mergedTree.player.tooDeep');
    const key = position.total === 0 ? 'none'
      : (whiteToMove(a.fen) === (position.playerColor === 'w') ? 'by' : 'against') + (position.total === 1 ? 'One' : '');
    return this.translate.instant(`repertoire.mergedTree.player.${key}`, { name: player.name, count: position.total });
  });

  /** Satz an der Spielerzeile, wenn nur seine jüngsten Partien gezählt sind (wie auf `/prep`). */
  readonly playerLimitText = computed((): string | null => {
    const limit = this.player() && this.popularity.limit();
    if (!limit) return null;
    const lang = this.translate.currentLang() || 'en';
    return this.translate.instant('repertoire.mergedTree.player.limited',
      { loaded: limit.loaded.toLocaleString(lang), total: limit.total.toLocaleString(lang), since: cardDate(limit.since, lang) });
  });

  readonly canOpenGames = computed(() => !this.popularity.tooDeep() && (this.shownPopularity()?.total ?? 0) > 0);
  /** Die Partien des Spielers stehen anstelle der Zugliste. */
  readonly gamesShown = computed(() => this.playerGames.listOpen() && this.player() !== null);
  /** Diese Partie steht anstelle der ganzen Seite. */
  readonly openGame = computed(() => (this.gamesShown() ? this.playerGames.game() : null));
  private readonly gamesList = viewChild(TreePlayerGamesComponent);
  /** Rollstände von Fenster, Inhaltsbereich und Liste vor dem Öffnen: ausgeblendet verliert der Browser sie. */
  private beforeGame: { key: string; page: number; side: number; list: number } | null = null;

  showGame(key: string): void {
    this.beforeGame = { key, page: window.scrollY, side: this.side()?.nativeElement.scrollTop ?? 0, list: this.gamesList()?.list.scrollTop ?? 0 };
    this.playerGames.openGame(key);
  }

  private afterGame(): void {
    const before = this.beforeGame, side = this.side()?.nativeElement, list = this.gamesList();
    this.beforeGame = null;
    if (!before || !side || !list) return;
    side.scrollTop = before.side;
    list.list.scrollTop = before.list;
    list.focusGame(before.key);
    window.scrollTo(0, before.page);
  }

  choosePlayer(): void {
    openTreePlayerDialog(this.dialog, this.player()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(choice => {
      if (choice === 'everyone') this.setPlayer(null);
      else if (choice && choice.id !== this.player()?.id) this.setPlayer({ id: choice.id, name: choice.name, allYears: false, role: 'opponent' });
    });
  }

  toggleAllYears(): void {
    const player = this.player();
    if (player) this.setPlayer({ ...player, allYears: !player.allYears });
  }

  setRole(role: PlayerRole): void {
    const player = this.player();
    if (player && player.role !== role) this.setPlayer({ ...player, role });
  }

  setPlayer(player: TreePlayer | null): void {
    const scope = this.scope();
    if (!scope) return;
    // Ein gerade gewählter Spieler beginnt mit den Zügen, auch wenn die Adresse noch `games=1` trägt.
    if ((!player || !this.player()) && this.playerGames.listOpen()) this.playerGames.drop('list');
    this.prefs.player.set(player);
    if (scope.only) this.prefs.savePlayer(); else this.prefs.save(scope);
    this.loadPopularity();
  }

  private loadPopularity(): void {
    const player = this.player();
    this.popularity.load(this.fen(), player && { player, mine: this.scope()!.color, sans: this.steps().map(s => s.san) });
  }

  /** Elo und Tempo der Statistik; Meisterpartien und die Partien eines Spielers kennen beides nicht. */
  readonly statsFilter = computed((): string | null => {
    const s = this.popularity.settings();
    const lang = this.translate.currentLang();
    if (!s || s.database === 'masters' || this.player()) return null;
    const src = this.sources();
    // Quelle und Datenbank stehen schon in der Zeile darüber, der Grenzwert (letzter Teil) nur im Dialog.
    return explorerSummary(s, src, lang).slice(src?.local ? 2 : 1, -1)
      .map(part => part.map(i => String(this.translate.instant(i.key, i.params)).replace(/ /g, '\u00a0')).join(', ')).join(' · ');
  });

  /** Züge des Baums und darüber der beste Zug der Engine-Ansicht. */
  readonly arrows = computed(() => [...this.treeMoveArrows(), ...(this.engine.session()?.arrows() ?? [])], { equal: sameArrows });

  private readonly treeMoveArrows = computed(() => {
    if (this.stale() || !(this.display.arrowsOn() || this.boardFullscreen())) return [];
    const { result, color, fen } = this.answer()!;
    const resting = new Set(this.roles.resting({ result, color, fen }));   // Pfeile zeigen nur, was man selbst spielt
    const moves = result.moves.filter(m => !resting.has(m))
      .map(m => ({ san: m.san, from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), count: m.lineCount }));
    return treeArrows(moves, this.shownPopularity(), whiteToMove(this.fen()) === (this.scope()!.color === 'w'));
  }, { equal: sameArrows });

  readonly selectedIds = computed((): ReadonlySet<number> => {
    const scope = this.scope();
    const target = scope?.only ? undefined : this.writeTarget()?.id;   // das Schreibziel zählt im Gesamtbaum immer mit
    return new Set(scope ? this.repertoires().filter(r => r.id === target || isSelected(r, scope)).map(r => r.id) : []);
  });

  /** Gewählte Repertoires mit Hauptlinien durch die Stellung. Solange die neue lädt: keine. */
  readonly trainTargets = computed((): readonly MergedTreeRepertoire[] =>
    this.stale() || this.draft() ? [] : this.answer()!.result.repertoires.filter(r => r.selected && r.mainlineCount > 0));

  /** „Stellungen üben“ braucht einen Zug, der nicht nur in einer Variante steht. */
  private readonly canPractise = computed(() =>
    !this.stale() && !this.draft() && this.selectedIds().size > 0 && this.answer()!.result.moves.some(m => !m.variationOnly));

  private readonly lastTrainMode = signal(readTrainMode());

  /** Was „Ab hier trainieren“ hier anbietet, die zuletzt benutzte Art zuerst. */
  readonly trainModes = computed((): readonly TrainMode[] => {
    const order: TrainMode[] = this.lastTrainMode() === 'lines' ? ['lines', 'positions'] : ['positions', 'lines'];
    return order.filter(mode => mode === 'lines' ? this.trainTargets().length > 0 : this.canPractise());
  });

  /** Gewählte Repertoires, die der Server noch in den Stellungsindex einbaut. */
  readonly pendingCount = computed(() =>
    this.error() !== null ? 0 : this.answer()?.result.repertoires.filter(r => r.selected && r.pending).length ?? 0);

  readonly view = computed((): View | null => {
    if (this.error() !== null) return 'error';
    const a = this.answer();
    if (!a) return 'loading';
    const r = a.result;
    if (r.repertoires.length === 0) return 'noRepertoires';
    if (!r.repertoires.some(x => x.selected)) return 'noneSelected';
    if (r.moves.length > 0) return r.known ? 'moves' : 'unknownWithMoves';
    if (this.pendingCount() > 0) return null;   // noch nicht alles durchsucht: nichts behaupten
    return isStart(a.fen) ? 'noLines' : r.known ? 'end' : 'unknown';
  });

  readonly atStart = computed(() => isStart(this.fen()));
  /** Auch in der Grundstellung: dort steht, was vor dem ersten Zug geschrieben ist. */
  readonly canShowComments = computed(() => this.scope() !== null && !this.draft() && (!this.savedWaiting() || this.pollEnded()) && this.selectedIds().size > 0);
  /** Die Grundstellung steht für normale Linien nicht im Index: dort gäbe die Liste eine falsche Auskunft. */
  readonly canShowLines = computed(() => this.canShowComments() && !this.atStart());
  /** Breit: die Fußzeile des Kommentarkastens steht auch, wenn die Kommentare ausgeblendet sind. */
  readonly moveActions = computed(() => this.draft() !== null || this.savedWaiting() || this.canRemove());

  // ─── Handy ───

  /** Unter 600 px: fester Rahmen mit Reitern. */
  readonly mobile = inject(TREE_NARROW);
  readonly layouts = inject(BoardLayoutService);
  readonly tab = signal<TreeTab>('moves');
  /** Breit gibt es keine Reiter, und ein Entwurf zeigt immer die Züge. */
  readonly shownTab = computed((): TreeTab => !this.mobile() || this.draft() ? 'moves' : this.tab());
  /** Solange die Antwort zur Stellung fehlt oder unvollständig ist, behaupten „Linien“ und „Trainieren“ nichts. */
  readonly tabState = computed((): 'error' | 'loading' | 'saved' | 'pending' | null =>
    this.error() !== null ? 'error' : this.stale() ? 'loading' : this.savedWaiting() ? 'saved' : this.pendingCount() > 0 ? 'pending' : null);
  private readonly side = viewChild<ElementRef<HTMLElement>>('side');
  private readonly options = viewChild(TreeOptionsComponent);
  /** Der nächste Wechsel in die Optionen zeigt den Schalter „Spieler als“ statt des Anfangs. */
  private toPlayerRole = false;

  /** Die Statuszeile des Spielers führt zu seinem Schalter. */
  openPlayerOptions(): void {
    this.toPlayerRole = true;
    this.tab.set('options');
  }

  constructor() {
    effect(() => { const on = this.display.trendOn(); untracked(() => this.popularity.setTrend(on)); });
    effect(() => { if (!this.display.evaluationOn()) untracked(() => this.evaluation.release()); });
    useTreeFrame(this.mobile);
    // Anderer Reiter oder andere Stellung: der Inhaltsbereich beginnt wieder oben.
    afterRenderEffect(() => {
      this.shownTab();
      this.fen();
      this.gamesShown();
      const el = this.side()?.nativeElement;
      if (!el) return;
      el.scrollTop = 0;
      const row = this.options() && this.toPlayerRole ? el.querySelector<HTMLElement>('.player-role') : null;
      if (!row) return;
      this.toPlayerRole = false;
      el.scrollTop = row.getBoundingClientRect().top - el.getBoundingClientRect().top;
      // Die Klasse „checked“ setzt Material erst nach dem ersten Zeichnen.
      row.querySelectorAll<HTMLElement>('button')[untracked(this.player)?.role === 'model' ? 1 : 0]?.focus({ preventScroll: true });
    });
    effect(() => {
      const player = this.gamesShown() ? this.player() : null, scope = this.scope();
      if (player && scope) {
        const source = { player, mine: scope.color, sans: this.steps().map(s => s.san) };
        untracked(() => this.playerGames.load(source));
      }
    });
    // Die Adresse nennt eine Partie, die (noch) nicht in der Liste steht.
    effect(() => {
      this.playerGames.games();   // nach jeder Seite neu prüfen
      if (this.gamesShown() && this.playerGames.gameMissing()) untracked(() => this.playerGames.findGame());
    });
    effect(() => {
      const on = this.engine.on(), fen = this.fen();
      const visible = (this.shownTab() === 'moves' || this.boardFullscreen()) && !this.openGame();
      untracked(() => {
        // Es rechnet immer nur eine Engine: erst die eine anhalten, dann die andere starten.
        if (on) this.evaluation.setPaused(true);
        if (on) this.engine.show(fen, visible); else this.engine.release();
        if (!on) this.evaluation.setPaused(false);
      });
    });
    effect(() => {
      const show = this.display.evaluationOn() && !this.stale() && !this.gamesShown();
      const fen = show ? this.answer()!.fen : '', sans = show ? this.shownMoves().map(m => m.san) : [];
      untracked(() => this.evaluation.show(fen, sans));
    });
    // Zeichen an eigenen Zügen des Zugpfads: über einen Link geöffnet, sind die Listen davor noch nicht geladen.
    effect(() => {
      const target = this.writeTarget(), color = this.scope()?.color;
      if (!target || !color || this.stale() || !this.lastMoveInTree()?.ownFile) return;
      const scope = this.scope()!, steps = this.steps(), sans = steps.map(s => s.san);
      if (steps.every((_, i) => this.cache.has(requestKey(steps[i - 1]?.fen ?? START_FEN, scope)))) return;   // die Listen kennen die Zeichen schon
      untracked(() => this.moveNotes.loadSaved(target.id, color, sans));
    });
    let wasOpen = false;
    afterRenderEffect(() => {
      const open = this.openGame() !== null;
      if (open !== wasOpen) untracked(() => (open ? window.scrollTo(0, 0) : this.afterGame()));
      wasOpen = open;
    });
  }

  // ─── Ablauf ───

  private readonly cache = new Map<string, MergedTreeResult>();
  private readonly request = new LatestRequest();
  /** Nachschlagen einer früheren Stellung des Zugpfads (`lookup`). */
  private readonly lookupRequest = new LatestRequest();
  private polls = 0;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  /** Zugpfad der zuletzt angeforderten Adresse. Er läuft `steps` voraus, bis der Router sie gesetzt hat. */
  private target: readonly string[] = [];
  /** Der Zug kam aus der Liste: danach dorthin zurück, sonst steht der Tastaturfokus im Nichts. */
  private refocusList = false;
  private destroyed = false;

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.request.cancel(); this.lookupRequest.cancel(); this.removal.clear(); this.stopPolling();
    });
    this.roles.load();
    this.ownLines.changed.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.reload());
    const query = this.route.snapshot.queryParamMap, urlColor = parseColor(query.get('color')), only = parseOnly(query.get('only'));
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => this.onParams(p));
    this.prefs.load().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(saved => {
      const scope = saved ?? DEFAULT_SCOPE;
      this.scope.set({ ...scope, ...(urlColor && { color: urlColor }), ...(only && { only }) });
      this.refresh();
    });
  }

  private onParams(p: ParamMap): void {
    this.playerGames.onParams(p);
    const raw = p.get('moves') ?? '';
    const steps = replayMoves(raw);
    const sans = steps.map(s => s.san);
    const path = movesParam(sans);
    this.target = sans;
    const before = this.scope(), only = parseOnly(p.get('only'));
    // Ein Link in den Gesamtbaum oder in den Baum eines anderen Repertoires, während diese Seite offen ist.
    const other = before !== null && only?.[0] !== before.only?.[0];
    if (other) this.scope.set({ ...this.prefs.saved, color: parseColor(p.get('color')) ?? this.prefs.saved.color, ...(only && { only }) });
    if (other || path !== movesParam(this.steps().map(s => s.san))) {
      this.steps.set(steps);
      this.refresh();
    }
    // Ungültiges aus der Adresse nehmen, ebenso Farbe und Auswahl eines älteren Verlaufseintrags.
    const scope = this.scope(), stale = (key: string, now?: string) => now !== undefined && p.has(key) && p.get(key) !== now;
    if (raw !== path || stale('color', scope?.color) || stale('only', scope?.only?.join(','))) this.navigate(sans, true);
  }

  private navigate(sans: readonly string[], replaceUrl = false): void {
    this.target = sans;
    const scope = this.scope();
    this.router.navigate([], {
      relativeTo: this.route,
      // Vor dem gespeicherten Stand ist die Farbe noch offen: die aus der Adresse bleibt dann stehen.
      queryParams: { moves: movesParam(sans) || null, game: null, ...(scope && { color: scope.color, only: scope.only?.join(',') ?? null }) },
      queryParamsHandling: 'merge',
      replaceUrl,
      scroll: 'manual',   // jeder Zug ist eine Navigation, die Seite soll dabei nicht nach oben springen
    });
  }

  /** Ein Zug aus der Liste oder vom Brett. Kennt ihn der Baum nicht, wird er zum Entwurf. */
  play(san: string): void {
    this.tab.set('moves');
    if (this.stale() || this.target.length !== this.steps().length) return;   // Liste gehört zur vorigen Stellung
    this.refocusList = this.host.nativeElement.querySelector('.children-list')?.contains(document.activeElement) ?? false;
    const path = [...this.target, san];
    const saved = this.awaitingIndex().some(s => this.covers(s, path));
    if (this.canDraft() && !saved && !findMove(this.answer()!.result, san)) {
      this.mark(draftKey(this.scope()!.color, path));
    }
    this.navigate(path);
  }

  /** Züge einer Engine-Linie: der Baum geht bis zum angeklickten. Was er davon nicht kennt, wird Entwurf (`settle` sieht nach). */
  playLine(sans: readonly string[]): void {
    if (this.stale() || sans.length === 0 || this.target.length !== this.steps().length) return;
    if (sans.length === 1) { this.playOrRefuse(sans[0]); return; }
    const color = this.scope()!.color, known = findMove(this.answer()!.result, sans[0]) !== undefined;
    if (!known && !this.canDraft()) { this.refuse(sans[0]); return; }
    this.tab.set('moves');
    const path = [...this.target, ...sans];
    for (let n = this.target.length + (known ? 2 : 1); n <= path.length; n++) {
      const part = path.slice(0, n);
      if (!this.awaitingIndex().some(s => this.covers(s, part))) this.mark(draftKey(color, part));
    }
    this.navigate(path);
  }

  onBoardMove(move: UserBoardMove): void {
    if (this.stale()) { this.board()?.resync(); return; }
    const uci = move.from + move.to + (move.promotion ?? '');
    const known = this.answer()!.result.moves.find(m => m.uci === uci);
    this.playOrRefuse(known?.san ?? move.san);
  }

  private playOrRefuse(move: string): void {
    const known = findMove(this.answer()!.result, move) ?? this.databaseMoves().find(m => canonSan(m.san) === canonSan(move));
    if (known || this.canDraft()) this.play(known?.san ?? move); else this.refuse(move);
  }

  /** Unbekannte Stellung allein aus der Adresse: wo sie den Baum verlassen hat, ist offen — kein Entwurf. */
  private refuse(san: string): void {
    this.board()?.resync();
    this.snackbar.quick(this.translate.instant('repertoire.mergedTree.notHere', { san: localizeSan(san, this.translate.currentLang(), spokenNotation()) }));
  }

  /** Neue Züge zählen ab einer bekannten Stellung oder als Fortsetzung eigener neuer Züge. Solange Repertoires fehlen, ist
   *  offen, was bekannt ist: der Zug gilt als neu, bis `settle` nachsieht. */
  private canDraft(): boolean {
    return this.draft() !== null || this.savedWaiting() || this.pendingCount() > 0 || this.answer()!.result.known;
  }

  /** Gehört der ganze Pfad zu dieser gespeicherten Linie? */
  private covers(saved: SavedLine, path: readonly string[], color = this.scope()?.color): boolean {
    return saved.color === color && path.length <= saved.sans.length
      && movesParam(path) === movesParam(saved.sans.slice(0, path.length));
  }

  discardDraft(): void {
    const draft = this.draft(), scope = this.scope();
    if (!draft || !scope || this.saving()) return;
    const first = draftKey(scope.color, draft.moves.slice(0, draft.knownUntil + 1));
    this.unknown.update(set => new Set([...set].filter(k => k !== first && !k.startsWith(first + ','))));
    this.moveNotes.forget([first], true);
    this.navigate(draft.moves.slice(0, draft.knownUntil));
  }

  /** „Schreiben in“: Ziel wählen oder neu anlegen; `then` läuft mit dem gewählten Ziel weiter. */
  chooseTarget(then?: (target: WriteTargetRef) => void): void {
    const scope = this.scope();
    if (!scope || this.choosingTarget) return;
    this.choosingTarget = true;
    // Ohne takeUntilDestroyed: was gewählt ist, wird auch nach dem Verlassen der Seite gesetzt.
    chooseWriteTarget(this.api, this.dialog, this.repertoires(), scope.color, () => !this.destroyed)
      .pipe(finalize(() => this.choosingTarget = false))
      .subscribe({
        next: target => { this.changed(); if (target && !this.destroyed) then?.(target); },
        error: err => {
          this.snackbar.warn(apiErrorText(err, this.translate, 'repertoire.mergedTree.targetFailed'));
          this.changed();   // ein neu angelegtes Repertoire gibt es dann schon
        },
      });
  }

  saveDraft(target: WriteTargetRef | null = this.writeTarget()): void {
    const draft = this.draft(), color = this.scope()?.color;
    if (!draft || !color || this.saveBusy()) return;
    if (!target) {
      this.chooseTarget(chosen => { if (this.scope()?.color === color) this.saveDraft(chosen); });
      return;
    }
    this.save(target, color, draft.moves, draft.knownUntil);
  }

  setMoveRole({ san, role }: { san: string; role: 'play' | 'alternative' }): void {
    const answer = this.stale() ? null : this.answer(), move = answer && findMove(answer.result, san);
    if (move) this.roles.set(move, role, answer);
  }

  /** „Auch spielen“: den Pfad samt dem verdrängten Zug ins Schreibziel übernehmen. */
  playAlso(san: string): void {
    const target = this.writeTarget(), color = this.scope()?.color;
    if (!target || !color || this.saveBusy() || this.stale() || this.target.length !== this.steps().length) return;
    const moves = [...this.target, canonSan(san)];
    this.save(target, color, moves, moves.length);
  }

  /** Ohne `takeUntilDestroyed`: ein Abbruch beim Verlassen der Seite nähme das Speichern auf dem Server zurück. */
  private save(target: WriteTargetRef, color: TrainColor, moves: readonly string[], known: number): void {
    const line: SavedLine = { id: target.id, name: target.name, color, sans: moves, known };
    this.saving.set(line);
    const notes = this.moveNotes.forSave(color, moves);
    this.api.saveOwnLine(target.id, { moves, color, ...(notes && { notes }) })
      .pipe(finalize(() => this.saving.set(null)))
      .subscribe({
        next: ({ result }) => {
          const key = result === 'unchanged' ? 'repertoire.mergedTree.alreadyThere' : 'repertoire.mergedTree.saved';
          this.snackbar.quick(this.translate.instant(key, { name: target.name }));
          this.awaitingIndex.update(list => [...list, line]);
          const keys = moves.map((_, i) => draftKey(color, moves.slice(0, i + 1)));
          this.forget(keys);
          this.moveNotes.forget(keys);
          this.showAlso(target.id);
          this.changed();
        },
        error: err => {
          this.snackbar.warn(apiErrorText(err, this.translate, 'repertoire.mergedTree.saveFailed'));
          if ((err as { status?: number }).status === 409) this.changed();   // Ziel oder Sperre sind inzwischen andere
        },
      });
  }

  /** Im Baum eines einzelnen Repertoires zählt das Schreibziel erst mit, wenn dorthin gespeichert wurde: sonst fehlte der neue Zug. */
  private showAlso(id: number): void {
    const scope = this.scope();
    if (this.destroyed || !scope?.only || scope.only.includes(id)) return;
    this.scope.set({ ...scope, only: [...scope.only, id] });
    this.navigate(this.target, true);
  }

  /** „Aus meinem Repertoire entfernen“: den letzten Zug und alles dahinter; danach steht das Brett eine Stellung davor. */
  removeLastMove(): void {
    const target = this.writeTarget(), color = this.scope()?.color, moves = this.target;
    if (!target || !color || !this.canRemove() || moves.length !== this.steps().length) return;
    const stillThere = this.stillAt(moves);
    this.removal.remove({ targetId: target.id, name: target.name, color, moves }, stillThere, what => {
      const back = what === 'removed' && stillThere();
      this.changed();
      if (back) this.navigate(moves.slice(0, -1));
    });
  }

  /** Steht die Seite noch an dieser Stellung, mit derselben Farbe und demselben Schreibziel? */
  private stillAt(moves: readonly string[]): () => boolean {
    const path = movesParam(moves), color = this.scope()?.color, target = this.writeTarget()?.id;
    return () => !this.destroyed && this.scope()?.color === color && this.writeTarget()?.id === target && movesParam(this.target) === path;
  }

  /** „Zeichen und Kommentar“ am letzten Zug: am Entwurf für später, an einem eigenen gespeicherten Zug sofort. */
  editNote(): void {
    const draft = this.draft(), color = this.scope()?.color, target = this.writeTarget(), moves = this.target;
    if (!color || moves.length !== this.steps().length) return;
    if (draft) { if (!this.saving()) this.moveNotes.editDraft(color, draft.moves); return; }
    if (target && this.canRemove()) this.moveNotes.editSaved(target.id, color, moves, this.stillAt(moves), () => this.changed());
  }

  /** Dasselbe an einem Zug des Kurses; die Notiz kommt in die Ergänzungen von `repertoireId`. */
  editCourseNote(repertoireId: number): void {
    const color = this.scope()?.color, moves = this.target;
    if (color && moves.length === this.steps().length) this.moveNotes.editSaved(repertoireId, color, moves, this.stillAt(moves), () => this.changed(), true);
  }

  /** Farben mit ungespeicherten Zügen auf dem Zugpfad. */
  private draftColors(): TrainColor[] {
    const sans = this.steps().map(s => s.san);
    return (['w', 'b'] as const).filter(color => knownLength(sans, this.unknown(), color) < sans.length);
  }

  /** Vor dem Verlassen fragen, solange ein Entwurf offen ist (`unsavedChangesGuard`). Was gerade geschrieben wird, übersteht
   *  das Verlassen; einen Fehler meldet die Snackbar. */
  canLeave(): boolean | Observable<boolean> {
    const saving = this.saving(), sans = this.steps().map(s => s.san);
    return this.draftColors().every(color => saving && this.covers(saving, sans, color)) || this.confirm.ask('repertoire.mergedTree.leaveAsk', undefined,
      { confirm: this.translate.instant('repertoire.mergedTree.discard') });
  }

  /** Neu laden oder Tab schließen: der Browser fragt mit seinem eigenen Text. Das bräche auch ein laufendes Speichern ab. */
  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(e: BeforeUnloadEvent): void {
    if (this.draftColors().length === 0) return;
    e.preventDefault();
    e.returnValue = true;   // ältere Browser fragen nur so
  }

  back(): void {
    this.tab.set('moves');
    if (this.target.length > 0) this.navigate(this.target.slice(0, -1));
  }

  goTo(depth: number): void {
    this.tab.set('moves');
    if (depth < this.target.length) this.navigate(this.target.slice(0, depth));
  }

  shortcuts(): ShortcutId[] { return available([!this.openGame() && this.target.length > 0, 'previous']); }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (shortcutOf(event) !== 'previous' || this.openGame() || !isBoardHotkey(event) || this.target.length === 0) return;
    event.preventDefault();
    this.back();
  }

  /** ⚙: dieselbe Auswahl wie Lochfinder, Trainer und Analysebrett (je Gerät). */
  chooseStatistics(): void {
    this.explorer.effectiveSettings().pipe(
      switchMap(settings => openExplorerSettingsDialog(this.dialog, { settings, sources: this.sources() })),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(next => {
      if (!next || JSON.stringify(next) === JSON.stringify(readExplorerSettings())) return;
      saveExplorerSettings(next);
      this.loadPopularity();
    });
  }

  setColor(color: TrainColor): void {
    const scope = this.scope();
    if (!scope || scope.color === color) return;
    this.changeScope({ ...scope, color });
    this.navigate(this.target, true);
  }

  chooseRepertoires(): void {
    const all = this.repertoires(), origin = this.origin(), writeTarget = this.writeTarget()?.id;
    openMergedTreeSelectDialog(this.dialog, { repertoires: all, selected: this.selectedIds(), writeTarget,
      fixed: origin ?? writeTarget, ...(origin !== null && { hintKey: 'repertoire.mergedTree.only.chooseHint' }) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(selected => {
        const scope = this.scope();
        if (!selected || !scope) return;
        if (origin === null) { this.changeScope(scopeForSelection(all, selected, scope.color)); return; }
        this.changeScope({ ...scope, only: [origin, ...[...selected].filter(id => id !== origin)] });
        this.navigate(this.target, true);
      });
  }

  train(mode: TrainMode): void {
    this.lastTrainMode.set(mode);
    writeTrainMode(mode);
    if (mode === 'lines') this.repeatLines(); else this.practisePositions();
  }

  /** „Stellungen üben“: ab dieser Stellung quer durch die Auswahl. */
  private practisePositions(): void {
    if (this.target.length !== this.steps().length) return;
    const moves = movesParam(this.steps().map(s => s.san)) || null;
    this.router.navigate(['/repertoires/tree/train'], { queryParams: { moves, color: this.scope()!.color, ...this.onlyQuery() } });
  }

  /** „Linien wiederholen“: der Trainer mit den Linien durch diese Stellung; bei mehreren Repertoires wählt man das erste. */
  repeatLines(): void {
    const targets = this.trainTargets();
    if (targets.length === 0 || this.target.length !== this.steps().length) return;
    const position = this.fen(), color = this.scope()!.color, moves = movesParam(this.steps().map(s => s.san)) || null;
    const start = (id: number) => {
      const next = targets.filter(r => r.id !== id).map(r => r.id).join(',') || null;
      this.router.navigate(['/repertoires', id, 'train'], { queryParams: { position, color, next, moves, ...this.onlyQuery() } });
    };
    if (targets.length === 1) { start(targets[0].id); return; }
    openTrainLinesDialog(this.dialog, targets).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(id => { if (id !== null) start(id); });
  }

  /** Damit der Weg zurück wieder in diesen Baum führt. */
  private onlyQuery(): { only?: string } { const only = this.scope()?.only; return only ? { only: only.join(',') } : {}; }

  private changeScope(scope: RepertoireScope): void {
    // Ohne Liste (noch keine Antwort) ist nicht bekannt, welche Ids es gibt — dann nichts herausnehmen.
    const next = this.repertoires().length > 0 ? pruneScope(scope, this.repertoires()) : scope;
    this.scope.set(next);
    if (!next.only) this.prefs.save(next);
    this.refresh();
  }

  retry(): void { this.refresh(); }

  // ─── Laden ───

  /** Diese Seite hat geschrieben. Ist sie schon verlassen („Rückgängig“ geht auch dann noch), lädt eine neu geöffnete nach. */
  private changed(): void {
    if (this.destroyed) this.ownLines.changed.next(); else this.reload();
  }

  /** Schreibziel oder eigene Linien haben sich geändert: alle gemerkten Antworten sind überholt. */
  reload(): void {
    this.cache.clear();
    this.notes.clear();
    this.moveNotes.clearSaved();
    this.removal.clear();
    this.roles.load();
    this.share.clear();
    this.scope.update(s => s && { ...s });   // „Linien dieser Stellung“ sucht bei neuem Objekt neu
    this.refresh();
  }

  /** Wem der letzte Zug gehört: danach richten sich „Entfernen“ und „Zeichen und Kommentar“. Meist schon gemerkt, über einen Link eine Anfrage. */
  private loadParent(): void {
    const scope = this.scope(), fen = this.parentFen();
    if (!scope || this.steps().length === 0) return;
    const key = requestKey(fen, scope);
    this.removal.loadParent(key, this.cache.get(key), () => this.api.mergedTree(fen, scope).pipe(timeout(LIST_TIMEOUT_MS)));
  }

  private mark(key: string): void { this.unknown.update(set => new Set(set).add(key)); }

  /** Diese Züge sind kein Entwurf mehr. */
  private forget(keys: readonly string[]): void {
    if (keys.some(k => this.unknown().has(k))) this.unknown.update(set => new Set([...set].filter(k => !keys.includes(k))));
  }

  /**
   * Gespeicherte Linien und Entwürfe beider Farben mit dem Baum abgleichen, je Durchgang eine Stellung. Die gezeigte Antwort nennt nur
   * Züge, die von ihr WEGführen; ob ein Zug des Pfads bekannt ist, sagt erst die Antwort zur Stellung davor.
   */
  private settle(): void {
    if (this.stale()) return;
    const { result, color } = this.answer()!;
    const saved = this.awaitingIndex().find(s => s.color === color && !isPending(result, s.id));
    if (saved) {
      this.lookup(color, replayMoves(movesParam(saved.sans)).at(-2)?.fen ?? START_FEN, before => {
        if (isPending(before, saved.id)) { this.pollLater(); return; }
        this.awaitingIndex.update(list => list.filter(s => s !== saved));
        const move = findMove(before, saved.sans.at(-1)!);
        // `own` gilt nur für das jetzige Schreibziel; ist es inzwischen ein anderes, zählt die Herkunft.
        if (!(this.writeTarget()?.id === saved.id ? move?.own : move?.repertoires.some(r => r.id === saved.id))) {
          this.snackbar.warn(this.translate.instant('repertoire.mergedTree.savedNotShown', { name: saved.name }));
        }
        this.settle();
      });
      return;
    }
    if (!this.draft()) this.loadParent();
    if (this.pendingCount() === 0) this.settleDraft(color, () => this.settleDraft(color === 'w' ? 'b' : 'w'));
  }

  /** Den Beginn des Entwurfs auf den ersten Zug legen, den der Baum nicht kennt. `done` = er stimmt schon. */
  private settleDraft(color: TrainColor, done?: () => void): void {
    const sans = this.steps().map(s => s.san), start = knownLength(sans, this.unknown(), color);
    if (start === sans.length) { done?.(); return; }
    const key = (length: number) => draftKey(color, sans.slice(0, length));
    /** Fragt die Stellung vor dem Zug `i`; `use` erfährt, ob der Baum ihn dort kennt. */
    const ask = (i: number, use: (known: boolean, before: MergedTreeResult) => void) =>
      this.lookup(color, this.steps()[i - 1]?.fen ?? START_FEN, before => {
        const known = !!findMove(before, sans[i]);
        if (!known && before.repertoires.some(r => r.selected && r.pending)) this.pollLater(); else use(known, before);
      });
    ask(start, (known, before) => {
      if (known) { this.forget([key(start + 1)]); this.settle(); return; }
      if (start === 0 || before.known) { done?.(); return; }
      // Der Entwurf begann auf einer Stellung aus der Adresse, die selbst unbekannt ist.
      ask(start - 1, knownBefore => {
        if (knownBefore) { done?.(); return; }
        this.mark(key(start));
        this.settle();
      });
    });
  }

  /** Antwort zu einer anderen Stellung mit der jetzigen Auswahl. Scheitert das, wird wie bei fehlendem Index nachgefragt. */
  private lookup(color: TrainColor, fen: string, use: (result: MergedTreeResult) => void): void {
    const scope = { ...this.scope()!, color }, key = requestKey(fen, scope), hit = this.cache.get(key);
    if (hit) { use(hit); return; }
    this.lookupRequest.run(this.api.mergedTree(fen, scope).pipe(timeout(LIST_TIMEOUT_MS)), {
      next: result => { this.remember(key, result); use(result); },
      error: () => this.pollLater(),
    });
  }

  /** Nur Vollständiges merken. */
  private remember(key: string, result: MergedTreeResult): void {
    if (result.repertoires.some(r => r.selected && r.pending)) return;
    this.cache.set(key, result);
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
  }

  /** Stellung, Farbe oder Auswahl haben sich geändert. */
  private refresh(): void {
    if (!this.scope()) return;
    this.stopPolling();
    this.polls = 0;
    this.pollEnded.set(false);
    this.loadPopularity();
    this.fetch();
  }

  /** `quiet` = Nachfrage wegen Repertoires im Index-Aufbau: der Baum bleibt stehen, kein Ladebalken. */
  private fetch(quiet = false): void {
    const key = this.key()!, fen = this.fen(), color = this.scope()!.color;
    this.request.cancel();
    this.lookupRequest.cancel();
    const hit = this.cache.get(key);
    if (hit) { this.show({ key, fen, color, result: hit }); return; }
    if (!quiet) { this.loading.set(true); this.error.set(null); }
    this.request.run(this.api.mergedTree(fen, this.scope()!).pipe(timeout(LIST_TIMEOUT_MS)), {
      next: result => this.show({ key, fen, color, result }),
      error: err => {
        if (quiet) { this.pollLater(); return; }
        this.loading.set(false);
        this.error.set(err ?? true);
        this.pollEnded.set(true);
      },
    });
  }

  private show(answer: Answer): void {
    this.loading.set(false);
    this.error.set(null);
    this.answer.set(answer);
    this.repertoires.set(answer.result.repertoires);
    this.remember(answer.key, answer.result);
    const sans = this.steps().map(s => s.san);
    this.forget(answer.result.moves.map(m => draftKey(answer.color, [...sans, m.san])));
    if (this.pendingCount() > 0) this.pollLater();
    this.settle();
    if (this.refocusList) this.focusList();
  }

  private pollLater(): void {
    if (this.pollTimer) return;
    if (this.polls >= PENDING_POLL_MAX) { this.pollEnded.set(true); return; }
    this.polls++;
    this.pollTimer = setTimeout(() => { this.pollTimer = null; this.fetch(true); }, PENDING_POLL_MS);
  }

  private stopPolling(): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  private focusList(): void {
    this.refocusList = false;
    // Erst nach dem Zeichnen: focus() stößt über den FocusMonitor selbst ein Zeichnen an (sonst NG0101).
    afterNextRender(() => queueMicrotask(() => {
      if (document.activeElement !== document.body) return;   // steht noch auf einem Zug, oder jemand hat weitergeklickt
      const host = this.host.nativeElement;
      // Nacheinander: in EINER Abfrage gewänne „Zurück“, es steht im Dokument vor der Liste.
      (host.querySelector<HTMLElement>('.child-item') ?? host.querySelector<HTMLElement>('.row-back'))
        ?.focus({ preventScroll: true });
    }), { injector: this.injector });
  }
}
