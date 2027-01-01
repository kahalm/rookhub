import { Component, OnDestroy, OnInit, HostListener, ChangeDetectionStrategy, inject, Injector, ViewChild } from '@angular/core';
import { joinRoomTitle } from '../analysis/room/room-launch';
import { RoomLauncherService, roomInjectorOrNull } from '../analysis/room/room-launcher.service';
import { solverCdr } from './solver-board-base';
import { CommonModule, Location } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatDialog } from '@angular/material/dialog';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { SnackbarService } from '../../core/snackbar.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { BoardFsActionsComponent } from './board-fs-actions.component';
import { PuzzleBoardComponent } from './puzzle-board.component';
import { PuzzleActionBarComponent } from './puzzle-action-bar.component';
import { SharePuzzleDialogComponent } from './share-puzzle-dialog.component';
import { PuzzleStatusCardComponent } from './puzzle-status-card.component';
import { ChallengeFriendsComponent } from './challenge-friends.component';
import { EndlessResultComponent, EndlessResultPuzzle } from './endless-result.component';
import { stashPracticePuzzles } from './puzzle-practice-queue';
import { whiteToMove } from '../../shared/chess/fen-side';
import { EndlessConfigComponent } from './endless-config.component';
import { EndlessHelpDialogComponent, EndlessHelpPhases } from './endless-help-dialog.component';
import { PuzzleService, PuzzleDto, PuzzleRatingRange } from './puzzle.service';
import { StockfishService } from './stockfish.service';
import { EndlessConfig, EndlessSession, EndlessTimedBest } from './endless-storage.service';
import { chainPhaseAt, ENDLESS_RATING_WINDOW, CHAIN_T1_INDEX, CHAIN_T2_INDEX, CHAIN_FLAT_STEP, TIMED_RATING_STEP } from './endless-prefetch.util';
import { EndlessFasttrackState } from './endless-fasttrack-state';
import { EndlessPuzzleAttempt, EndlessSessionRecorder } from './endless-session-recorder';
import { EndlessRunStore } from './endless-run.store';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { FavoritesService } from '../../core/favorites.service';
import { WorksheetService } from '../worksheets/worksheet.service';
import { FavoriteTracker } from './favorite-tracker';
import { AuthService } from '../../core/auth.service';
import { PreferencesService } from '../../core/preferences.service';
import { BOARD_THEMES, PIECE_SETS, parseShareViewParams } from './board-theme.util';
import { buildStagedHints } from './puzzle-hints.util';
import { BasePuzzleSolver } from './base-puzzle-solver';
import { epForcedHintTexts, offPathHintTexts, offPathWarningText } from './solver-texts';
import { PuzzleThemePipe } from './puzzle-theme.pipe';
import { LongSolveService } from './long-solve.service';
import { SolveMode, SolveModeService } from '../../core/solve-mode.service';
import { EndlessViewSettings } from './endless-view-settings';
import { EndlessLastSolved, endlessAnalysisQuery } from './endless-last-solved';
import { configOverridesFromQuery } from './endless-profile';
import { endlessShareUrl, isEndlessShareLink, shareEndlessLink } from './endless-share-link';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { ShortcutId, LaterShortcuts } from '../../shared/shortcuts/shortcuts';
import { puzzleAnalysisTitle } from './puzzle-analysis-title';
import { publicOrigin } from '../../core/partner-site';
import { SanPipe } from '../../shared/chess/san.pipe';

/** Auf Zeit: so lange bleibt ein gelöstes bzw. verfehltes Puzzle stehen, bevor das nächste kommt (die Uhr läuft weiter). */
export const TIMED_SOLVED_PAUSE_MS = 450;
export const TIMED_MISS_PAUSE_MS = 900;

/** Endzustände dieses Lösers (die übrigen setzt {@link BasePuzzleSolver}). */
export type EndlessEndState = 'CONFIG' | 'SOLVED' | 'FAILED' | 'GAME_OVER' | 'WON';

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-endless-puzzle',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatCardModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule,
    IconLabelDirective, TranslatePipe, SanPipe, PuzzleBoardComponent, BoardFsActionsComponent,
    PuzzleActionBarComponent, PuzzleStatusCardComponent, ChallengeFriendsComponent, PuzzleThemePipe,
    EndlessConfigComponent, EndlessResultComponent,
  ],
  providers: [EndlessRunStore],
  templateUrl: './endless-puzzle.component.html',
  styleUrls: ['./endless-puzzle.component.scss'],
})
export class EndlessPuzzleComponent extends BasePuzzleSolver<EndlessEndState> implements OnDestroy, OnInit {
  /** Erst beim Klick holen: manche Specs bauen die Komponente per `new` bzw. mit einem Injector ohne Wurzel-Dienste. */
  private readonly roomInjector = roomInjectorOrNull();
  private get roomLauncher(): RoomLauncherService { return this.roomInjector!.get(RoomLauncherService); }
  // Zustände (state, String aus BasePuzzleSolver): CONFIG, LOADING, SETUP, AWAITING_USER_MOVE (erster Zug, keine
  // Knöpfe), THINKING (Gegner antwortet, Brett gesperrt), PLAYING (Löser am Zug), SOLVED, FAILED, GAME_OVER, WON.
  get screen(): 'config' | 'play' | 'gameover' | 'won' | 'loading' {
    // History-Detail wird geladen → Spinner statt leerem Brett (kein gültiges Puzzle vorhanden).
    if (this.run.historyView() && this.state === 'LOADING') return 'loading';
    if (this.state === 'WON') return 'won';
    if (this.state === 'GAME_OVER') return 'gameover';
    if (this.state === 'CONFIG') return 'config';
    return 'play';
  }

  /** Konfiguration des Laufs (zwei-Wege an Start-Bildschirm und Tiefen-Regler) — liegt im {@link EndlessRunStore}. */
  get config(): EndlessConfig { return this.run.config; }

  /** Für das Config-Template: „schwächste Themen"-Option nur eingeloggt anbieten. */
  get isLoggedIn(): boolean { return this.authService.isLoggedIn; }

  /** Aktive Themen-Filter für die Sichtbar-Anzeige (Config + Run). Leer = kein Filter. */
  get activeFilterThemes(): string[] { return this.run.profile.activeFilterThemes(); }

  /** True, wenn das gerade GELÖSTE Puzzle dieses Thema trägt — fürs Einfärben des passenden Chips. */
  themeMatched(theme: string): boolean {
    return this.state === 'SOLVED' && !!this.puzzle?.themes
      && this.puzzle.themes.split(/\s+/).includes(theme);
  }

  /** Toggle „5 schwächste Themen trainieren": schwächste Themen laden und in die Editbox schreiben (sichtbar). */
  onWorstTagsToggle(enabled: boolean): void {
    this.run.profile.toggleWorstTags(enabled, () => this.saveConfig());
  }

