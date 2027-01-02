import { leagueHubUrl } from '../../core/partner-site';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, DoCheck, ElementRef, HostListener, Injector, OnInit, afterRenderEffect, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { BoardArrow, ChessBoardComponent, UserBoardMove } from '../../shared/pgn-viewer/chess-board.component';
import { MoveListComponent, MoveListMark, scrollIntoContainer } from '../../shared/pgn-viewer/move-list.component';
import { ClockChartComponent } from '../../shared/pgn-viewer/clock-chart.component';
import { PgnViewerService } from '../../shared/pgn-viewer/pgn-viewer.service';
import { PreferencesService } from '../../core/preferences.service';
import { HandoffService } from '../../core/handoff.service';
import { AuthService } from '../../core/auth.service';
import { SnackbarService } from '../../core/snackbar.service';
import { GameAnalysisAlternative, GuessUploadStatus } from '../analysis/game-analysis.service';
import { AnalyzeGameService } from './analyze-game.service';
import { GameRoast, GamesService, SharedGame } from './games.service';
import { GameReviewComponent } from './game-review.component';
import { GameEvalsStatus } from './game-review.util';
import { DeepStored } from './deep-analysis.util';
import { MistakesTrainerComponent } from './mistakes-trainer.component';
import { ClubSummaryLinkComponent } from './summary/club-summary-link.component';
import type { ClubMistakeComparison } from './mistake-comparison.component';
import { GameTrainingController } from './game-training-controller';
import { MistakeJudgeService } from './mistake-judge.service';
import { MarkPositionButtonComponent } from '../../shared/mark-position/mark-position-button.component';
import { MarkOrigin } from '../../shared/mark-position/marked-positions.service';
import { PositionRepertoiresComponent } from '../repertoire/position-repertoires.component';
import { ExternalEngineInfo, ExternalEngineService, engineTagKey, isEngineOffline } from '../analysis/external-engine.service';
import { GameEngineController } from './game-engine-controller';
import { LiveEngineSession, LiveMove } from './live-engine-session';
import { LiveEnginePanelComponent } from './live-engine-panel.component';
import { PositionMenuComponent } from '../analysis/position-menu.component';
import { RoomLauncherService } from '../analysis/room/room-launcher.service';
import { gameRoomTitle, pgnHeaders } from '../analysis/room/room-launch';
import { BoardBadge } from './move-badge.util';
import { MatMenuModule } from '@angular/material/menu';
import { MatDialogModule } from '@angular/material/dialog';
import { GameActionsService } from './game-actions.service';
import { SimilarGamesComponent } from './similar-games.component';
import { GameRecapComponent } from './game-recap.component';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { ShortcutId, available, isFirstKey, shortcutOf } from '../../shared/shortcuts/shortcuts';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { SHARED_GAME_STYLES } from './shared-game.styles';
import { OWN_GAME_STYLES } from './own-game.styles';
import { gameSourceLabel } from './game-source';
import { gamesListQuery } from './games-list-view';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { ShareUnavailableComponent } from '../../shared/share-unavailable/share-unavailable.component';
import { MenuService } from '../../core/menu.service';
import { TrainerCommentsComponent } from './trainer-comments.component';
import { BoardGameTimeComponent } from './board-game-time.component';
import { SanPipe } from '../../shared/chess/san.pipe';
import { EngineLinePick } from './engine-line.component';
import { numberedMoves } from './engine-line.util';
import { GameStudyController } from './game-study-controller';
import { GameStudyHeadComponent } from './game-study-head.component';
import { GameStudyToolsComponent } from './game-study-tools.component';
import { LineStudyService } from '../analysis/line-study.service';
import { apiErrorText } from '../../core/api-error';
import { ShortcutKeyPipe } from '../../shared/shortcuts/shortcut-key.pipe';
import { GameStudyNotesComponent } from './game-study-notes.component';
import { GameStudyTabsComponent } from './game-study-tabs.component';
import { map } from 'rxjs';
import { GameViewController, ShownPosition } from './game-view-controller';
import { MatDialog } from '@angular/material/dialog';
import { BoardGripComponent } from '../../shared/board-view/board-grip.component';
import { BoardViewService } from '../../shared/board-view/board-view.service';
import { SecondBoardComponent } from '../../shared/board-view/second-board.component';
import { PresentView, HasPresentation, movesText, shapeArrows } from '../../shared/present/present-frame';
import { PresentService } from '../../shared/present/present.service';
import { parseCalCsl } from '../../shared/pgn-viewer/pgn-shapes';
import { moveName } from '../../shared/board-view/move-name';
import { SpokenMovesDirective } from '../../shared/chess/spoken-moves.directive';
import { formatResult } from '../../shared/format/result';
import { ConfirmJumpDirective } from '../../shared/move-nav/confirm-jump.directive';

/** Ab so viel Bewegung (px) bzw. Dauer (ms) ist eine Berührung des Bretts kein Tipp mehr, sondern Ziehen/Halten. */
const TAP_SLOP_PX = 10;
const TAP_MAX_MS = 500;