  /** Feineinstellungen des Start-Bildschirms aufgeklappt (Stockfish-Tiefe, Schwellen, Kurvenvorschau; zwei-Wege an
   *  EndlessConfigComponent). Standardmäßig zu: vor dem Start zählen Start-Rating und Themen, alles andere ist Nachjustierung. */
  showAdvanced = false;

  /** Alle verfügbaren Themen (vom Backend, alphabetisch) — Optionen des Autocomplete-Dropdowns im Start-Bildschirm. */
  allThemes: string[] = [];

  /** Lädt die verfügbaren Themen einmalig (best effort; Freitext bleibt auch ohne Liste möglich). */
  private loadAllThemes(): void {
    if (this.allThemes.length) return;
    this.puzzleService.getAllThemes().subscribe({
      next: t => this.allThemes = t,
      error: () => {},   // Liste optional — manuelles Tippen funktioniert weiterhin
    });
  }

  // Lauf-Kennzahlen für Template und Kind-Bildschirme (Quelle: EndlessRunStore).
  get lives(): number { return this.run.lives(); }
  get level(): number { return this.run.level(); }
  get solved(): number { return this.run.solved(); }
  get maxRatingReached(): number { return this.run.maxRatingReached(); }
  get isNewHighscore(): boolean { return this.run.isNewHighscore(); }
  get highscore(): number { return this.run.profile.highscore(); }
  get sessionSeconds(): number { return this.run.sessionSeconds(); }
  get sessionHistory(): EndlessSession[] { return this.run.profile.sessionHistory(); }
  get currentSessionMistakes(): number[] { return this.run.mistakes; }
  get currentSessionPuzzles(): EndlessPuzzleAttempt[] { return this.run.puzzles; }
  get activeGameState(): any { return this.run.activeGameState(); }
  get lastSessionId(): number | null { return this.run.lastSessionId(); }
  get lastSessionArchived(): boolean { return this.run.lastSessionArchived(); }
  get archiving(): boolean { return this.run.archiving(); }
  /** Game-Over-Ansicht zeigt einen abgeschlossenen Lauf aus der History (?session=ID). */
  get historyView(): boolean { return this.run.historyView(); }
  get puzzleRange(): PuzzleRatingRange { return this.run.profile.puzzleRange; }

  // Lauf auf Zeit (1.049.0) — Quelle EndlessRunStore (Signale: der 1-s-Takt zeichnet die Uhr ohne markForCheck neu).
  get timed(): boolean { return this.run.timed; }
  get timeLeft(): number | null { return this.run.timeLeft(); }
  get timeLimit(): number | null { return this.run.timeLimit(); }
  /** Zeitgutschrift je gelöstem Puzzle des Laufs (Sekunden, 0 = ohne). */
  get timeIncrement(): number { return this.run.timeIncrement(); }
  /** Art der Gutschrift des Laufs (1.092.0): fest oder Bronstein. */
  get timeIncrementMode(): string { return this.run.timeIncrementMode(); }
  /** Gerade gutgeschriebene Sekunden („+5 s“ an der Uhr); 0 = keine Anzeige. */
  get bonusFlash(): number { return this.run.bonusFlash(); }
  get timeUp(): boolean { return this.run.timeUp(); }
  get isNewTimedBest(): boolean { return this.run.isNewTimedBest(); }
  get timedBests(): EndlessTimedBest[] { return this.run.profile.timedBests(); }
  /** Bestwert (gelöste Puzzles) zu Zeitlimit + Gutschrift des angezeigten Laufs; 0 = noch keiner. */
  get timedBestSolved(): number {
    const limit = this.run.timeLimit();
    return limit == null ? 0 : (this.run.profile.timedBest(limit, this.run.timeIncrement(), this.run.timeIncrementMode())?.bestSolved ?? 0);
  }
  /** Restzeit als „m:ss“ für die Uhr im Lauf. */
  get timeLeftText(): string {
    const t = this.timeLeft ?? 0;
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  }
  /** Auf Zeit: geplanter Übergang zum nächsten Puzzle (nach Lösen/Fehler) bzw. zur Fehler-Auswertung. */
  private timedTimer?: ReturnType<typeof setTimeout>;
  /** Auf Zeit: das aktuelle Puzzle ist schon als verfehlt abgeschlossen (Fehlzug und Matt melden beide). */
  private timedMissDone = false;
  get fasttrack(): EndlessFasttrackState { return this.run.profile.fasttrack; }

  // Board theme
  boardTheme = 'brown';
  readonly boardThemes = BOARD_THEMES;

  pieceSet = 'cburnett';
  readonly pieceSets = PIECE_SETS;

  /** `?start=1`/`?autostart=1`: Endless-Lauf direkt starten (sobald die Rating-Range geladen ist),
   *  ohne den Config-Screen. Wird in ngOnInit aus der URL gesetzt, ausgelöst in maybeAutoStart(). */
  private autoStartRequested = false;

  /** ID des zuvor gespielten Puzzles (für „vorheriges Puzzle teilen"). */
  private previousPuzzleId: number | null = null;

  // Board (Brett/Viz/Lös-State in BasePuzzleSolver)
  puzzle: PuzzleDto | null = null;
  reviewingWrongPuzzle = false;
  gaveUp = false;
  // elapsedSeconds + formatTime: aus BasePuzzleSolver geerbt (Endless setzt elapsedSeconds aus der
  // eigenen Puzzle-Stoppuhr und nutzt start/stopTimer der Basis NICHT).

  /** Zuletzt gelöstes Puzzle — „Letztes Puzzle analysieren", ♥, Aufgabenblatt (überlebt den Auto-Advance). */
  readonly last = new EndlessLastSolved();
  get lastSolvedPuzzleId(): number | null { return this.last.id; }
  /** „Geliebtes Puzzle"-Zustand (Herz) für aktuelles + zuletzt gelöstes Puzzle. */
  readonly favoriteTracker: FavoriteTracker;

  /** Ansicht (Brett, Figuren, Visualisierung, Einstellungs-Dialog) und Spielweise (Training/Einfach). */
  readonly view = new EndlessViewSettings(this);
  get solveModeChoice(): SolveMode | null { return this.view.solveModeChoice; }

  private readonly cdr = solverCdr();
  /** Angular 22: nach Timern/Stockfish/chessground die Ansicht selbst vormerken (siehe SolverBoardBase.requestRender). */
  protected override requestRender(): void { this.cdr?.markForCheck(); }

  constructor(
    private puzzleService: PuzzleService,
    stockfish: StockfishService,
    public authService: AuthService,
    readonly prefs: PreferencesService,
    public router: Router,
    private route: ActivatedRoute,
    readonly dialog: MatDialog,
    readonly translate: TranslateService,
    readonly snackbar: SnackbarService,
    private offlineQueue: OfflineQueueService,
    private longSolve: LongSolveService,
    private favorites: FavoritesService,
    readonly solveMode: SolveModeService,
    private worksheets: WorksheetService,
    /** Lauf-Zustand und -Übergänge (je Seite, siehe `providers`). */
    readonly run: EndlessRunStore,
  ) {
    super(stockfish);
    this.run.attach({
      setState: s => { this.state = s; },
      loadCurrent: () => this.loadCurrent(),
      notice: (key, duration) => this.snackbar.info(this.translate.instant(key), { action: 'common.ok', duration }),
      warn: key => this.snackbar.warn(this.translate.instant(key)),
      tick: seconds => { this.elapsedSeconds = seconds; this.requestRender(); },
      timeUp: () => this.onTimeUp(),
    });
    this.favoriteTracker = new FavoriteTracker(
      this.favorites, 'standard',
      () => this.puzzle?.id, () => this.last.id, () => this.isLoggedIn,
    );
    this.state = 'CONFIG';
    this.loadSettingsOpen();
    // Load board theme from preferences service
    this.boardTheme = this.prefs.boardTheme;
    this.pieceSet = this.prefs.pieceSet;
    this.themeMode = this.prefs.themeMode;
    this.visualizationMode = this.prefs.visualization;
    this.vizArrowEnabled = this.prefs.vizArrow;
    // 1. Load from localStorage immediately (no latency); 2. Server-Stand (async) einmischen
    this.run.loadLocal();
    this.run.syncFromServer(() => this.state === 'CONFIG');
    this.run.loadRatingRange(() => this.maybeAutoStart());   // ?start=1: jetzt (Range geladen) direkt loslegen
    this.stockfish.init().catch(() => {});
  }

  ngOnInit(): void {
    // Verfügbare Themen fürs Auswahl-Dropdown laden (unabhängig vom Einstiegs-Modus).
    this.loadAllThemes();

    // „Letztes Puzzle" (analysieren / ♥ / teilen) über Navigation zu /analysis hinweg wiederherstellen.
    if (this.last.restore()) this.favoriteTracker.refresh();

    // History-Detail (?session=ID): abgeschlossenen Lauf wie den Game-Over-Screen anzeigen.
    // Stats + Puzzle-Review werden aus dem persistierten Lauf rekonstruiert.
    const sessionParam = this.route.snapshot.queryParamMap.get('session');
    if (sessionParam) {
      const id = parseInt(sessionParam, 10);
      if (id > 0) { this.loadHistorySession(id); return; }
    }

    // Rückkehr aus dem Analysemodus nach verlorenstem letzten Herz (?gameover=1):
    // Gameover-Snapshot aus sessionStorage wiederherstellen und Zusammenfassungs-Screen zeigen.
    if (this.route.snapshot.queryParamMap.get('gameover') === '1') {
      const s = EndlessSessionRecorder.takeGameOverSnapshot();
      // lastSessionId könnte inzwischen asynchron eingetroffen sein (recordSession-Subscribe); der Run wurde vor dem
      // Absprung in die Analyse bereits via run.finish() aufgezeichnet → nicht erneut posten.
      this.run.restoreGameOver(s, EndlessSessionRecorder.takePendingSessionId());
      this.state = 'GAME_OVER';
      return;
    }
    // Direkt-Start-/Ansichts-Parameter (Deep-Link, z. B. geteilter Endless-Link):
    //  ?themes=fork,pin (oder ?tags=…) → Themenfilter vorbelegen (Komma/Leerzeichen, ODER-Filter)
    //  ?elo=1500                       → Start-Elo
    //  ?anarchy=max | max+1            → Crazy-Brett + erzwungenes en passant (max+1: Feld bestimmt Figurenstil)
    //  ?start=1 / ?autostart=1         → Lauf sofort starten (sobald Rating-Range geladen), ohne Config-Screen
    const qp = this.route.snapshot.queryParamMap;
    this.run.profile.applyUrlOverrides(configOverridesFromQuery(k => qp.get(k)));
    this.sharedSettings = isEndlessShareLink(k => qp.get(k));

    const ov = parseShareViewParams(qp);
    if (ov.themeMode) this.themeMode = ov.themeMode;
    if (ov.visualization != null) this.visualizationMode = ov.visualization;
    this.anarchyForcedByUrl = !!ov.enPassantForced;   // Anarchy per URL: e.p. immer forciert (sonst folgt es der Einstellung)
    if (ov.crazyPieceMode) this.crazyPieceMode = ov.crazyPieceMode;  // ?anarchy=max+1 → Feld bestimmt Stil
    // Feste Ansicht aus dem Link (?visualmode=) → nicht nach der Spielweise fragen: wer einen Link
    // mit vorgegebener Ansicht öffnet, hat die Wahl schon getroffen.
    this.view.askSuppressed = ov.visualization != null;

    this.autoStartRequested = qp.get('start') === '1' || qp.get('autostart') === '1';

    // Rückkehr aus dem Analysemodus (?resume=1): laufenden Run direkt fortsetzen statt in der
    // Übersicht zu landen. Bei normalem Einstieg (kein resume-Param) bleibt der Resume-Banner,
    // damit man Fortsetzen/Archivieren wählen kann. Der Konstruktor hat 0-Leben-Zombies bereits
    // bereinigt → activeGameState != null bedeutet: noch Leben übrig.
    if (this.route.snapshot.queryParamMap.get('resume') === '1' && this.run.activeGameState() && this.state === 'CONFIG') {
      this.resumeGame();
    }
  }

  /** Startet den Lauf, wenn per ?start=1 angefordert und wir noch im Config-Screen sind (idempotent). */
  private maybeAutoStart(): void {
    if (this.autoStartRequested && this.state === 'CONFIG') {
      this.autoStartRequested = false;
      this.startGame();
    }
  }

  ngOnDestroy(): void {
    this.longSolve.leave();   // offene Zeit-Nachfrage: Versuch jetzt melden
    this.destroyed = true;
    this.view.leave();
    this.clearTimedTimer();
    this.run.saveLiveIfRunning();   // finaler Live-Zeitstand (der 1-s-Tick hängt bis zu 1 s hinterher)
    this.run.leave();
    this.releaseSolver();
    this.run.rescueUnrecordedRun();
  }

  /** Tab/Fenster wird geschlossen oder in den Hintergrund verschoben. Best-effort-Variante des
   *  Sicherheitsnetzes für den Fall, dass ngOnDestroy nicht (rechtzeitig) läuft. */
  @HostListener('window:pagehide')
  onPageHide(): void {
    this.run.saveLiveIfRunning();
    this.run.rescueUnrecordedRun();
  }

  // --- Config ---

  get currentMinRating(): number { return this.run.currentMinRating(); }
  get currentMaxRating(): number { return this.run.currentMinRating() + ENDLESS_RATING_WINDOW; }
  get currentRating(): number { return this.run.currentMinRating(); }