/**
 * Nachspiel-Seite einer Partie — in ZWEI Rollen, dieselbe Ansicht:
 * - <c>/g/:token</c>: die geteilte Partie, öffentlich, kein Login nötig (Route ohne <c>data.mode</c>);
 * - <c>/games/:id</c> (<c>data.mode = 'own'</c>): die eigene gespeicherte Partie aus <c>/games</c>. Bis 0.512.0
 *   öffnete die Liste dafür den PGN-Viewer-DIALOG; der Nutzer wollte eine Seite (2026-09-23) — und die gab es
 *   für den Teilen-Link längst, samt Kurve und Analysieren-Knopf. Eigenes dazu: Zurück-Pfeil, Teilen-Link.
 * Reused den PgnViewerService + chess-board/move-list aus dem PGN-Viewer.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-shared-game',
  standalone: true,
  imports: [SpokenMovesDirective, IconLabelDirective, ConfirmJumpDirective,
    CommonModule, RouterLink, MatButtonModule, MatIconModule, MatCardModule, MatProgressSpinnerModule, MatTooltipModule,
    TranslatePipe, ChessBoardComponent, MoveListComponent, ClockChartComponent, PositionRepertoiresComponent, GameReviewComponent,
    MistakesTrainerComponent, LiveEnginePanelComponent, PositionMenuComponent, MarkPositionButtonComponent, MatMenuModule, MatDialogModule,
    SimilarGamesComponent, GameRecapComponent, LoadErrorComponent, ShareUnavailableComponent, ClubSummaryLinkComponent, TrainerCommentsComponent, SanPipe, BoardGameTimeComponent,
    GameStudyHeadComponent, GameStudyToolsComponent, GameStudyNotesComponent, GameStudyTabsComponent, ShortcutKeyPipe, BoardGripComponent, SecondBoardComponent,
  ],
  providers: [PgnViewerService, GameActionsService],
  templateUrl: './shared-game.component.html',
  styles: [SHARED_GAME_STYLES, OWN_GAME_STYLES]
})
export class SharedGameComponent implements OnInit, DoCheck, HasPresentation {
  protected readonly formatResult = formatResult;
  private auth = inject(AuthService);
  private handoff = inject(HandoffService);
  /** „In die Vereins-Datenbank" (LeagueHub, Wunsch 2026-09-28): nur mit dem Recht dazu und wenn es ein LeagueHub zu diesem
   * RookHub gibt. Die Partie wird drüben geladen und läuft durch dieselbe Übersicht wie ein PGN-Upload. */
  readonly clubImport = this.auth.has('league.contribute') && !!this.handoff.leagueHubUrl;
  private router = inject(Router);
  private readonly roomLauncher = inject(RoomLauncherService);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);
  private analyzeGame = inject(AnalyzeGameService);
  private mistakeJudge = inject(MistakeJudgeService);
  private externalEngines = inject(ExternalEngineService);
  /** Aktionen an der Partie (PGN, Teilen, Löschen, Foto, Roast, Lc0) — je Seite bereitgestellt (V33, Z26). */
  private actions = inject(GameActionsService);

  game: SharedGame | null = null;
  loading = true;
  notFound = false;
  flipped = false;
  /** Mit „Brett drehen“ in der Brettzeile gedreht; gilt mit und ohne Live-Engine. */
  turned = false;
  /** Eigene Partie (`/games/:id`) statt Teilen-Link — entscheidet Datenquelle, Adressen und Kopfzeile. */
  own = false;
  /** Wege zurück zur Partienliste: in die Lasche, aus der man kam. */
  readonly listQuery = gamesListQuery();
  /** Vereinspartie aus LeagueHub (`/club-games/:id`, 0.653.0): Bewertungen aus der Hintergrund-Analyse des Vereins,
   *  kein „Partie analysieren" (die rechnet von selbst), keine Erklärungen (die gibt es dort nicht). */
  club = false;
  /** Vereinspartie, deren Zugvergleiche geladen werden (0.908.0; nicht über einen Teilen-Link). */
  clubComparisonGameId: number | null = null;
  /** LeagueHub-Teilen-Link der Vereinspartie (Wunsch 2026-11-09): Vergleiche und Zusammenfassung nur lesend. */
  clubShareToken: string | null = null;
  clubShareGameId: number | null = null;
  /** `/cg/:token`: diese eine Vereinspartie über ihren eigenen Link, nur lesend (2026-11-09). */
  clubLinkToken: string | null = null;
  /** Darf hier (Vereinspartie, angemeldet, kein Link) ein Teilen-Link erzeugt werden? Regel wie „Partie teilen" der Ligapartie. */
  canShareClub = false;
  /** Bestehender Teilen-Link dieser Vereinspartie; `null` = noch keiner. */
  readonly clubGameLink = signal<string | null>(null);
  /** Eigene Partie (0.923.0): Vergleiche und Zusammenfassung laufen über die gespeicherte Partie. */
  ownComparisonGameId: number | null = null;
  readonly comparisons = signal<ReadonlyMap<number, ClubMistakeComparison> | null>(null);
  /** Teilen-Token der eigenen Partie (für „Teilen-Link kopieren"). */
  shareToken: string | null = null;

  /** Warum die Partie fehlt (a1-rk-vereinspartie-fehler-sackgasse): `locked` = Vereinspartie ohne Mitgliedschaft (403),
   *  `missing` = gibt es nicht (4xx), `failed` = Netz/Server — dann „Erneut versuchen" statt einer stummen Karte. */
  errorKind: 'locked' | 'missing' | 'failed' = 'missing';

  get notFoundKey(): string {
    if (this.errorKind === 'locked') return 'games.clubNoAccess';
    return this.own || (this.club && this.clubLinkToken === null) ? 'games.notFound' : 'games.shared.notFound';
  }

  /** Fehler beim Laden der Partie einordnen (siehe {@link errorKind}). */
  private loadFailed(e: { status?: number } | null | undefined): void {
    const status = e?.status ?? 0;
    this.errorKind = status === 403 && this.club ? 'locked'
      : status >= 400 && status < 500 && status !== 408 && status !== 429 ? 'missing' : 'failed';
    this.notFound = true;
    this.loading = false;
  }

  /** „Erneut versuchen" nach einem Ladefehler. */
  reload(): void {
    this.loading = true;
    this.notFound = false;
    this.ngOnInit();
  }
  /** `GET …/evals` dieser Partie — anonym die Kurve des Teilenden, angemeldet ersatzweise die eigene. */
  evalsUrl: string | null = null;
  /** `GET …/similar` — ähnliche Meisterpartien (0.544.0). */
  similarUrl: string | null = null;
  private analyzeUrl = '';
  // Signale statt Felder: sie ändern sich in HTTP-Antworten und in der Ausgabe der Kind-Komponente,
  // und nur ein gelesenes Signal markiert die Ansicht zuverlässig zum Neuzeichnen (Angular 22).
  /** Läuft gerade der Aufruf „Partie analysieren"? Sperrt den Knopf gegen Doppelklick — zwei Klicks
   *  binnen Millisekunden sähe auch der Server noch nicht als dieselbe Analyse. */
  readonly analyzing = signal(false);
  /** Ob eine Engine da ist und wie viele Partien noch frei sind — nur angemeldet abgefragt (der
   *  Endpunkt braucht ein Konto); ohne Antwort bleibt der Knopf benutzbar und der Server entscheidet. */
  readonly uploadStatus = signal<GuessUploadStatus | null>(null);
  /** Stand der Kurve unter dem Brett (`none` = noch keine Analyse → Knopf anbieten). */
  readonly reviewStatus = signal<GameEvalsStatus>('none');
  private readonly review = viewChild(GameReviewComponent);
  private readonly studyTools = viewChild(GameStudyToolsComponent);
  private readonly cdr = inject(ChangeDetectorRef);
  /** Reiter, zweites Brett und eigene Einstellungen der Ansicht (eigene Partie). */
  readonly view: GameViewController = new GameViewController({
    shown: () => this.shownPosition(),
    setEvals: on => this.setEvals(on),
    dialogClosed: () => this.cdr.markForCheck(),
  }, inject(BoardViewService), inject(MatDialog));
  readonly tabs = this.view.tabs;
  /** Ausgeblendet verliert die Zugliste ihre Scroll-Stelle: beim Wiederzeigen zurück zum Zug auf dem Brett. */
  private readonly movesBack = afterRenderEffect(() => {
    if (!this.tabs.movesShown() || !this.own) return;
    const list = (this.host.nativeElement as HTMLElement).querySelector('.moves-section app-move-list');
    const active = list?.querySelector<HTMLElement>('.var-move.active') ?? list?.querySelector<HTMLElement>('.move.active');
    if (active) scrollIntoContainer(active, 'smooth', true);
  });
  private readonly studyNotes = viewChild(GameStudyNotesComponent);
  /** „Eigene Fehler nachspielen": Fehlerliste, Seite, Sitzung, Selbststart, Meldungen (Zerlegung Z26). */
  readonly trainer = new GameTrainingController({
    stopLive: () => this.stopLive(),
    stopTrainingAnalysis: () => this.stopTrainingAnalysis(),
    goToMove: index => this.service.goToMove(index),
    own: () => this.own,
    gameId: () => this.gameId,
    saveFailed: key => this.snackbar.warn(this.translate.instant(key)),
  }, inject(GamesService), this.mistakeJudge);
  /** Abfragbare Fehler beider Seiten, gemeldet vom Rückblick unter dem Brett. */
  readonly mistakes = this.trainer.mistakes;
  /** Vom Besitzer ausgeblendete Halbzüge („nicht mehr zeigen", 0.748.0) — nur bei der eigenen Partie geladen. */
  readonly dismissedPlies = this.trainer.dismissedPlies;
  /** Was der Trainer abfragt: die Fehler ohne die ausgeblendeten. */
  readonly trainable = this.trainer.trainable;
  /** Die Seite, die der Trainer abfragt — der Knopf zählt NUR sie. */
  readonly mistakeSide = this.trainer.mistakeSide;
  /** Seite aus dem geteilten Trainings-Link (`?train=white|black`, 0.740.0). */
  readonly trainSide = this.trainer.trainSide;
  readonly mistakeTotal = this.trainer.mistakeTotal;
  /** Laufendes Training „Eigene Fehler nachspielen" — `null` = die Seite zeigt die Partie. */
  readonly training = this.trainer.training;

  /** Name des Spielers einer Seite für „Fehler von … nachspielen“ (d3-rk-eigene-fehler-fremde-partie); ohne Namen
   *  „Weiß“/„Schwarz“. */
  sidePlayer(side: 'white' | 'black'): string {
    const name = (side === 'white' ? this.game?.white : this.game?.black)?.trim();
    return name && name !== '?' ? name : this.translate.instant('games.review.' + side);
  }

  analysisRunning(): boolean {
    const s = this.reviewStatus();
    return s === 'pending' || s === 'running';
  }

  private readonly injector = inject(Injector);
  /** Menüpunkt „Trainerstunden“ sichtbar → Trainerkommentare an der eigenen Partie (`app-trainer-comments`). */
  readonly trainingVideos = signal(false);
  private sansMemo: { moves: readonly { san: string }[]; sans: string[] } | null = null;
  /** SAN-Liste der Partie — gemerkt, damit die Eingabe der Kommentar-Karte nicht bei jedem Zeichnen neu entsteht. */
  gameSans(moves: readonly { san: string }[]): string[] {
    if (this.sansMemo?.moves !== moves) this.sansMemo = { moves, sans: moves.map(m => m.san) };
    return this.sansMemo.sans;
  }

  /** Id der eigenen Partie (`/games/:id`) — ohne sie wird nichts gemeldet (geteilte Ansicht). */
  gameId: number | null = null;

  toClub(): void {
    if (this.gameId) void this.handoff.jumpToLeagueHub(`verein/neu?partie=${this.gameId}`);
  }
  /** Formular-Einlesung der eigenen Partie (0.529.0) — `null` = kein Foto. */
  scanId: number | null = null;
  /** Eigene Analyse vorhanden: das ⋮ bietet „PGN mit Analyse“ an. */
  hasAnalysisTree = false;
  /** LeagueHub-Adresse für „Korrigieren" einer Vereinspartie (0.660.0); `null` außerhalb der Partner-Domains. */
  readonly leagueHub = leagueHubUrl();
  /** Pfeil für den besten Zug, geliefert vom Rückblick (Schalter dort); im Training leer. */
  readonly bestArrows = signal<BoardArrow[]>([]);
  /** Klasse des aktuellen Zugs als Symbol am Zielfeld (vom Rückblick; im Training und mit Live-Engine leer). */
  readonly moveBadge = signal<BoardBadge | null>(null);
  /** Zeichen der Auswertung hinter den Zügen der Zugliste (0.836.0) — kommen vom Rückblick, der den Schalter hält. */
  readonly moveMarks = signal<Record<number, MoveListMark>>({});

  /** Der freigegebene Roast hinter `?roast=` (0.742.0) — null ohne Parameter oder wenn nicht (mehr) freigegeben. */
  readonly sharedRoast = signal<GameRoast | null>(null);
  /** Teilen-Kennung aus der Adresse (nur `/g/:token`) — die Analyse-Leiste holt darüber die Lc0-Analyse des Besitzers. */
  publicToken: string | null = null;
  private roastId: number | null = null;

  private loadSharedRoast(token: string | null | undefined): void {
    if (!token || this.roastId == null) return;
    this.games.sharedRoast(token, this.roastId).subscribe({ next: r => this.sharedRoast.set(r), error: () => undefined });
  }

  /** Live-Engine, ihre Engine-Wahl und „Analysieren" im Training (Zerlegung Z26, siehe `GameEngineController`). */
  readonly engine: GameEngineController = new GameEngineController({
    createSession: () => this.createLiveSession(),
    currentFen: () => this.service.currentFen,
    currentMoveIndex: () => this.service.currentMoveIndex,
    training: () => this.training(),
    loggedIn: () => this.auth.isLoggedIn,
    keepLine: () => this.study.active(),
  }, this.externalEngines);
  /** Live-Engine + eigene Züge (0.525.0) — im Fehler-Training aus, dort verriete sie die Lösung. */
  readonly live = this.engine.live;
  /** „Analysieren" im Fehler-Training (0.526.2, siehe `GameEngineController.trainingAnalysis`). */
  readonly trainingAnalysis = this.engine.trainingAnalysis;
  /** Externe Engines fuer die Live-Wahl im ⋮ (0.681.0). */
  readonly liveEngines = this.engine.liveEngines;
  /** Live-Engine wirklich an — nicht nur der Träger einer angeklickten Engine-Linie (1.107.0). */
  readonly liveOn = this.engine.liveOn;
  /** Eigene Analyse: jeder Zug, jede Notiz wird im Linien-Baum der Partie gespeichert — nur an der eigenen Partie offen. */
  readonly study: GameStudyController = new GameStudyController({
    index: () => this.service.currentMoveIndex,
    goTo: i => this.service.goToMove(i),
    gameComments: () => this.service.currentGame?.comments ?? {},
    saveFailed: err => this.studySaveFailed(err),
  }, this.engine, inject(LineStudyService));
  private left = false;
  private readonly cleanUp = inject(DestroyRef).onDestroy(() => { this.left = true; this.study.destroy(); this.engine.destroy(); });

  /** Den Stand zeigt die Zugliste. Eine Meldung nur, wenn der Server den Grund nennt (zu viele Züge, Kontolimit) — oder wenn
   *  die Seite schon verlassen ist und den Stand niemand mehr sieht. */
  private studySaveFailed(err: unknown): void {
    const status = (err as { status?: number } | null)?.status ?? 0;
    if (this.left || (status >= 400 && status < 500)) this.snackbar.warn(apiErrorText(err, this.translate, 'analysis.lineStudy.saveFailed'));
  }

  /** Gespeicherte Bewertungen zeigen (Pfeil, Symbole, Kurve, „Kurz erzählt“, eigene Varianten)? An der eigenen Partie ein
   *  Schalter, der nach der Vorgabe im Profil startet; bis sie da ist aus, damit nichts aufblitzt. Sonst immer an. */
  readonly evalsShown = signal(true);
  private evalsChosen = false;

  setEvals(on: boolean): void {
    this.evalsChosen = true;
    this.evalsShown.set(on);
    this.study.setEvals(on);
  }

  reviewProgress(): { done: number; total: number } | null { return (this.analysisRunning() && this.review()?.progress()) || null; }

  goToMove(index: number): void { this.engine.leaveLineAt(index); this.service.goToMove(index); }

  /** Tab verborgen oder geschlossen: der gedrosselte Stand geht sofort hinaus. */
  @HostListener('document:visibilitychange')
  @HostListener('window:pagehide')
  flushStudy(): void { this.studyNotes()?.saveComment(); this.study.flush(); }

  /** Grobe Zeiger (Handy, Tablet): dort heißt ein Tipp aufs Brett „blättern", gezogen wird per Drag. */
  readonly coarsePointer = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  /** Beginn einer Berührung auf dem Brett — ob daraus ein Tipp wird, entscheidet das Loslassen. */
  tapStart: { x: number; y: number; t: number } | null = null;

  onBoardPointerDown(e: PointerEvent): void {
    this.tapStart = e.pointerType === 'touch' && e.isPrimary ? { x: e.clientX, y: e.clientY, t: Date.now() } : null;
  }

  /** Ein TIPP (kurz, ohne Bewegung) auf die linken bzw. rechten 40 % des Bretts = Zug zurück bzw. vor — wie vorher die
   *  Tippzonen. Alles mit Bewegung ist ein Ziehen und gehört dem Brett. Nur Touch: mit der Maus gibt es die Pfeile. */
  onBoardTap(e: PointerEvent): void {
    const s = this.tapStart;
    this.tapStart = null;
    if (!s || e.pointerType !== 'touch') return;
    if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > TAP_SLOP_PX || Date.now() - s.t > TAP_MAX_MS) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (r.width <= 0) return;
    const rel = (e.clientX - r.left) / r.width;
    if (rel < 0.4) this.navPrev();
    else if (rel > 0.6) this.navNext();
  }

  /** Zug auf dem Brett. Die Live-Engine schaltet er nie ein; läuft sie, rechnet sie mit. An der eigenen Partie wird er
   *  gespeichert, sonst ist er eine vorläufige Variante. */
  onBoardMove(move: UserBoardMove): void {
    if (this.study.active()) this.study.play(move); else this.engine.play(move);
  }
  /** Das erste Brett zeigt neben dem zweiten die Partie: ein Zug dort beginnt eine neue Variante, statt die laufende fortzusetzen. */
  onFirstBoardMove(move: UserBoardMove): void {
    if (this.splitShown() && this.view.mode() === 'line' && this.live()?.variation().length) this.backToGame();
    this.onBoardMove(move);
  }

  readonly present = inject(PresentService);
  private readonly board = viewChild(ChessBoardComponent);
  presentView(): PresentView | null {
    const board = this.board(), pgn = this.service.currentGame, g = this.game;
    if (!board || !pgn || !g) return null;
    const flipped = board.viewColor === 'black', drawn = shapeArrows(board.drawn());
    const t = this.training(), a = this.trainingAnalysis();
    if (t) {
      const m = t.current();
      return { fen: a ? a.session.fen(a.base) : t.boardFen(), lastMove: a ? a.session.lastMove() ?? a.lastMove : t.lastMove(), flipped, arrows: drawn,
        engineArrows: a?.session.arrows().map(x => ({ ...x, color: x.brush })), task: m && { key: `${this.gameId}:${m.ply}`, fen: m.fenBefore } };
    }
    const l = this.live(), line = l?.variation() ?? [], shown = this.shownPosition(), at = this.service.currentMoveIndex;
    return {
      fen: shown.fen, lastMove: shown.lastMove, flipped, title: `${g.white || '?'} – ${g.black || '?'}`, move: line.length || at >= 0 ? shown.name : null,
      arrows: [...this.noteArrows().map(x => ({ from: x.from, to: x.to, color: x.brush })), ...drawn],
      engineArrows: (l ? l.arrows() : this.evalsShown() ? this.bestArrows() : []).map(x => ({ from: x.from, to: x.to, color: x.brush })),
      moves: movesText(pgn.fens[0], [...pgn.moves.slice(0, at + 1), ...line].map(m => m.san)),
      comment: this.shownComment(),
      evaluation: this.liveOn() ? l?.lines()[0]?.evalText : this.evalsShown() && !line.length ? this.review()?.storedHere().sf?.lines[0]?.evalText : null,
    };
  }

  private noteMemo: { text: string; arrows: BoardArrow[] } = { text: '', arrows: [] };
  /** Pfeile und Kreise aus dem Kommentar zum Zug auf dem Brett; dieselbe Liste, solange er sich nicht ändert (Brett-Eingabe). */
  noteArrows(): BoardArrow[] {
    const text = this.shownComment() ?? '';
    if (this.noteMemo.text !== text) this.noteMemo = { text, arrows: parseCalCsl(text).map(s => ({ from: s.orig, to: s.dest ?? s.orig, brush: s.brush })) };
    return this.noteMemo.arrows;
  }
  private shownComment(): string | null | undefined {
    return this.study.active() ? this.study.node()?.comment : this.live()?.variation().length ? null : this.service.currentGame?.comments?.[this.service.currentMoveIndex];
  }
  private boardMemo: { note: BoardArrow[]; engine: BoardArrow[]; all: BoardArrow[] } | null = null;
  boardArrows(engine: BoardArrow[]): BoardArrow[] {
    const note = this.noteArrows(), m = this.boardMemo;
    if (m?.note === note && m.engine === engine) return m.all;
    this.boardMemo = { note, engine, all: note.length ? [...note, ...engine] : engine };
    return this.boardMemo.all;
  }

  splitShown(): boolean { return this.own && this.view.split() && !this.training(); }

  /** Die Stellung auf dem Brett, in einer Variante deren Zug. */
  private shownPosition(): ShownPosition {
    const l = this.live();
    return { fen: this.positionFen(), lastMove: l?.lastMove() ?? this.service.lastMove, name: this.positionName() };
  }

  /** „3.Bc4“ zum Zug auf dem Brett bzw. (`gameOnly`) zum Partiezug; ohne Zug die Ausgangsstellung. */
  positionName(gameOnly = false): string {
    const own = gameOnly ? undefined : this.live()?.variation().at(-1);
    return moveName(own?.fen ?? this.service.currentFen, own?.san ?? this.service.currentGame?.moves[this.service.currentMoveIndex]?.san)
      || this.translate.instant('gameAnalysis.startPosition');
  }

  secondPosition(): ShownPosition {
    return (this.view.mode() === 'pin' ? this.view.pinned() : null) ?? this.shownPosition();
  }

  secondTitle(): string {
    if (this.view.mode() === 'pin') return this.view.pinned()?.name ?? '';
    return this.translate.instant(this.live()?.variation().length ? 'boardView.line' : 'boardView.lineEmpty', { move: this.positionName() });
  }

  readonly playMove = (move: UserBoardMove) => this.onBoardMove(move);

  /** Die Linie für die Variantenzeile: eine angeklickte Engine-Linie oder vorläufige eigene Züge, solange keine Live-Leiste sie
   *  zeigt. Gespeicherte Varianten stehen in der Zugliste. */
  engineLine(): LiveEngineSession | null {
    const l = this.live();
    if (!l?.allMoves().length || l.source() === 'saved') return null;
    return l.source() === 'own' && this.liveOn() ? null : l;
  }

  /** Züge der Engine-Linie mit Zugnummer für die Zeile unter dem Brett. */
  engineLineMoves(l: LiveEngineSession): { number: string; san: string }[] {
    return numberedMoves(l.branchFen, l.allMoves());
  }

  /** Klick auf einen Zug einer Engine-Linie (Rückblick, Erklärung): auf das Brett, ← → laufen weiter. */
  showEngineLine(e: EngineLinePick & { branchBack?: number }): void {
    this.engine.showEngineLine(e.fen, e.line, e.at, e.branchBack ?? 0);
  }

  /** „Zurück zur Partie" / Esc. */
  backToGame(): void { this.engine.backToGame(); }

  /** Die Linien des Partiezugs passen nicht zu einer EIGENEN Variante — zu einer angeklickten Engine-Linie schon: sie
   *  bleiben stehen, damit man weiter klicken kann. */
  offGame(): boolean {
    const l = this.live();
    return !!l?.variation().length && l.source() !== 'engine';
  }

  /** Die Live-Leiste steht oben in der Seitenspalte (1.077.0); am PC scrollt die Spalte in sich — nach dem Einschalten
   *  an ihren Anfang, sonst läge die Leiste über dem sichtbaren Ausschnitt. */
  toggleLive(): void {
    this.engine.toggleLive();
    if (this.live()) (this.host.nativeElement as HTMLElement).querySelector('.side-section')?.scrollTo?.({ top: 0 });
  }
  private readonly host = inject(ElementRef);

  /** Eigene Engine-Instanz je Seite — als Methode, damit Tests keinen echten Stockfish starten müssen. */
  protected createLiveSession(): LiveEngineSession {
    return new LiveEngineSession(undefined, this.engine.storedDepth());
  }

  /** Die Stellung auf dem Brett — in der Nebenvariante der Live-Engine deren Ende, sonst der Partiezug. */
  positionFen(): string { return this.engine.positionFen(); }

  /** Herkunft für den „+"-Knopf (0.749.0): welche Partie — gesetzt in ngOnInit je Ansicht. */
  markSource: Partial<MarkOrigin> = {};
  private markOriginCache: { key: string; origin: MarkOrigin } | null = null;
  /** Herkunft der Stellung auf dem Brett; in einer eigenen Nebenvariante ohne Halbzug (sie steht in keiner Partie), dafür seit
   *  0.848.0 mit Abzweig und Variantenzügen — LeagueHub setzt daraus eine Sprungmarke an den Abzweig. */
  markOrigin(): MarkOrigin {
    const variation = this.live()?.variation() ?? [];
    const at = this.service.currentMoveIndex + 1 - (variation.length ? this.live()?.branchBack() ?? 0 : 0);
    const line = variation.map(m => m.uci).join(' ');
    const key = variation.length ? `v${at}:${line}` : `p${at}`;
    // Gleiches Objekt, solange sich nichts ändert — das Signal-Input des Knopfs soll nicht bei jeder Prüfung feuern.
    if (this.markOriginCache?.key !== key) this.markOriginCache = { key, origin: variation.length
      ? { ...this.markSource, context: 'analysis', ply: null, variationFromPly: at, variationUci: line }
      : { ...this.markSource, context: 'analysis', ply: at } };
    return this.markOriginCache.origin;
  }

  stopLive(): void { this.engine.stopLive(); }

  get loggedIn(): boolean { return this.auth.isLoggedIn; }

  /** Hinterlegtes der Partie-Analyse zur Stellung auf dem Brett (aus dem Rückblick). */
  readonly reviewStored = signal<DeepStored>({ sf: null, lc0: null });
  /** „Tiefe Analyse" im ⋮-Menü (0.686.0): nur angemeldet; in einer eigenen Nebenvariante gibt es nichts Hinterlegtes. */
  deepStored(): DeepStored | null {
    if (!this.loggedIn) return null;
    return this.live()?.variation()?.length ? { sf: null, lc0: null } : this.reviewStored();
  }

  loadLiveEngines(): void { this.engine.loadLiveEngines(); }

  /** Die gerade gewaehlte Live-Engine: die der laufenden Sitzung, sonst die gemerkte Wahl; `null` = Browser. */
  currentEngineId(): string | null { return this.engine.currentEngineId(); }

  engineOffline(e: ExternalEngineInfo): boolean { return isEngineOffline(e); }
  engineTag(e: ExternalEngineInfo): string | null { return engineTagKey(e); }

  /** Live-Engine waehlen (⋮ → Live-Engine), gemerkt wie am Analysebrett (siehe `GameEngineController`). */
  chooseLiveEngine(e: ExternalEngineInfo | null): void { this.engine.chooseLiveEngine(e); }

  toggleTrainingAnalysis(): void { this.engine.toggleTrainingAnalysis(); }
  /** Zug der Fehler-Erklärung geklickt (0.915.0): die Folge in die Trainings-Analyse. */
  showTrainingLine(e: { fen: string; line: LiveMove[]; at: number }): void { this.engine.showTrainingLine(e.fen, e.line, e.at); }

  stopTrainingAnalysis(): void { this.engine.stopTrainingAnalysis(); }

  /**
   * Mit der Partie abgleichen: geblättert → Nebenvariante weg, neue Stellung → rechnen (billig ohne Änderung).
   * Bleibt `ngDoCheck`: die Stellung steht im `PgnViewerService` als Feld, nicht als Signal — ein `effect`/`computed`
   * sähe das Blättern nicht.
   */
  ngDoCheck(): void { this.engine.sync(); }

  trainMistakes(): void {
    this.trainer.trainMistakes();
    this.loadComparisons();   // Vereinspartie: der Stand kann sich seit dem Öffnen geändert haben
  }

  /** Zugvergleiche zu den Fehlern einer Vereinspartie (0.908.0) — nur angemeldet über RookHub, nicht über den Teilen-Link.
   *  Auch neu, sobald der Rückblick meldet, dass alle Vergleiche fertig sind (1.138.0, `comparisonsSettled`).
   *  Still bei Fehlern: der Trainer zeigt dann einfach keinen Vergleich. */
  loadComparisons(): void {
    const id = this.clubComparisonGameId ?? this.ownComparisonGameId ?? this.clubShareGameId;
    const load = this.clubLinkToken !== null ? this.games.linkedClubComparisons(this.clubLinkToken)
      : id == null ? null
      : this.clubShareToken !== null ? this.games.sharedClubComparisons(this.clubShareToken, id)
      : this.clubComparisonGameId != null ? this.games.clubComparisons(id) : this.games.ownComparisons(id);
    load?.subscribe({
      next: list => this.comparisons.set(new Map(list.map(x => [x.ply, x]))),
      error: () => {},
    });
  }

  /** Alle ausgeblendeten Fehler dieser Partie wieder einblenden. */
  restoreDismissed(): void { this.trainer.restoreDismissed(); }

  onTrainingMove(e: UserBoardMove): void { this.trainer.onMove(e); }

  endTraining(): void { this.trainer.end(); }

  analyzeTooltip(): string {
    if (this.analysisRunning()) return 'games.review.running';
    // d4-rk-engine-hinweis-jargon: nicht der Punktepartie-Text („eingeworfene Partien“), sondern der Grund der Partieseite.
    return this.uploadStatus()?.engineAvailable === false ? 'games.analyzeNoEngine' : 'games.analyzeHint';
  }

  /** Quelle im Partiekopf — dieselbe Abbildung wie die Partieliste (b1-rk-partie-quelle-pgn: vorher stand „pgn“ roh da). */
  sourceLabel(): string {
    return gameSourceLabel(this.game?.source, this.translate);
  }

  constructor(
    public service: PgnViewerService,
    private route: ActivatedRoute,
    private games: GamesService,
    public preferences: PreferencesService,
  ) {}

  ngOnInit(): void {
    const train = this.route.snapshot.queryParamMap?.get('train');
    if (train === 'white' || train === 'black') this.trainer.startFromLink(train);
    const roast = Number(this.route.snapshot.queryParamMap?.get('roast'));
    this.roastId = Number.isInteger(roast) && roast > 0 ? roast : null;
    const mode = this.route.snapshot.data?.['mode'];
    this.own = mode === 'own';
    if (this.own && !this.evalsChosen) this.evalsShown.set(false);
    // Trainerkommentare (Trainerstunden) nur an der eigenen Partie und nur mit dem Menüpunkt; der Menü-Dienst erst hier,
    // damit Teilen-Links und Vereinspartien ihn nicht laden.
    if (this.own) this.trainingVideos.set(this.injector.get(MenuService).isVisible('training-videos'));
    this.club = mode === 'club' || mode === 'club-share' || mode === 'club-link';
    if (mode === 'club-link') {
      // Kein „+" mit der Partie als Herkunft: das schriebe an der Vereinspartie, der Link ist nur zum Lesen da.
      const token = this.route.snapshot.paramMap.get('token') || '';
      this.clubLinkToken = token;
      this.loadComparisons();
      this.evalsUrl = this.games.linkedClubEvalsUrl(token);
      this.games.linkedClubGame(token).subscribe({ next: g => this.show(g), error: e => this.loadFailed(e) });
      return;
    }
    if (this.club) {
      const id = Number(this.route.snapshot.paramMap.get('id'));
      // 0.838.3: über einen LeagueHub-Teilen-Link (`s/:token/club-games/:id`) ohne Anmeldung — Partie und Bewertungen kommen
      // über den Link, der Server gibt nur Partien der geteilten Begegnung her und nie das Bearbeitungsrecht.
      const shareToken = mode === 'club-share' ? (this.route.snapshot.paramMap.get('token') || '') : null;
      this.markSource = { clubGameId: id };
      if (shareToken === null) {
        this.clubComparisonGameId = id;
        this.canShareClub = this.auth.isLoggedIn && this.auth.has('league.view');
        if (this.canShareClub) this.games.clubGameShare(id).subscribe({ next: r => this.clubGameLink.set(r.token), error: () => undefined });
      }
      else { this.clubShareToken = shareToken; this.clubShareGameId = id; }
      this.loadComparisons();
      this.evalsUrl = shareToken !== null ? this.games.sharedClubEvalsUrl(shareToken, id) : this.games.clubEvalsUrl(id);
      (shareToken !== null ? this.games.sharedClubGame(shareToken, id) : this.games.clubGame(id)).subscribe({
        next: g => this.show(g),
        error: e => this.loadFailed(e),
      });
      return;
    }
    if (this.own) {
      const id = Number(this.route.snapshot.paramMap.get('id'));
      this.gameId = id;
      this.ownComparisonGameId = id;
      this.loadComparisons();
      this.markSource = { savedGameId: id };
      this.evalsUrl = this.games.evalsUrl(id);
      this.similarUrl = this.games.similarUrl(id);
      this.analyzeUrl = this.games.analyzeUrl(id);
      this.games.mistakes(id).subscribe(p => this.dismissedPlies.set(p?.dismissedPlies ?? []));
      this.games.get(id).subscribe({
        next: g => { this.shareToken = g.shareToken; this.scanId = g.scanId ?? null; this.hasAnalysisTree = !!g.hasAnalysisTree; this.show(g); this.loadSharedRoast(g.shareToken); },
        error: e => this.loadFailed(e),
      });
      return;
    }
    const token = this.route.snapshot.paramMap.get('token') || '';
    this.publicToken = token || null;
    this.markSource = { shareToken: token };
    this.evalsUrl = this.games.sharedEvalsUrl(token);
    this.similarUrl = this.games.sharedSimilarUrl(token);
    this.analyzeUrl = this.games.sharedAnalyzeUrl(token);
    this.games.getShared(token).subscribe({
      next: g => {
        // Der eigene Teilen-Link: dieselbe Ansicht wie über die Partienliste (Zurück-Pfeil, Teilen-Knopf, gemerktes
        // Fehler-Training …) — gewünscht 2026-09-24. `replaceUrl`, damit „Zurück" im Browser nicht wieder hierher führt.
        if (g.ownGameId && this.auth.isLoggedIn) {
          // Trainings- bzw. Roast-Link gilt auch für den Besitzer selbst
          const queryParams: Record<string, string | number> = {};
          const side = this.trainSide();
          if (side) queryParams['train'] = side;
          if (this.roastId != null) queryParams['roast'] = this.roastId;
          this.router.navigate(['/games', g.ownGameId], Object.keys(queryParams).length ? { replaceUrl: true, queryParams } : { replaceUrl: true });
          return;
        }
        this.show(g);
        this.loadSharedRoast(token);
      },
      error: e => this.loadFailed(e),
    });
  }

  private show(g: SharedGame): void {
    this.game = g;
    this.trainer.ownerSide.set(g.ownerSide ?? null);
    // Aus der Sicht des Besitzers: spielte er Schwarz, startet das Brett gedreht (Flip-Knopf bleibt).
    this.flipped = g.ownerSide === 'black';
    this.service.loadPgn(g.pgn);
    // `?ply=n`: aus einer geernteten Aufgabe hierher — auf die Stellung nach n Halbzügen springen
    const ply = Number(this.route.snapshot.queryParamMap?.get('ply'));
    if (Number.isInteger(ply) && ply > 0) this.service.goToMove(ply - 1);
    this.loading = false;
    // `?blind=1` (0.900.0, Wunsch 2026-11-08: „games/236?blind=1“): gleich aufs Brett ohne Engine, die Adresse ersetzt
    if (this.route.snapshot.queryParamMap?.get('blind') === '1' && g.pgn && !this.own) { this.analyzeWithoutEngine(true); return; }
    if (this.own) this.openStudy(g);
    if (this.auth.isLoggedIn) {
      this.analyzeGame.status().subscribe(u => this.uploadStatus.set(u));
      this.askAnalyzeMode(g);
    }
  }

  /** Eigene Partie: Varianten laden und die Bewertungen nach der Vorgabe zeigen. Die alten Adressen `?blind=1` und `?ask=1`
   *  bleiben hier — die eine mit ausgeblendeten Bewertungen, die andere ohne Frage. */
  private openStudy(g: SharedGame): void {
    if (g.pgn) this.study.open(g.pgn, this.hasAnalysisTree);
    const q = this.route.snapshot.queryParamMap, blind = q?.get('blind') === '1';
    if (blind || q?.has('ask')) {
      void this.router.navigate([], { relativeTo: this.route, queryParams: { blind: null, ask: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
    if (blind) this.setEvals(false);
    this.view.open(this.analyzeGame.loadMode().pipe(map(mode => mode === 'engine')), evals => {
      if (this.evalsChosen || this.left) return;
      this.evalsShown.set(evals);
      this.study.setEvals(evals);
    });
  }

  /**
   * `?ask=1` (0.855.1, Wunsch 2026-10-27: „bin auf club-games/226 gegangen und hab keine Frage wegen Analysieren bekommen"):
   * der Sprung kam von einem „Analyse"-Knopf (LeagueHub), die Partie ist aber schon analysiert — dann fragt die Seite hier
   * „mit/ohne Engine" (bzw. wendet die gemerkte Vorgabe an). Mit Engine bleibt man; ohne Engine geht es aufs Analysebrett.
   */
  private askAnalyzeMode(g: SharedGame): void {
    if (this.route.snapshot.queryParamMap?.get('ask') !== '1' || !g.pgn || this.own) return;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { ask: null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.analyzeGame.choose().subscribe(choice => {
      if (choice === 'blind') this.analyzeGame.startWithoutEngine(null, g.pgn, this.gamePage());
    });
  }

  /** „Roast my game" (0.535.0) — nur die eigene Partie. */
  roast(): void {
    if (this.gameId) this.actions.roast(this.gameId, this.shareToken, () => this.analyze());
  }

  /** Das Formular-Foto der eigenen, eingelesenen Partie anzeigen (Dialog) oder herunterladen. */
  photo(download: boolean): void {
    if (this.gameId) this.actions.photo(this.gameId, download);
  }

  /** Im Analysebrett öffnen — mit dem GANZEN PGN (Kopfdaten, Kommentare), nicht nur den Zügen (0.592.0), am Partiezug auf dem
   *  Brett; „Zurück" führt hierher. Übergabe per Router-State wie aus der Partienliste. */
  openInAnalysis(): void { this.actions.openInAnalysis(this.game?.pgn, this.router.url, this.service.currentMoveIndex + 1); }

  /**
   * „Gemeinsam analysieren“ (1.103.0): ganzer Baum der Partie in einen Raum, der Ersteller steht dort, wo das Brett gerade
   * steht (auch in einer eigenen Nebenvariante der Live-Engine). Namensvorschlag „Weiß – Schwarz, Datum · Turnier, Runde“.
   */
  openRoom(): void {
    const g = this.game;
    if (!g?.pgn) return;
    const h = pgnHeaders(g.pgn);
    const title = gameRoomTitle({
      white: g.white ?? h['White'], black: g.black ?? h['Black'], date: h['Date'] || g.playedAt || (g.year ? String(g.year) : null),
      event: h['Event'], round: h['Round'],
    }, this.translate.currentLang() || 'de', round => this.translate.instant('tournaments.pairings.roundLabel', { round }));
    const study = this.own ? this.study.forRoom() : null;
    if (study) { this.roomLauncher.open({ title, ...study, study: true }); return; }
    this.roomLauncher.open({
      title, pgn: g.pgn,
      ply: this.service.currentMoveIndex + 1 - (this.live()?.variation().length ? this.live()!.branchBack() : 0),
      extraUci: (this.live()?.variation() ?? []).map(m => m.uci),
    });
  }

  /** „Ohne Engine analysieren" aus dem ⋮ (0.855.0) — auch für schon analysierte Partien. */
  analyzeWithoutEngine(replaceUrl = false): void {
    if (!this.game?.pgn) return;
    // ohne Konto kein Hintergrund-Einwurf — das Brett ohne Engine geht trotzdem (ohne gespeicherte Linien)
    this.analyzeGame.startWithoutEngine(this.auth.isLoggedIn ? this.analyzeUrl || null : null, this.game.pgn, this.gamePage(), replaceUrl);
  }

  /** Pfad dieser Partieseite ohne Abfrage — Rücksprung „Mit Engine“ aus dem Analysebrett (0.900.0). */
  private gamePage(): string { return this.router.url.split(/[?#]/)[0]; }

  /** „Mit Lc0 analysieren" — angemeldet, Vereinsmitglied, und die Partie hat noch keine Lc0-Analyse. */
  canLc0(): boolean {
    return this.loggedIn && this.auth.has('league.view') && !!this.game?.pgn && !this.review()?.hasLc0();
  }

  analyzeLc0(): void { this.actions.startLc0(this.game?.pgn, () => this.review()?.refreshAlternatives()); }

  /**
   * Die Lc0-Analyse der Partie, solange sie wartet oder rechnet (0.833.0, Wunsch 2026-10-25: „mir fehlt der Menüeintrag"):
   * statt „Mit Lc0 analysieren" still wegzulassen, zeigt das ⋮ ihren Stand — und ob die Engine überhaupt abfragt.
   */
  lc0Waiting(): GameAnalysisAlternative | null {
    const review = this.review();
    const alt = review?.alternative();
    if (!this.loggedIn || !alt || !review!.hasLc0()) return null;
    const status = review!.altEvals()?.status ?? alt.status;
    return status === 'pending' || status === 'running' ? alt : null;
  }

  /** Fortschritt der wartenden Lc0-Analyse: aus den mitgeladenen Bewertungen, sonst aus der Liste. */
  lc0Progress(alt: GameAnalysisAlternative): { done: number; total: number } {
    const evals = this.review()?.altEvals();
    return evals ? { done: evals.analyzed, total: evals.total } : { done: alt.analyzedPlies, total: alt.plyCount };
  }

  cancelLc0(alt: GameAnalysisAlternative): void { this.actions.cancelLc0(alt.id, () => this.review()?.refreshAlternatives()); }

  restartLc0(alt: GameAnalysisAlternative): void { this.actions.restartLc0(alt.id, () => this.review()?.refreshAlternatives()); }

  /** Das PGN der Partie in die Zwischenablage (so, wie es gespeichert ist — samt Kopfdaten und Kommentaren). */
  copyPgn(): void { this.actions.copyPgn(this.game?.pgn); }

  /** Eigene Partie löschen (d4-rk-partie-menue-loeschen-fehlt-partieseite): Rückfrage wie in der Partienliste, danach
   *  zurück zur Liste — wer die Partie offen hat, muss dafür nicht erst zurück. */
  remove(): void {
    const id = this.gameId;
    if (!this.own || !id) return;
    this.actions.deleteGame({ id, white: this.game?.white, black: this.game?.black }).subscribe(() => void this.router.navigate(['/games'], { queryParams: this.listQuery }));
  }

  /** Das PGN als Datei „Weiß_Schwarz_Datum.pgn". */
  downloadPgn(): void { this.actions.downloadPgn(this.game); }
  downloadAnalysisPgn(): void { this.study.flush(); if (this.gameId) this.actions.downloadAnalysisPgnOf(this.gameId); }

  /** Link „Fehler nachspielen" für eine Seite (0.740.0, Wunsch 2026-10-10): der Teilen-Link mit `?train=`. Wer ihn öffnet —
   *  angemeldet oder nicht —, landet direkt im Fehler-Training dieser Farbe. */
  trainingShareUrl(side: 'white' | 'black'): string | null { return this.actions.trainingShareUrl(this.shareToken, side); }

  shareTraining(side: 'white' | 'black'): void { this.actions.copyTrainingLink(this.trainingShareUrl(side)); }

  readonly trainSides: readonly ('white' | 'black')[] = ['white', 'black'];

  /** Anzahl Aufgaben je Seite — für die Menüpunkte „Fehler-Training teilen". */
  mistakeCount(side: 'white' | 'black'): number { return this.trainer.mistakeCount(side); }

  /** Teilen-Link der eigenen Partie in die Zwischenablage — wie in der Liste. */
  share(): void { this.actions.copyShareLink(this.shareToken); }

  /** „Teilen-Link kopieren" der Vereinspartie: legt ihn beim ersten Mal an. */
  shareClub(): void {
    const id = this.clubComparisonGameId;
    const existing = this.clubGameLink();
    if (id == null) return;
    if (existing) { this.actions.copyClubGameLink(existing); return; }
    this.games.createClubGameShare(id).subscribe({
      next: r => { this.clubGameLink.set(r.token); this.actions.offerLink(this.games.clubGameShareUrl(r.token)); },
      error: () => this.snackbar.warn(this.translate.instant('games.loadError')),
    });
  }

  /** „Fehler-Training teilen" der Vereinspartie: ihr Teilen-Link mit `?train=` — legt ihn wie {@link shareClub} beim ersten
   *  Mal an. Derselbe Token wie der Teilen-Link: der Widerruf macht auch diese Links ungültig. */
  shareClubTraining(side: 'white' | 'black'): void {
    const id = this.clubComparisonGameId;
    const existing = this.clubGameLink();
    if (id == null) return;
    if (existing) { this.actions.copyTrainingLink(this.actions.clubTrainingShareUrl(existing, side)); return; }
    this.games.createClubGameShare(id).subscribe({
      next: r => {
        this.clubGameLink.set(r.token);
        this.actions.offerLink(this.actions.clubTrainingShareUrl(r.token, side), 'games.shareTrainingCopied');
      },
      error: () => this.snackbar.warn(this.translate.instant('games.loadError')),
    });
  }

  /** Link der Vereinspartie widerrufen (Rückfrage wie bei der eigenen Partie). */
  revokeClubShare(): void {
    if (this.clubComparisonGameId != null) this.actions.revokeClubGameLink(this.clubComparisonGameId).subscribe(() => this.clubGameLink.set(null));
  }

  /** Die Partie rechnen lassen (siehe {@link AnalyzeGameService}). Die Seite ist ohne Anmeldung
   *  erreichbar, der Einwurf nicht: ohne Konto geht es zur Anmeldung und danach wieder hierher. Danach
   *  bleibt man HIER — die Kurve lädt neu und fragt nach, bis die Partie durch ist. */
  analyze(): void {
    if (!this.game || this.analyzing()) return;
    if (!this.auth.isLoggedIn) {
      this.snackbar.info(this.translate.instant('games.analyzeLogin'));
      this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
      return;
    }
    this.analyzing.set(true);
    // Eigene Partie: keine Frage „mit/ohne Engine“ — die Bewertungen bleiben ein- oder ausgeblendet, wie sie sind.
    const started = this.own ? this.analyzeGame.submit(this.analyzeUrl, this.uploadStatus())
      : this.analyzeGame.analyze(this.analyzeUrl, this.uploadStatus(), this.game.pgn);
    started.subscribe(ok => {
      this.analyzing.set(false);
      if (ok) this.review()?.reload();
    });
  }

  // ----- Knöpfe unter dem Brett, Tipp aufs Brett, ← → (0.667.0): in einer eigenen Variante durch SIE -----

  inVariation(): LiveEngineSession | null { return this.engine.inVariation(); }

  canNavBack(): boolean {
    return !!this.inVariation()?.variation().length || this.service.currentMoveIndex >= 0;
  }

  canNavForward(): boolean {
    const v = this.inVariation();
    if (v && v.variation().length) return v.canRedo();   // am Variantenende geht es nicht in der Partie weiter
    const g = this.service.currentGame;
    return !!v?.canRedo() || (!!g && this.service.currentMoveIndex < g.moves.length - 1);
  }

  navPrev(): void {
    const v = this.inVariation();
    if (v && v.variation().length) { v.undo(this.service.currentFen); return; }
    this.service.goBack();
  }

  navNext(): void {
    const v = this.inVariation();
    if (v) { if (v.canRedo()) v.redo(this.service.currentFen); return; }
    this.service.goForward();
  }

  /** ⏮: in einer Variante an ihren Anfang (Abzweig, die Züge bleiben), sonst an den Partieanfang. */
  navStart(): void {
    const v = this.inVariation();
    if (v && v.variation().length) { v.toStart(this.service.currentFen); return; }
    this.service.goToStart();
  }

  /** ⏭: in einer Variante an ihr Ende, sonst ans Partieende. */
  navEnd(): void {
    const v = this.inVariation();
    if (v) { v.toEnd(this.service.currentFen); return; }
    this.service.goToEnd();
  }

  /** ← / → in einer eigenen Variante; `true`, wenn die Taste dort etwas getan hat (oder am Variantenende nichts tun darf). */
  private stepVariation(event: KeyboardEvent, session: LiveEngineSession, baseFen: string): boolean {
    const id = shortcutOf(event);
    if (id === 'previous' && session.variation().length) {
      event.preventDefault(); session.undo(baseFen); return true;
    }
    if (id === 'next' && (session.canRedo() || session.variation().length)) {
      event.preventDefault(); session.redo(baseFen); return true;
    }
    return false;
  }

  /** Ohne Partie (Link ungültig, Ladefehler) gibt es nichts zu blättern. */
  private get hasGame(): boolean { return !!this.game && !!this.service.currentGame; }

  shortcuts(): ShortcutId[] {
    if (!this.hasGame) return [];
    const t = this.training(), phase = t?.phase(), stepping = !t || !!this.trainingAnalysis(), inVariation = !t && !!this.inVariation();
    const own = !t && this.own && !!this.service.currentGame, study = own && this.study.active(), node = study ? this.study.node() : null;
    return available([stepping, 'previous', 'next'], [own, 'first', 'last'], [inVariation, 'out'],
      [study && !!this.study.neighbour(1), 'variantDown'], [study && !!this.study.neighbour(-1), 'variantUp'], [!!node && !this.study.isGame(node), 'removeLine'],
      [own, 'engine', 'evals', 'split', 'pin', 'tabMoves', 'tabReview', 'tabLookup', 'customize', 'analysis'], [!!node, 'note'], [own && this.auth.isLoggedIn, 'room'], [phase === 'right' || phase === 'shown' || phase === 'wrong', 'advance']);
  }

  private openNotes(): void {
    if (this.studyNotes()?.focus() !== false) return;
    this.tabs.select('moves');   // am Handy gehört die Kommentarzeile zum Reiter „Züge“
    this.cdr.detectChanges();
    this.studyNotes()?.focus();
  }

  /** Gehalten wiederholt sich nur das Blättern — Entf löschte sonst Zug um Zug die ganze Variante. */
  private heldSwitch(event: KeyboardEvent, id: ShortcutId): boolean {
    return event.repeat && !['first', 'last', 'variantUp', 'variantDown'].includes(id) && this.shortcuts().includes(id);
  }

  /** Tasten nur der eigenen Partie; `false` = hier gibt es dafür gerade nichts, die Taste bleibt der Seite. */
  private ownShortcut(id: ShortcutId): boolean {
    if (id === 'out' || !this.shortcuts().includes(id)) return false;
    switch (id) {
      case 'first': this.navStart(); return true;
      case 'last': this.navEnd(); return true;
      case 'variantDown': case 'variantUp': this.study.goTo(this.study.neighbour(id === 'variantDown' ? 1 : -1)!); return true;
      case 'engine': this.toggleLive(); return true;
      case 'evals': this.setEvals(!this.evalsShown()); return true;
      case 'split': this.view.toggleSplit(); return true;
      case 'pin': this.view.pin(); return true;
      case 'tabMoves': this.tabs.select('moves'); return true;
      case 'tabReview': this.tabs.select('review'); return true;
      case 'tabLookup': this.tabs.select('lookup'); return true;
      case 'customize': this.view.customize(); return true;
      case 'analysis': this.openInAnalysis(); return true;
      case 'removeLine': this.studyTools()?.remove(); return true;
      case 'note': this.openNotes(); return true;
      case 'room': this.openRoom(); return true;
      default: return false;
    }
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    // Nicht im Titel-Feld des Auftragsdialogs (der Cursor blieb stehen, die Partie dahinter blaetterte) und
    // nicht in einem offenen Menue/Dialog.
    if (!this.hasGame || !isBoardHotkey(event)) return;
    // Im Training zeigt das Brett die Aufgabe — die Pfeile blätterten sonst unsichtbar in der Partie darunter. In
    // der Analyse einer Aufgabe laufen sie durch die eigene Variante.
    const t = this.training();
    if (t) {
      // Leertaste nach der Lösung (gefunden oder gezeigt) = nächste Aufgabe (seit 0.526.2). Der Fokus geht vorher
      // vom Knopf weg — sonst löste die Leertaste den zuletzt geklickten Knopf beim Loslassen ein zweites Mal aus.
      if (isFirstKey(event, 'advance') && (t.phase() === 'right' || t.phase() === 'shown')) {
        event.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
        t.next();
        return;
      }
      const a = this.trainingAnalysis();
      if (a) this.stepVariation(event, a.session, a.base);
      return;
    }
    // Esc: aus einer Variante (Engine-Linie oder eigene Züge) zurück an den Partiezug (1.107.0).
    const id = shortcutOf(event);
    if (id === 'out' && this.inVariation()) { event.preventDefault(); this.backToGame(); return; }
    // In der eigenen Nebenvariante laufen ← und → durch sie (← zurück, → wieder vor); an ihrem Anfang blättert ←
    // wie gewohnt in der Partie.
    if (id === 'previous') { event.preventDefault(); this.navPrev(); }
    else if (id === 'next') { event.preventDefault(); this.navNext(); }
    else if (this.own && id && (this.heldSwitch(event, id) || this.ownShortcut(id))) event.preventDefault();
  }
}