  get currentPhaseLabel(): string {
    return this.translate.instant('endless.game.phaseLabel', chainPhaseAt(this.run.chainIndex(), this.config.startElo,
      this.fasttrack.avgFirst, this.fasttrack.avgSecond, this.isFirstRun));
  }

  /** Phasengrenzen der Hilfe (1-basierte Puzzle-Nummern) aus denselben Konstanten wie die Kette. */
  readonly phaseHelp: EndlessHelpPhases = {
    p1End: CHAIN_T1_INDEX, p2Start: CHAIN_T1_INDEX + 1, p2End: CHAIN_T2_INDEX,
    p3Start: CHAIN_T2_INDEX + 1, flatStep: CHAIN_FLAT_STEP, timedStep: TIMED_RATING_STEP,
  };

  /**
   * Erster Lauf des Users (keine abgeschlossene Session in der Historie) → bewusst steile,
   * schnell tödliche Kurve (2000 nach 15, 3000 nach 30 Puzzles), bis genug Daten für die
   * adaptive Kurve vorliegen.
   */
  get isFirstRun(): boolean { return this.run.profile.isFirstRun(); }

  /** Visualisierungsstufe direkt wählen (zieht die gemerkte Spielweise mit). */
  setVisualizationLevel(level: number): void { this.view.setVisualizationLevel(level); }
  toggleSolveMode(): void { this.view.toggleSolveMode(); }

  /** Hilfe zu Endless als Dialog: Rolle, Fokusfang, Esc und die Rückgabe des Fokus an den Hilfe-Knopf
   *  bringt MatDialog mit; der Titel (mat-dialog-title) benennt den Dialog. */
  openHelp(): void {
    this.dialog.open(EndlessHelpDialogComponent, { data: this.phaseHelp, width: '600px', maxWidth: '94vw' });
  }

  openSettingsDialog(): void { this.view.openDialog(); }

  // ===== Hooks für BasePuzzleSolver =====
  protected override get depth(): number { return this.config.stockfishDepth; }

  protected override onSetupStart(): void { this.view.applyLook(); }

  protected override get offPathWarnThreshold(): number { return this.prefs.offPathWarnMoves; }
  protected override onOffPathWarning(): void {
    this.snackbar.info(offPathWarningText(this.t, this.startWasBalanced(), this.playerEvalDisplay()),
      { action: 'common.ok', duration: 7000 });
  }
  private readonly t = (k: string, p?: object) => this.translate.instant(k, p) as string;
  protected override get epForcedHints(): string[] { return epForcedHintTexts(this.t); }
  protected override get offPathHints(): string[] { return offPathHintTexts(this.t, this.offPathUserMoveNumber); }

  protected override onSolvingBegins(): void {
    // Gewertete Dauer = nur aktive Tab-Zeit; nach einem Resume DESSELBEN Puzzles (Refresh mitten
    // im Lösen) wird die persistierte Zwischenzeit fortgesetzt statt bei 0 zu starten.
    this.elapsedSeconds = this.run.timer.beginPuzzle();
  }

  /** Auf Zeit läuft ein Limit — dort kein „Uhr auf 0 setzen“; nach dem Fehlzug ist der Versuch gemeldet. */
  protected override get clockLocked(): boolean { return this.run.timed || this.run.puzzleLifeLost; }
  protected override restartClock(): void {
    this.run.restartPuzzleClock();
    this.elapsedSeconds = this.run.timer.puzzleSeconds();
  }

  protected override handleSolved(alternative: boolean): void { this.puzzleSolved(alternative); }
  protected override handleFailed(): void { this.loseLife(); }

  /** P-1: der erste Fehlzug kostet sofort das Leben — dieselbe Buchführung wie {@link loseLife} (Fehler-Rating,
   *  Sitzungs-Eintrag, Versuchs-Meldung, Spielstand), nur ohne den Lauf zu beenden: weiterspielen ist Übung.
   *  `registerLoss` gilt einmal je Puzzle; Matt/Aufgeben/Zurücksetzen melden danach nichts mehr. */
  protected override onFirstWrongMove(): void {
    if (this.run.registerLoss(this.puzzle)) {
      this.recordAttempt(false);
      this.run.saveAfterLoss();
    }
    // Auf Zeit (wie beim Vorbild): ein Fehlzug beendet das Puzzle — kein Weiterspielen gegen Stockfish. Erst nach dem
    // laufenden Zug-Handler abbrechen (die Gegner-Antwort startet direkt nach diesem Hook und wird so verworfen).
    if (this.run.timed) this.scheduleTimed(() => this.timedMiss(), 0);
  }

  /** Auf Zeit: Puzzle verfehlt → Brett kurz stehen lassen, dann das nächste (bzw. bei 0 Leben das Ergebnis). */
  private timedMiss(): void {
    if (this.timedMissDone || this.run.timeUp()) return;
    this.timedMissDone = true;
    this.abortSolver();
    this.state = 'FAILED';
    this.favoriteTracker.refresh();
    this.updateBoard();
    this.requestRender();
    this.scheduleTimed(() => this.continueAfterWrong(), TIMED_MISS_PAUSE_MS);
  }

  /** Einen Übergang des Laufs auf Zeit planen (ersetzt einen geplanten). */
  private scheduleTimed(fn: () => void, ms: number): void {
    this.clearTimedTimer();
    this.timedTimer = setTimeout(() => {
      this.timedTimer = undefined;
      if (this.destroyed || this.run.timeUp()) return;
      fn();
      this.requestRender();
    }, ms);
  }

  private clearTimedTimer(): void {
    if (this.timedTimer) { clearTimeout(this.timedTimer); this.timedTimer = undefined; }
  }

  /** Uhr abgelaufen (der Lauf ist schon gewertet): Löser und alle geplanten Übergänge anhalten. */
  private onTimeUp(): void {
    this.clearTimedTimer();
    this.cancelAutoAdvance();
    this.abortSolver();
    this.reviewMode = false;
    this.requestRender();
  }

  // --- Game lifecycle ---

  sharePuzzle(): void {
    if (!this.puzzle) return;
    const url = `${publicOrigin()}/puzzles/${this.puzzle.id}`;
    const previousUrl = this.previousPuzzleId
      ? `${publicOrigin()}/puzzles/${this.previousPuzzleId}`
      : undefined;
    this.dialog.open(SharePuzzleDialogComponent, {
      data: {
        url, previousUrl, puzzleId: this.puzzle.id, previousPuzzleId: this.previousPuzzleId ?? undefined,
        source: 'standard', canChallenge: this.isLoggedIn,
      },
      width: '400px', maxWidth: '94vw',
    });
  }

  /** Seite über einen Teilen-Link mit Einstellungen (`?ev=1`) geöffnet → Hinweis im Start-Bildschirm. */
  sharedSettings = false;

  /** „Lauf teilen“ (1.087.0): Link mit den Einstellungen dieses Laufs (Start-Bildschirm bzw. Ergebnis). */
  shareRun(): void {
    const url = endlessShareUrl(publicOrigin(), this.config, this.visualizationMode);
    void shareEndlessLink(url, this.translate.instant('endless.share.title'), {
      copied: () => this.snackbar.copy(this.translate.instant('endless.share.copied')),
      failed: u => this.snackbar.warn(u),
    });
  }

  startGame(): void {
    // K13: Autostart (?start=1) und „Archivieren und neu starten“ warten auf den Server — kommt die Antwort erst nach dem
    // Verlassen, darf kein unsichtbarer Lauf mehr beginnen (und kein Dialog über der nächsten Seite aufgehen).
    if (this.destroyed) return;
    ++this.run.runGeneration;   // laufenden Hintergrund-Prefetch für diesen Run entwerten
    // Spielweise gilt für den ganzen LAUF, nicht je Puzzle; der Lauf (und seine Uhr) beginnt erst nach der Wahl.
    this.view.askSolveMode(() => {
      this.run.profile.clampConfig();
      this.saveConfig();
      this.previousPuzzleId = null;
      this.run.start();
      this.requestRender();
    });
  }

  resumeGame(): void {
    if (!this.run.activeGameState()) return;
    ++this.run.runGeneration;   // laufenden Hintergrund-Prefetch entwerten
    // Fortgesetzter Lauf ist derselbe Bereich → nach der ersten Wahl stumm.
    this.view.askSolveMode(() => { this.run.resume(); this.requestRender(); });
  }

  archiveAndStartNew(): void {
    if (!this.run.activeGameState()) { this.startGame(); return; }
    this.run.archiveOpenRun(() => this.startGame());
  }

  archiveLastSession(): void { this.run.archiveLastSession(); }

  playAgain(): void {
    // Beendeten Run vollständig verwerfen (in-memory + Speicher), damit der Config-Screen
    // ihn nicht erneut zum Fortsetzen anbietet — sonst „Resume → Aufgeben → Nochmal →
    // wieder fortsetzbar"-Schleife (nur der Storage war genullt, der in-memory-Snapshot nicht).
    this.run.discardFinishedRun();
  }

  backToPuzzles(): void { this.router.navigate(['/puzzles']); }

  backToHistory(): void { this.router.navigate(['/puzzles/endless/history']); }

  /** Puzzle, dessen Stellung fürs Analysebrett gerade geladen wird. */
  analyzingReviewId: number | null = null;
  /** Browser-Adresse (Rückblick: `?gameover=1` für den Zurück-Knopf); `null` in Specs, die die Komponente mit `new` bauen. */
  private location: Pick<Location, 'replaceState'> | null = (() => {
    try { return inject(Location); } catch { return null; }
  })();
  private resultPuzzlesCache: { src: readonly EndlessPuzzleAttempt[]; len: number; open: EndlessPuzzleAttempt | null;
    list: EndlessResultPuzzle[] } | null = null;

  /**
   * Liste des Rückblicks: alle Puzzles des Laufs; endete der Lauf mitten in einem Puzzle (Uhr abgelaufen, offener Lauf
   * archiviert), hängt dieses als „nicht beendet“ hinten an — es ist kein Versuch, kommt aber bei „Fehler nachspielen“
   * mit (1.086.0). Auch im Verlauf (der Server merkt es sich). Zwischengespeichert, damit das OnPush-Kind nicht bei
   * jedem Zeichnen ein neues Array bekommt.
   */
  get resultPuzzles(): EndlessResultPuzzle[] {
    const src = this.run.puzzles;
    const recorded = this.run.recorder.unfinished;
    const open = recorded && src[src.length - 1]?.puzzleId !== recorded.puzzleId ? recorded : null;
    const c = this.resultPuzzlesCache;
    if (c && c.src === src && c.len === src.length && c.open === open) return c.list;
    const list: EndlessResultPuzzle[] = src.map(a => ({
      puzzleNumber: a.puzzleNumber, puzzleId: a.puzzleId, rating: a.rating, solved: a.solved, themes: a.themes,
    }));
    if (open) {
      list.push({ puzzleNumber: src.length + 1, puzzleId: open.puzzleId, rating: open.rating, solved: false,
        themes: open.themes, unfinished: true });
    }
    this.resultPuzzlesCache = { src, len: src.length, open, list };
    return list;
  }

  /**
   * Rückweg zum Rückblick, bevor die Seite verlassen wird: im Verlauf `?session=ID`; direkt nach dem Lauf wird die
   * Zusammenfassung gesichert (wie beim Absprung in die Analyse) und die Adresse auf `?gameover=1` umgeschrieben —
   * so führt auch der Zurück-Knopf des Browsers wieder hierher statt in die Lauf-Übersicht.
   */
  private reviewReturnUrl(): string {
    const sid = this.run.lastSessionId();
    if (this.historyView && sid) return `/puzzles/endless?session=${sid}`;
    EndlessSessionRecorder.saveGameOverSnapshot(this.run.gameOverSnapshot());
    const url = '/puzzles/endless?gameover=1';
    this.location?.replaceState(url);
    return url;
  }

  /** Rückblick: Puzzle nochmal spielen — als Übung (`?practice=1`), die weder Wertung noch Statistik berührt. */
  replayReviewPuzzle(id: number): void {
    const from = this.reviewReturnUrl();
    this.router.navigate(['/puzzles', id], {
      queryParams: { practice: 1, single: 1, visualmode: this.visualizationMode, from },
    });
  }

  /**
   * „Fehler nachspielen“ (1.081.0): die verfehlten Puzzles des Laufs (+ das zuletzt offene, 1.086.0) nacheinander als Übung im Standard-Löser
   * (`?practice=1&queue=…`) — kein Timer, keine Leben, kein Bestwert, keine Wertung. Die Puzzles liegen aus der Kette
   * des Laufs schon vor und werden für den Löser abgelegt (offline spielbar); fehlende lädt er selbst.
   */
  replayMistakes(ids: readonly number[]): void {
    if (!ids.length) return;
    const known = [...this.run.chain, ...(this.puzzle ? [this.puzzle] : [])];
    stashPracticePuzzles(ids.map(id => known.find(p => p.id === id)).filter((p): p is PuzzleDto => !!p));
    const from = this.reviewReturnUrl();
    this.router.navigate(['/puzzles', ids[0]], {
      queryParams: { practice: 1, single: 1, queue: ids.join(','), visualmode: this.visualizationMode, from },
    });
  }

  /** Rückblick: Puzzle im Analysebrett öffnen (Stellung + Lösung; der Rückweg führt zum Rückblick). */
  analyzeReviewPuzzle(id: number): void {
    if (this.analyzingReviewId != null) return;
    this.analyzingReviewId = id;
    this.puzzleService.getById(id).subscribe({
      next: p => {
        this.analyzingReviewId = null;
        // Lichess-Form: der erste Zug ist der des Gegners → gelöst wird von der Seite, die in der FEN NICHT am Zug ist.
        const orientation = whiteToMove(p.fen) ? 'black' : 'white';
        const from = this.reviewReturnUrl();
        this.router.navigate(['/analysis'], {
          queryParams: endlessAnalysisQuery(p.fen, p.moves, orientation, from, this.analysisTitle(p)),
        });
      },
      error: () => {
        this.analyzingReviewId = null;
        this.snackbar.warn(this.translate.instant('endless.gameOver.analyzeFailed'));
        this.requestRender();
      },
    });
  }

  /** Lädt einen abgeschlossenen Lauf aus der History und zeigt ihn im Game-Over-Layout an
   * (gleiche Detail-Ansicht wie direkt nach Spielende). */
  private loadHistorySession(id: number): void {
    this.run.loadHistorySession(id, () => this.router.navigate(['/puzzles/endless/history']));
  }

  // --- Loading (Gauntlet: vordefinierte Kette) ---

  /** Lädt das aktuelle Ketten-Puzzle; am Kettenende wird verlängert/gewonnen (EndlessRunStore). */
  private loadCurrent(): void {
    if (this.run.timeUp()) return;   // Uhr abgelaufen: kein neues Puzzle mehr
    this.view.applySolveModeLevel();   // ein Umschalten der Spielweise greift ab diesem Puzzle
    this.state = 'LOADING';
    this.alternativeSolve = false;
    this.showEval = false;
    this.initialEval = '';
    this.currentEval = '';

    const next = this.run.currentPuzzle();
    if (!next) { this.run.handleChainEnd(); return; }
    this.onPuzzleLoaded(next);
  }

  private onPuzzleLoaded(puzzle: PuzzleDto): void {
    this.run.enterPuzzle(puzzle);   // Leben-Sperre lösen, Rating übernehmen
    // Bisher angezeigtes Puzzle als „vorheriges" merken (für Teilen-Dialog).
    if (this.puzzle && this.puzzle.id !== puzzle.id) this.previousPuzzleId = this.puzzle.id;
    this.puzzle = puzzle;
    this.setupPuzzle(puzzle);
  }

  // --- Puzzle setup ---

  /**
   * On-the-fly-Tipps für die Standard-Puzzles des Endless-Modus (identisch zum Standard-Solver) — zum
   * AKTUELL erwarteten Zug (jeder Zug, nicht nur der erste): Stufe 1 = Check-Capture-Threat-Hinweis je
   * Zugtyp, Stufe 2 = welche Figur zieht, Stufe 3 = der Zug (SAN).
   */
  override get availableHints(): string[] {
    return buildStagedHints(this.currentMoveHint, (k, p) => this.translate.instant(k, p) as string, this.translate.currentLang());
  }

  flagSaving = false;

  /** „Dumme Tipps" markieren/aufheben (jeder eingeloggte User; nur möglich, wenn schon ein Tipp aufgedeckt war). */
  toggleHintsFlag(): void {
    if (!this.puzzle || this.flagSaving) return;
    const next = !this.puzzle.hintsFlagged;
    this.flagSaving = true;
    this.puzzleService.flagPuzzleHints(this.puzzle.id, next).subscribe({
      next: () => {
        if (this.puzzle) this.puzzle.hintsFlagged = next;
        this.flagSaving = false;
        this.snackbar.success(this.translate.instant(next ? 'solver.hints.flagSaved' : 'solver.hints.flagCleared'), { duration: 2000 });
      },
      error: () => {
        this.flagSaving = false;
        this.snackbar.warn(this.translate.instant('solver.hints.flagError'), { duration: 3000 });
      }
    });
  }

  setupPuzzle(puzzle: PuzzleDto): void {
    this.clearTimedTimer();
    this.timedMissDone = false;
    this.reviewingWrongPuzzle = false;
    this.gaveUp = false;
    this.reviewMode = false;
    this.hintLevel = 0;
    // Tipps werden pro erwartetem Zug on-the-fly aus der aktuellen Stellung erzeugt (currentMoveHint).
    // Lös-Automat (Setup, Zug-Handling, Stockfish, Viz) aus BasePuzzleSolver.
    this.setupSolver(puzzle.fen, puzzle.moves, 0);
  }

  private puzzleSolved(alternative: boolean): void {
    this.alternativeSolve = alternative;
    this.state = 'SOLVED';
    // P-1: hat dieses Puzzle schon ein Leben gekostet (Fehlzug, Zurücksetzen, Retry nach dem Scheitern), ist das
    // Lösen Übung — kein „gelöst“ im Lauf und keine zweite Meldung.
    const counted = !this.run.puzzleLifeLost;
    if (counted) this.run.markSolved(this.puzzle);   // Serie + Lauf-Protokoll
    // Pro-Puzzle-Lösezeit JETZT festhalten (vor einer evtl. Nachfrage, die Zeit kosten würde).
    const perPuzzleSeconds = this.run.timer.puzzleSeconds();
    if (this.puzzle) this.last.remember(this.puzzle, this.orientation);   // überlebt den Auto-Advance
    this.favoriteTracker.refresh();
    this.run.syncActiveGame(this.run.chainIndex() + 1);   // Ergebnis steht → Fortsetzen beim NÄCHSTEN Puzzle
    this.updateBoard();

    // Auf Zeit: keine Durchsicht, keine Lösezeit-Nachfrage — kurz stehen lassen, dann sofort weiter (auch nach einer
    // alternativen Lösung; die Uhr läuft).
    if (this.run.timed) {
      if (counted) this.recordAttempt(true, perPuzzleSeconds);
      this.scheduleTimed(() => this.continueAfterSolve(), TIMED_SOLVED_PAUSE_MS);
      return;
    }
    this.enterSolutionReview();

    // Auffällig lange Lösezeit (Tab lag vermutlich offen) → nachfragen, bevor die Zeit gewertet wird;
    // der Dialog ist modal und blockiert „Weiter" dahinter. Aufzeichnen + Auto-Advance erst danach.
    let open = counted;   // einmal melden, auch wenn es schon beim Verdecken der Seite geschah
    const record = (seconds: number) => {
      if (!open) return;
      open = false;
      this.recordAttempt(true, seconds);
    };
    this.longSolve.resolve(perPuzzleSeconds, record).subscribe(seconds => {
      if (this.destroyed) return;
      record(seconds);

      // Bei alternativer Lösung NICHT auto-advancen — der Spieler wählt Weiter / Lösung zeigen.
      if (alternative) return;
      // Bei 0 Herzen (gelöstes Retry am tödlichen Puzzle) gibt es kein nächstes Puzzle mehr →
      // kein Countdown; „Weiter" führt über continueAfterSolve ins Game Over.
      if (this.run.lives() <= 0) return;
      // Kurzer, sichtbarer Countdown bis zum nächsten Puzzle — per „Weiter"-Klick überspringbar.
      this.startSolvedCountdown(() => this.continueAfterSolve());
    });
  }

  continueAfterSolve(): void {
    this.reviewMode = false;
    this.stopCountdown();
    this.cancelAutoAdvance();
    // 0 Herzen = Lauf vorbei. Das tödliche Puzzle darf per Retry nochmal gespielt werden,
    // aber ein gelöstes Retry belebt den Run NICHT wieder (kein Weiterspielen mit 0 Herzen).
    if (this.run.lives() <= 0) {
      this.run.finish('GAME_OVER');
      return;
    }
    this.run.advance();
  }

  continueAfterWrong(): void {
    this.reviewMode = false;
    this.reviewingWrongPuzzle = false;
    this.cancelAutoAdvance();
    if (this.run.lives() <= 0) {
      this.run.finish('GAME_OVER');
    } else {
      // Gauntlet: ein Fehler kostet ein Leben UND rückt zum nächsten (höheren) Ketten-Puzzle.
      this.run.advance();
    }
  }

  /** Aktuelles Puzzle (z.B. nach dem Aufgeben) im Analysemodus öffnen. */
  analyzeCurrentPuzzle(): void {
    this.cancelAutoAdvance();
    if (!this.puzzle) return;

    if ((this.state === 'FAILED' || this.reviewingWrongPuzzle) && this.run.lives() <= 0) {
      // Letztes Herz verloren → Run ist vorbei. Session jetzt aufzeichnen, Snapshot sichern
      // und nach der Analyse direkt zum Zusammenfassungs-Screen zurückkehren (gameover=1).
      this.run.finish('GAME_OVER');
      EndlessSessionRecorder.saveGameOverSnapshot(this.run.gameOverSnapshot());
      this.router.navigate(['/analysis'], {
        queryParams: endlessAnalysisQuery(this.puzzle.fen, this.puzzle.moves, this.orientation, '/puzzles/endless?gameover=1',
          this.analysisTitle(this.puzzle)),
      });
      return;
    }

    // Kein Vorrücken hier: hat das Puzzle ein Ergebnis (gelöst ODER gescheitert), steht der
    // gespeicherte Zeiger schon auf dem nächsten (puzzleSolved/loseLife/resetPuzzle), und resume=1
    // lädt nicht dasselbe Puzzle erneut. Früher rückte nur dieser Weg vor — und nur für FAILED; ein
    // gelöstes Puzzle kam nach der Analyse ein zweites Mal (doppelt gezählt), und der hier im
    // Speicher vorgerückte Index nahm die Lösezeit des alten Puzzles ins nächste mit.
    this.router.navigate(['/analysis'], {   // Rückkehr (?resume=1) setzt den laufenden Run fort (siehe ngOnInit)
      queryParams: endlessAnalysisQuery(this.puzzle.fen, this.puzzle.moves, this.orientation, '/puzzles/endless?resume=1',
        this.analysisTitle(this.puzzle)),
    });
  }

  /**
   * Das zuletzt gelöste Puzzle aufs AUFGABENBLATT — dieselbe Auswahl wie „♥ letztes Puzzle".
   * Geschickt wird die AUFGABEN-Stellung (der Gegnerzug ist eingespielt), nicht die rohe FEN.
   */
  sendLastToWorksheet(target: number | null): void {
    this.cancelAutoAdvance();
    if (!this.last.fen) return;
    const item = this.last.worksheetItem();
    this.worksheets.sendAndNotify(target, item ? [item] : []);
  }

  /** „Gemeinsam analysieren“ nach dem Lösen (1.103.0): Puzzle + Lösung in einen Raum, Stelle = Aufgabenstellung. */
  openRoom(): void {
    this.cancelAutoAdvance();
    if (!this.puzzle) return;
    const q = this.analysisTitle(this.puzzle);
    this.roomLauncher.open({
      title: joinRoomTitle(q['title'], q['sub']), fen: this.puzzle.fen, moves: this.puzzle.moves.split(' ').filter(m => m), ply: 1,
    });
  }

  /** Zuletzt gelöstes Puzzle im Analysemodus öffnen (auch nach dem Auto-Advance verfügbar). */
  reviewLastPuzzle(): void {
    this.cancelAutoAdvance();
    if (!this.last.fen) return;
    this.router.navigate(['/analysis'], {   // Rückkehr (?resume=1) setzt den laufenden Run fort (siehe ngOnInit)
      queryParams: endlessAnalysisQuery(this.last.fen, this.last.moves, this.last.orientation, '/puzzles/endless?resume=1',
        this.analysisTitle({ id: this.last.id, themes: this.last.themes })),
    });
  }

  /** Kopf des Analysebretts: „Puzzle #123", darunter Endlos-Modus · Wertung · Themen (2026-11-29). */
  private analysisTitle(p: { id: number | null; rating?: number; themes?: string }): Record<string, string> {
    const t = (k: string, o?: object) => this.translate.instant(k, o) as string;
    return puzzleAnalysisTitle(t, { ...p, mode: t('endless.config.title') });
  }

  /** Geplanten Auto-Advance verwerfen (Weiter, Zurücksetzen, Analyse, Aufgabenblatt, Durchsicht). */
  private cancelAutoAdvance(): void {
    if (this.autoAdvanceTimer) { clearTimeout(this.autoAdvanceTimer); this.autoAdvanceTimer = undefined; }
  }

  override get reviewTotal(): number {
    return this.puzzle ? this.puzzle.moves.split(' ').filter(m => m).length : 0;
  }

  override reviewNext(): void { this.stopCountdown(); this.cancelAutoAdvance(); this.reviewGoTo(this.reviewIndex + 1); }
  override reviewPrev(): void { this.stopCountdown(); this.cancelAutoAdvance(); this.reviewGoTo(this.reviewIndex - 1); }
  override reviewFirst(): void { this.cancelAutoAdvance(); super.reviewFirst(); }
  override reviewLast(): void { this.cancelAutoAdvance(); super.reviewLast(); }

  /** Nach alternativem (eigenem) Mattweg die vom Puzzle vorgesehene Lösung von vorne durchspielen. */
  override showOriginalSolution(): void { this.stopCountdown(); this.cancelAutoAdvance(); this.playSolutionFromStart(); }

  protected override reviewGoTo(index: number): void {
    if (!this.puzzle) return;
    // Gemeinsamer Review-Aufbau der Basisklasse (mit FEN-Guard) statt eigener Kopie.
    this.reviewGoToCore(this.puzzle.fen, this.puzzle.moves.split(' ').filter(m => m), index);
  }

  @ViewChild(PuzzleBoardComponent) private puzzleBoard?: PuzzleBoardComponent;
  protected override drawnShapes() { return this.puzzleBoard?.drawn() ?? []; }
  override presentView() { return this.screen === 'play' ? super.presentView() : null; }

  shortcuts(): ShortcutId[] { return this.state === 'SOLVED' || this.state === 'FAILED' ? this.reviewShortcuts() : []; }
  laterShortcuts(): LaterShortcuts { return { when: 'solved', keys: ['previous', 'next'] }; }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent): void {
    if (this.state !== 'SOLVED' && this.state !== 'FAILED') return;
    if (!isBoardHotkey(e)) return;
    this.reviewArrowKey(e);
  }

  private loseLife(): void {
    if (this.run.registerLoss(this.puzzle)) {   // Fehler-Rating, Sitzungs-Eintrag, Leben −1 (einmal je Puzzle)
      this.recordAttempt(false);
      this.run.saveAfterLoss();   // Fortsetzen beim NÄCHSTEN Puzzle bzw. bei 0 Leben kein Zombie-Spielstand
    }
    if (this.run.timed) { this.timedMiss(); return; }
    this.state = 'FAILED';
    this.favoriteTracker.refresh();
    this.updateBoard();
    this.showFailureOrHoldMate();
  }

  // --- Buttons ---

  onDepthChange(): void {
    if (this.config.stockfishDepth < 1) this.config.stockfishDepth = 1;
    if (this.config.stockfishDepth > 24) this.config.stockfishDepth = 24;
    this.saveConfig();
  }

  resetPuzzle(): void {
    if (!this.puzzle) return;
    this.aborted = true;
    this.cancelAutoAdvance();
    this.currentEval = '';
    this.initialEval = '';
    this.showEval = false;
    if (this.run.timed) {
      // Auf Zeit kein zweiter Versuch am selben Puzzle: Zurücksetzen = verfehlt, weiter zum nächsten.
      if (this.run.registerLoss(this.puzzle)) { this.recordAttempt(false); this.run.saveAfterLoss(); }
      this.timedMiss();
      return;
    }
    if (this.run.registerLoss(this.puzzle)) {
      // Buchführung IDENTISCH zum Fehlzug (loseLife): Fehler-Rating, Sitzungs-Eintrag,
      // Versuchs-Meldung und — der wichtigste Teil — das Sichern des laufenden Stands.
      // Vorher zeichnete NUR der 0-Leben-Fall auf: ein „Zurücksetzen" kostete ein Leben, das nie
      // beim Server ankam, also gab ein simples Neuladen es zurück (die Strafe war beliebig
      // wiederholbar). Ohne die Sitzungs-Einträge stimmte außerdem die Statistik des Laufs nicht,
      // und die fehlenden Fehler-Ratings verschoben die automatisch berechnete Schwelle.
      this.recordAttempt(false);
      if (this.run.lives() <= 0) {
        // 0 Lives = Run ist vorbei. Active-State (mit jetzt veralteten Werten) auf
        // dem Server loeschen, damit kein "Unfinished run | 0 lives"-Zombie zurueckbleibt.
        this.run.clearActiveGame();
        this.state = 'FAILED';
        this.updateBoard();
        this.enterSolutionReview();
        return;
      }
      this.run.syncActiveGame(this.run.chainIndex() + 1);   // Fortsetzen beim NÄCHSTEN Puzzle
    }
    this.setupPuzzle(this.puzzle);
  }

  giveUp(): void {
    this.abortSolver();
    this.gaveUp = true;
    this.loseLife();
    if (this.run.timed) return;   // auf Zeit geht es gleich weiter (keine Lösungs-Wiedergabe)
    // Wie Standard/Buch: die Lösung nach dem Aufgeben automatisch von vorne durchspielen.
    this.playSolutionFromStart();
  }

  /** Dasselbe Puzzle erneut versuchen. Kostet KEIN (weiteres) Leben — der Fehlversuch hat
   *  bereits eines gekostet. Auch beim letzten verlorenen Leben erlaubt: man darf das Puzzle,
   *  an dem der Run scheiterte, nochmal probieren (Lösen → Sudden-Death weiter, sonst „Weiter"
   *  führt ins Game Over). */
  retry(): void {
    if (!this.puzzle) return;
    this.currentEval = '';
    this.initialEval = '';
    this.showEval = false;
    this.setupPuzzle(this.puzzle);
  }

  onThresholdChange(): void { this.fasttrack.applyOverrides(this.config); }

  resetThreshold(which: number): void { this.fasttrack.reset(which === 1 ? 1 : 2, this.config); }

  /** `seconds` = zu wertende Lösezeit; default = gemessene Zeit (Fehlversuche), beim Lösen ggf. wegen
   *  überlanger Zeit gekappt (siehe {@link LongSolveService}). */
  private recordAttempt(solved: boolean, seconds?: number): void {
    if (!this.puzzle) return;
    if (!this.scored()) { this.run.leaveUnscored(); return; }
    const timeSpent = seconds ?? this.run.timer.puzzleSeconds();
    const log = this.moveLog.length > 0 ? JSON.stringify(this.moveLog) : undefined;
    const id = this.puzzle.id;
    const loggedIn = this.authService.isLoggedIn;
    const url = loggedIn ? `/api/puzzles/${id}/attempt` : `/api/puzzles/${id}/attempt/anonymous`;
    const body: Record<string, unknown> = {
      solved, timeSpentSeconds: timeSpent, moveLog: log ?? null, visualizationLevel: this.visualizationMode,
      evalShown: this.evalShown, vizShowCount: this.vizShowCount,
      hintsUsed: this.maxHintLevel,
      screenWidth: window.innerWidth, screenHeight: window.innerHeight,
    };
    if (!loggedIn) body['sessionId'] = this.puzzleService.ensureSessionId();
    // Offline gelöste Endless-Puzzles nicht verlieren → vormerken (Sync bei Reconnect).
    if (!navigator.onLine || this.offlineQueue.deferring) { this.offlineQueue.enqueue('POST', url, body); return; }
    const obs = loggedIn
      ? this.puzzleService.recordAttempt(id, solved, timeSpent, log, this.visualizationMode, this.evalShown, this.vizShowCount, this.maxHintLevel)
      : this.puzzleService.recordAnonymousAttempt(id, solved, timeSpent, log, this.visualizationMode, this.evalShown, this.vizShowCount, this.maxHintLevel);
    obs.subscribe({ error: () => this.offlineQueue.enqueue('POST', url, body) });
  }

  // --- localStorage ---

  protected saveConfig(): void {
    // Während eines Laufs (Tiefen-Regler im Spielbildschirm) den zuletzt gesicherten Spielstand
    // mitschicken: null heißt für den Server „kein offener Lauf" (siehe EndlessRunStore.saveConfig).
    this.run.saveConfig(this.screen === 'play' && !this.run.historyView() && this.run.lives() > 0);
  }
}
