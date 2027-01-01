import { PresentView } from '../../shared/present/present-frame';
import { AfterViewInit, Component, ElementRef, OnInit, OnDestroy, HostListener, ChangeDetectionStrategy, inject, signal, Injector, ViewChild } from '@angular/core';
import { solverCdr } from './solver-board-base';
import { CommonModule } from '@angular/common';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { ShareUnavailableComponent } from '../../shared/share-unavailable/share-unavailable.component';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { SnackbarService } from '../../core/snackbar.service';
import { BoardFsActionsComponent } from './board-fs-actions.component';
import { PuzzleBoardComponent } from './puzzle-board.component';
import { hasTrailingSolutionComment as computeHasTrailingComment } from './book-comment.util';
import { SharePuzzleDialogComponent } from './share-puzzle-dialog.component';
import { PuzzleStatusCardComponent } from './puzzle-status-card.component';
import { ReviewNavComponent } from './review-nav.component';
import { ChallengeFriendsComponent } from './challenge-friends.component';
import { PuzzleActionBarComponent } from './puzzle-action-bar.component';
import { ChallengeService } from '../../core/challenge.service';
import { PuzzleService, BookPuzzleDto } from './puzzle.service';
import { StockfishService } from './stockfish.service';
import { PreferencesService } from '../../core/preferences.service';
import { parseShareViewParams } from './board-theme.util';
import { DrawShape } from 'chessground/draw';
import { Key } from 'chessground/types';
import { parseAltMoves } from './alt-moves.util';
import { solveMarkEnd } from './solve-mark.util';
import { SolvePointRow, solvePointRow, SolveSplits } from './solve-point.util';
import { WoodpeckerSolvePointComponent } from './woodpecker-solve-point.component';
import { tryLoadFen, fenSideToMove } from './puzzle-move.util';
import { BookReviewController, ReviewFrame } from './book-review';
import { BasePuzzleSolver } from './base-puzzle-solver';
import { evalInWords } from './off-path-policy';
import { epForcedHintTexts, offPathHintTexts, offPathWarningText } from './solver-texts';
import { CourseService } from '../courses/course.service';
import { LongSolveService } from './long-solve.service';
import { isElementFullscreen } from '../../shared/fullscreen/fullscreen.util';
import { AuthService } from '../../core/auth.service';
import { CourseLanguageService, CourseRef } from '../courses/course-language.service';
import { labelOr } from '../courses/course-language.util';
import { loadDailyElapsed, saveDailyElapsed } from './daily-elapsed.util';
import { clearSolveElapsed, loadSolveElapsed, saveSolveElapsed } from './solve-elapsed.util';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { FavoritesService } from '../../core/favorites.service';
import { WorksheetService } from '../worksheets/worksheet.service';
import { FavoriteTracker } from './favorite-tracker';
import { openBookRef } from './book-share-ref';
import { WeeklyService } from '../weekly/weekly.service';
import { SolveMode, SolveModeService } from '../../core/solve-mode.service';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AdvanceKey, isBoardHotkey, isSpaceInEmptyMoveInput } from '../../shared/keyboard.util';
import { ShortcutId, isFirstKey, shortcutOf, LaterShortcuts, available } from '../../shared/shortcuts/shortcuts';
import { BookEndState, BookModeHost, BookModeStrategy } from './book-mode-host';
import { BookCourseMode } from './book-course-mode';
import { BookContextCardComponent } from './book-context-card.component';
import { BookCommentBlockComponent } from './book-comment-block.component';
import { BookBoardHintComponent } from './book-board-hint.component';
import { BookWeeklyMode } from './book-weekly-mode';
import { BookDailyMode } from './book-daily-mode';
import { BookStandaloneMode } from './book-standalone-mode';
import { BookSolveModeController } from './book-solve-mode';
import { BookLanguageController } from './book-language';
import { BookLastSolved, bookShareData } from './book-last-solved';
import { BookQuizController, QuizAnswer, parseBookQuiz } from './book-quiz';
import { BookQuizCardComponent } from './book-quiz-card.component';
import { staysAfterSolve } from './book-after-solve.util';
import { BookCommentView, VariationPreview } from './book-comment-view';
import { BookSettingsController } from './book-settings';
import { BookHints } from './book-hints';
import { BookWoodpeckerMode } from './book-woodpecker-mode';
import { WoodpeckerService } from '../woodpecker/woodpecker.service';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { WoodpeckerFinishService } from '../woodpecker/woodpecker-finish.service';
import { WoodpeckerStatsDialogComponent } from '../woodpecker/woodpecker-stats-dialog.component';
import { WoodpeckerDeadlinePrompt } from '../woodpecker/woodpecker-deadline-dialog.component';
import { bookDisplayName } from './book-title.util';
import { BookAnalysisJump } from './book-analysis-jump';
import { BookSwapView } from './book-swap-view';
import { BookSwapNoteComponent } from './book-swap-note.component';
import { swapEvalText } from './swap-colors.util';
import { singleColumnSignal } from '../../shared/fullscreen/single-column';
import { BookCommentFit } from './book-comment-fit';
import { publicOrigin } from '../../core/partner-site';

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-book-puzzle',
  standalone: true,
  imports: [
    ShareUnavailableComponent, CommonModule, MatCardModule, MatButtonModule, MatIconModule, MatDialogModule,
    PuzzleBoardComponent, BoardFsActionsComponent,
    TranslatePipe, PuzzleStatusCardComponent, ReviewNavComponent, ChallengeFriendsComponent, PuzzleActionBarComponent,
    BookContextCardComponent, BookCommentBlockComponent, BookBoardHintComponent, LoadErrorComponent,
    WoodpeckerSolvePointComponent, BookQuizCardComponent, BookSwapNoteComponent,
  ],
  templateUrl: './book-puzzle.component.html',
  styleUrls: ['./book-puzzle.component.scss'],
})
export class BookPuzzleComponent extends BasePuzzleSolver<BookEndState> implements OnInit, AfterViewInit, OnDestroy, BookModeHost {
  // state, boardFen, orientation, turnColor, dests, lastMove, isCheck, chess, solutionMoves,
  // moveIndex, startPly, autoAdvanceTimer, aborted, onSolutionPath, alternativeSolve,
  // mouseslipUsed, visualizationMode, vizMoves → BasePuzzleSolver
  puzzle: BookPuzzleDto | null = null;

  // Kursmodus: Komponente wird über /courses/:bookId/:mode aufgerufen und arbeitet ein
  // Buch puzzleweise durch; Fortschritt liegt user-bezogen in der DB (Zustand + Logik: BookCourseMode).
  inCourse = false;
  // Wochenpost-Modus: /weekly/:weeklyId — Puzzles eines Posts sequenziell durchspielen (BookWeeklyMode).
  inWeekly = false;
  // Woodpecker: /woodpecker/:planId/solve — dieselbe Oberfläche wie im Kurs, Aufgaben + Wertung vom Plan (BookWoodpeckerMode).
  inWoodpecker = false;
  /** Modus-Strategien (Zerlegung Z18): Laden der nächsten Aufgabe, Ergebnis melden, Navigation je Modus. */
  readonly course: BookCourseMode;
  readonly weekly: BookWeeklyMode;
  readonly daily: BookDailyMode;
  readonly book: BookStandaloneMode;
  readonly woodpecker: BookWoodpeckerMode;
  private readonly cdr = solverCdr();
  /** Angular 22: nach Timern/Stockfish/chessground die Ansicht selbst vormerken (siehe SolverBoardBase.requestRender). */
  protected override requestRender(): void { this.cdr?.markForCheck(); }

  readonly woodpeckerService = inject(WoodpeckerService);
  private readonly injector = inject(Injector);
  private get woodpeckerFinish(): WoodpeckerFinishService { return this.injector.get(WoodpeckerFinishService); }
  /** „Frist um – verlängern oder abschließen?“ (1.007.0); optional, damit schlanke Test-Injektoren ohne ihn auskommen. */
  readonly woodpeckerDeadline = inject(WoodpeckerDeadlinePrompt, { optional: true }) ?? undefined;

  /** Spielweise (Training/Einfach) für Kurs, Tagespuzzle und Buch-Puzzle — der Wochenpost hat seine eigene Abfrage. */
  readonly solveModes: BookSolveModeController;
  /** Sprache der Kurs-Kommentare (Kurs-Übersetzung, Stufe C). */
  readonly lang: BookLanguageController;
  /** Zuletzt gelöstes Puzzle (analysieren / ♥ / teilen / Aufgabenblatt), überlebt den Auto-Advance. */
  readonly lastSolved = new BookLastSolved();
  /** Woodpecker-Zyklus mit vertauschten Farben: gespiegelte Kopie zum Lösen, das Original für den Kommentar danach. */
  readonly swap = new BookSwapView(this);
  /** Sprünge ins Analysebrett und in einen Analyseraum. */
  readonly jump: BookAnalysisJump;
  /** Info-/Zug-Kommentar: geltende Absätze, Zug-Chips, Fenster für lange Kommentare. */
  readonly comments: BookCommentView;

  private dailySub?: Subscription;
  private courseSub?: Subscription;

  stockfishDepth = 16;
  boardTheme = 'brown';
  pieceSet = 'cburnett';
  /** Einstellungen (Startwerte, Dialog, Speichern je Wert). */
  readonly settings: BookSettingsController;

  // elapsedSeconds / Stoppuhr / start-/stopTimer / formatTime: jetzt in BasePuzzleSolver (geteilt).

  /** Die zu wertende Lösezeit — i.d.R. = elapsedSeconds, bei „war weg" auf den Schwellwert gekappt. */
  solveSeconds = 0;
  /** alternative-Flag des aktuellen Solves (gelesen von finalizeSolve). */
  private solveAlternative = false;

  /** Tipps: vorberechnete bzw. on-the-fly gestufte, „Tipps melden“. */
  readonly hints: BookHints;
  override get availableHints(): string[] { return this.hints.available(this.atFirstSolverMove, this.currentMoveHint); }

  /** True nach Give Up. Status-Panel zeigt einen Hinweis statt "Your turn!". */
  gaveUp = false;

  // Review-Modus „Ganze Partie" vs. Lösungs-Step-Through (komponentenspezifisch;
  // reviewMode/reviewIndex in BasePuzzleSolver).
  solutionReview = false;

  /** Kommentar des zuletzt durchgespielten Zugs (Bücher kommentieren oft jeden Zug). Wird im
   *  Review/Durchspielen passend zur aktuellen Stellung gesetzt; null = kein Kommentar hier. */
  moveComment: string | null = null;
  /** Board-Annotationen (Chessable-Pfeile/Feld-Markierungen) zum aktuellen Review-Zug — ans Brett gebunden. */
  reviewShapes: DrawShape[] = [];
  /** Durchsicht (Ganze Partie / Lösung) und Brett-Annotationen je Halbzug — reine Logik in `book-review.ts`. */
  private readonly review = new BookReviewController();

  /** Standalone-Buch-Puzzle (/puzzles/book/:id) — nicht Kurs-/Wochenpost-Kontext. */
  get standalone(): boolean { return !this.inCourse && !this.inWeekly && !this.inWoodpecker; }
  /** Buch-Navigation (nächstes/zufälliges im selben Buch) anbieten — entfällt für ein direkt
   *  geteiltes Einzel-Puzzle (`?single=1`), im Tagespuzzle (Datums-Navigation) und ohne Leserecht am Buch. */
  get browseInBook(): boolean { return this.standalone && !this.isDaily && !this.singlePuzzle && !this.bookLocked; }
  /** Einzeln geöffnete Aufgabe, deren Buch man nicht durchlaufen darf: es gibt kein „nächstes“ (der Server
   *  antwortete 404). Fehlt die Angabe (offline gespeichertes Buch), gilt das Buch als offen. */
  get bookLocked(): boolean { return this.standalone && !this.isDaily && this.puzzle?.canBrowseBook === false; }
  loadError = false;
  loadErrorCause: unknown = null;
  /** Monotone Epoche je Ladevorgang (Buch/Kurs/Daily/Wochenpost). Schnelle Navigation kann
   *  mehrere Lade-Requests gleichzeitig in der Luft haben; eine ältere, langsamer auflösende
   *  Antwort darf das inzwischen geladene Puzzle nicht überschreiben → wird per Epoche verworfen. */
  loadEpoch = 0;
  retryFn: (() => void) | null = null;
  /** Direkt geteiltes Einzel-Puzzle (Teilen-Link `?single=1`): nach dem Lösen am Puzzle stehen
   *  bleiben statt automatisch weiterzuspringen, und keine Buch-Navigation anbieten. */
  singlePuzzle = false;
  /** „Geliebtes Puzzle"-Zustand (Herz). In Wochenpost-Modus deaktiviert (keine echte Id). */
  readonly favoriteTracker: FavoriteTracker;

  get isLoggedIn(): boolean { return this.auth.isLoggedIn; }

  // ===== Wirt der Modus-Strategien (BookModeHost) =====
  /** Höchste aufgedeckte Tipp-Stufe des aktuellen Versuchs (gemeldet als hintsUsed). */
  get hintsUsed(): number { return this.maxHintLevel; }
  /** Frischer Ladevorgang: Uhr anhalten und auf 0, Alternativ-/Aufgeben-Marker zurück. */
  resetForLoad(): void {
    this.stopTimer();
    this.elapsedSeconds = 0;
    this.alternativeSolve = false;
    this.gaveUp = false;
  }

  get displayBookName(): string { return bookDisplayName(this.puzzle); }

  constructor(
    readonly puzzleService: PuzzleService,
    stockfish: StockfishService,
    readonly prefs: PreferencesService,
    private route: ActivatedRoute,
    readonly dialog: MatDialog,
    readonly courseService: CourseService,
    readonly weeklyService: WeeklyService,
    readonly router: Router,
    readonly translate: TranslateService,
    readonly auth: AuthService,
    readonly snackbar: SnackbarService,
    readonly offlineQueue: OfflineQueueService,
    readonly challengeService: ChallengeService,
    private longSolve: LongSolveService,
    private favorites: FavoritesService,
    readonly solveMode: SolveModeService,
    private worksheets: WorksheetService,
    readonly courseLang: CourseLanguageService,
  ) {
    super(stockfish);
    this.course = new BookCourseMode(this);
    this.weekly = new BookWeeklyMode(this);
    this.daily = new BookDailyMode(this);
    this.book = new BookStandaloneMode(this);
    this.woodpecker = new BookWoodpeckerMode(this);
    this.solveModes = new BookSolveModeController(this);
    this.lang = new BookLanguageController(this);
    this.jump = new BookAnalysisJump(this);
    this.comments = new BookCommentView(this);
    this.hints = new BookHints(this);
    // Wochenpost-Puzzles haben keine echte BookPuzzle-Id (Index) → nie favorisierbar.
    this.favoriteTracker = new FavoriteTracker(
      this.favorites, 'book',
      () => this.puzzle?.id, () => this.lastSolved.id,
      () => this.isLoggedIn && !this.inWeekly && !this.foreignOwnGame,
    );
    this.settings = new BookSettingsController(this);
    this.settings.load();
    this.loadSettingsOpen();
    this.stockfish.init().catch(() => {});
  }

  // ===== Sprache der Kommentare (BookLanguageController) — für die Modus-Strategien =====
  get langRef(): CourseRef | null { return this.lang.ref; }
  get requestLang(): string | null { return this.lang.requestLang; }
  afterLineLoaded(p: BookPuzzleDto, sentLang: string | null): void { this.lang.afterLineLoaded(p, sentLang); }
  /** Im Durchklicken die angezeigte Stelle neu ziehen (Kommentar nach einem Sprachwechsel). */
  redrawReview(): void {
    if (!this.reviewMode) return;
    if (this.solutionReview) this.solutionReviewGoTo(this.reviewIndex);
    else this.reviewGoTo(this.reviewIndex);
  }

  /** Angezeigter Titel/Kapitel der Linie: die Übersetzung, sonst das Original (Schlüssel bleiben). */
  get titleDisplay(): string | null { return labelOr(this.puzzle?.titleLabel, this.puzzle?.title); }
  get chapterDisplay(): string | null { return labelOr(this.puzzle?.chapterLabel, this.puzzle?.chapter); }

  /** Aufgabe aus der Partie eines anderen (Teilen-Link, Challenge) — kommt ohne ihre Herkunft: spielen ja, favorisieren nein. */
  get foreignOwnGame(): boolean { return !!this.puzzle?.needsShareLink && !this.puzzle.bookFileName; }

  sharePuzzle(): void {
    if (!this.puzzle) return;
    this.dialog.open(SharePuzzleDialogComponent, {
      data: bookShareData(publicOrigin(), this.puzzle.id, this.lastSolved.id, this.weekly.id,
        this.inWeekly, this.isLoggedIn, { current: this.puzzle.needsShareLink, previous: this.lastSolved.needsShareLink }),
      width: '400px',
      maxWidth: '94vw',
    });
  }

  /** Die zuletzt gelöste Linie aufs AUFGABENBLATT — dieselbe Auswahl wie „♥ letztes Puzzle". */
  sendLastToWorksheet(target: number | null): void {
    this.stopCountdown();
    if (!this.lastSolved.fen) return;
    const item = this.lastSolved.worksheetItem(this.course.bookId);
    this.worksheets.sendAndNotify(target, item ? [item] : []);
  }

  // ===== Hooks für BasePuzzleSolver =====
  protected override get depth(): number { return this.stockfishDepth; }
  protected override get stockfishErrorContinues(): boolean { return false; }  // Buch: Fehlzug → verloren

  protected override onSetupStart(): void { this.settings.applyThemeForSetup(); }

  protected override onSolvingBegins(): void {
    // Tagespuzzle/Kurs: früher verbrachte (aktive) Zeit fortführen — wer die Seite mitten im Lösen
    // verlässt oder neu lädt, zählt kumuliert weiter statt bei 0 (Daily: fair für die „schnellster
    // Löser"-Wertung; Kurs: ehrliche Kurs-/Trainingszeit-Statistik).
    const courseKey = this.course.elapsedKey;
    this.startTimer(this.isDaily && this.daily.date ? loadDailyElapsed(this.daily.date)
      : courseKey ? loadSolveElapsed(courseKey) : 0);
  }

  /** Zwischenstand der Lösezeit im Sekunden-Tick persistieren (für den Wiederbesuch/Refresh). */
  protected override onTimerTick(): void { this.persistElapsed(); }

  /** Lösezeit des Tagespuzzles bzw. der Kurs-Aufgabe für den Wiederbesuch festhalten. */
  private persistElapsed(): void {
    if (this.isDaily && this.daily.date) { saveDailyElapsed(this.daily.date, this.elapsedSeconds); return; }
    const courseKey = this.course.elapsedKey;
    if (!courseKey) return;
    if (this.elapsedSeconds > 0) saveSolveElapsed(courseKey, this.elapsedSeconds);
    else clearSolveElapsed(courseKey);   // Uhr auf 0 gesetzt: der alte Stand darf nicht wiederkommen
  }

  protected override get clockLocked(): boolean { return this.modeStrategy.clockLocked; }
  protected override restartClock(): void {
    super.restartClock();
    for (const split of Object.values(this.splits)) split.seconds = 0;
  }

  protected override get offPathWarnThreshold(): number { return this.prefs.offPathWarnMoves; }
  protected override onOffPathWarning(): void {
    this.snackbar.info(offPathWarningText(this.t, this.startWasBalanced(), this.playerEvalDisplay()),
      { action: 'common.ok', duration: 7000 });
  }
  private readonly t = (k: string, p?: object) => this.translate.instant(k, p) as string;
  protected override onAlternativeMove(_userUci: string): void {
    this.snackbar.info(this.translate.instant('book.alternativeMove'), { duration: 3000 });
  }
  protected override onOtherMate(): void {
    this.snackbar.info(this.translate.instant('book.alsoMate'), { duration: 3000 });
  }
  protected override onRestOtherMove(): void {
    this.snackbar.info(this.translate.instant('book.rest.otherMove'), { duration: 3000 });
  }
  protected override get epForcedHints(): string[] { return epForcedHintTexts(this.t); }
  /** Abseits der Lösung mit Rücksprung ({@link canReturnToLine}): Zustandszeile über „Zurück zur Lösung“ — nah an der
   *  Buchlinie „Auch gut (−1,1 statt −1,3) — zurück zur Buchlösung?“, sonst „… du stehst aber noch auf Gewinn“. Sie
   *  gehört NICHT zur Tipp-Leiter: die bleibt die des erwarteten Zugs (Stufe und Gesamtzahl unverändert, Meldung
   *  2026-12-01: der Zähler sprang von „1/3“ auf „1/1“). Null ohne Rücksprung. */
  get returnToLineNote(): string | null {
    const kind = this.returnToLineKind;
    if (kind === 'close') {
      const ev = this.backOfferEvals;
      const now = ev && evalInWords(ev.now, this.orientation, this.t), book = ev && evalInWords(ev.book, this.orientation, this.t);
      return now && book ? this.t('puzzles.offPath.alsoGood', { now, book }) : this.t('puzzles.offPath.alsoGoodPlain');
    }
    return kind === 'winning' ? this.t('puzzles.offPath.stillWinning') : null;
  }
  /** Abseits der Lösung, als Fehlversuch gewertet: die gestuften „falsch abgebogen“-Tipps. */
  protected override get offPathHints(): string[] { return offPathHintTexts(this.t, this.offPathUserMoveNumber); }
  /** Buch/Kurs/Woodpecker/Wochenpost/Tagespuzzle: abgewichen, aber nah an der Buchlinie oder noch auf Gewinn →
   *  „Zurück zur Lösung“ ohne Verlust ({@link backToLineOffer}). */
  protected override get freeReturnToLine(): boolean { return true; }
  protected override get slipForgiver(): BookWoodpeckerMode | null { return this.inWoodpecker ? this.woodpecker : null; }
  /** Neuladen/Schließen statt Mausrutscher: der zurückgehaltene Fehlversuch zählt. */
  @HostListener('window:pagehide')
  onPageHide(): void { if (this.slipHold) this.woodpecker.whileLeaving(() => this.flushWrongReport()); }

  /** Die Aufgabe wird verlassen oder neu aufgesetzt (Überspringen, Blättern, Sprache, Spielweise …): ein wegen
   *  „noch auf Gewinn“ aufgeschobener Fehlzug wird jetzt gemeldet — wie vor „Zurück zur Lösung“ sofort beim Fehlzug. */
  leaveAttempt(): void { this.flushWrongReport(); }

  protected override handleSolved(alternative: boolean): void {
    this.state = 'SOLVED';
    this.stopTimer();
    this.updateBoard();
    this.rememberLastSolved();
    this.enterSolutionReview();
    this.solveAlternative = alternative;
    this.recordSolved(() => this.finalizeSolve());
  }

  /** Für „Letztes Puzzle analysieren"/„Letztes teilen" merken (überlebt den Auto-Advance, per sessionStorage
   *  auch die Navigation zu /analysis und zurück; Wochenpost ohne Id und ohne Persistenz). */
  private rememberLastSolved(): void {
    const source = this.swap.source;   // vertauschte Farben: gemerkt wird das Original, wie es im Buch steht
    if (source) this.lastSolved.remember(source, this.swap.showsSwapped ? this.otherSide : this.orientation, this.startPly, this.inWeekly);
    this.favoriteTracker.refresh();
  }

  override stopCountdown(): void { super.stopCountdown(); }   // auch für BookAnalysisJump

  private get otherSide(): 'white' | 'black' { return this.orientation === 'white' ? 'black' : 'white'; }

  /** Vertauschte Farben: Originalstellung mit Kommentar aufs Brett, an derselben Stelle der Lösung, und zurück. */
  toggleOriginal(): void {
    this.stopCountdown();
    this.clearSolutionPlay();
    const shown = this.swap.toggle();
    if (!shown) return;
    this.orientation = this.otherSide;
    this.review.setShapes(shown.moveShapes);
    const evals = [this.initialEval, this.currentEval].map(swapEvalText);
    this.dropEval();
    [this.initialEval, this.currentEval] = evals;
    this.solutionHidden = false;
    if (this.reviewMode) this.redrawReview(); else this.showSolution();
    // An dieser Stelle kein Kommentar: dorthin, wo einer steht (Einleitung vorne, sonst alle Züge am Ende).
    if (this.swap.showsOriginal && this.comments.lines.length === 0) this.reviewStep(shown.comment?.trim() ? -this.reviewIndex : this.reviewTotal - this.reviewIndex);
  }

  /** Gelöst melden (einmal je Durchgang), dann `then`. */
  private recordSolved(then: () => void): void {
    // Auffällig lange Lösezeit (Tab lag vermutlich offen) → nachfragen, bevor gewertet wird; der
    // Dialog ist modal und blockiert „Weiter" dahinter. Aufzeichnen + Auto-Advance erst danach.
    const record = (seconds: number) => {
      this.solveSeconds = seconds;
      this.recordAttempt(true);
      this.track(true);   // „Track solves": Erstversuch gelöst
    };
    this.longSolve.resolve(this.elapsedSeconds, record).subscribe(seconds => {
      if (this.destroyed) return;
      record(seconds);
      then();
    });
  }

  /** „✔“-Zug gespielt (Wunsch 07.12.2026): Uhr aus, Versuch jetzt werten und speichern, dann den Rest abfragen. */
  protected override onSolveMark(solved: boolean, proceed: () => void): void {
    this.stopTimer();
    if (solved) {
      this.rememberLastSolved();
      this.recordSolved(proceed);
      return;
    }
    this.favoriteTracker.refresh();
    this.recordFailed();
    proceed();
  }

  /** Rest zu Ende gespielt oder übersprungen: Endzustand wie ohne Rest, gewertet wurde schon am „✔“. */
  protected override onRestEnd(played: boolean): void {
    const at = this.moveIndex - Math.max(0, this.startPly);
    this.restPlayed = played;
    this.state = this.solvedWithAllHints ? 'FAILED' : 'SOLVED';
    this.updateBoard();
    this.enterSolutionReview();
    if (!played) this.solutionReviewGoTo(at);   // dort weiterblättern, wo die Abfrage stand
    this.solveAlternative = this.alternativeSolve;
    if (this.state === 'SOLVED') this.finalizeSolve();
  }

  /** „Rest zeigen“ (Wunsch 08.12.2026): die übrigen Züge ab der erreichten Stelle vorspielen, wie nach „Aufgeben“. */
  showRest(): void {
    if (!this.restPhase) return;
    this.skipRest();
    this.playReviewFrom(this.reviewIndex, i => this.solutionReviewGoTo(i));
  }

  /** „Nächstes Puzzle“ mitten im Rest. */
  restNext(): void {
    this.skipRest();
    this.failedNext();
  }

  /** Auto-Advance nach dem Lösen — oder stehen bleiben ({@link staysAfterSolve}). */
  private finalizeSolve(): void {
    if (staysAfterSolve({
      boardFullscreen: isElementFullscreen(), alternative: this.solveAlternative, single: this.singlePuzzle || this.bookLocked, daily: this.isDaily,
      trailingComment: this.hasTrailingSolutionComment || this.swap.holdsForComment,
      restOpen: this.restUnplayed || this.solveEnd === this.solutionMoves.length - 1,
    })) return;
    // Einheitlicher Auto-Advance: nach kurzem Countdown zum nächsten (kontextabhängig Kurs/Wochenpost/Standalone);
    // per „Weiter"-Klick sofort überspringbar.
    this.startSolvedCountdown(() => this.solvedAutoNext());
  }

  /** Gibt es nach dem letzten Zug der Linie noch einen (Abschluss-)Kommentar? (0-basierter Schlüssel
   *  des letzten Halbzugs in `moveComments`). Steuert, dass am Ende nicht auto-weitergesprungen wird. */
  private get hasTrailingSolutionComment(): boolean {
    return computeHasTrailingComment(this.puzzle?.moves, this.swap.source?.moveComments);
  }
  /** Der Rest nach dem „✔“ ist zu Ende gespielt. */
  private restPlayed = false;
  /** Gelöst, aber der Rest nach dem „✔“ ist nicht gespielt (übersprungen oder vorher anders mattgesetzt). */
  private get restUnplayed(): boolean { return this.state === 'SOLVED' && this.solveEnd != null && !this.restPlayed; }

  /** Nächstes Puzzle je nach Modus (Auto-Advance-Ziel). */
  solvedAutoNextPublic(): void { this.solvedAutoNext(); }
  private solvedAutoNext(): void {
    this.clearSolutionPlay();
    if (this.singlePuzzle || this.bookLocked) return;   // Direkt geteiltes Einzel-Puzzle, gesperrtes Buch: stehen bleiben
    if (this.isDaily) { this.goToRandomPuzzles(); return; }   // Tagespuzzle: weiter mit Zufallspuzzles
    this.modeStrategy.next();
  }

  /** Strategie des aktiven Modus mit eigener Puzzle-Folge (Tagespuzzle läuft über `book`, navigiert aber per Datum). */
  private get modeStrategy(): BookModeStrategy {
    return this.inCourse ? this.course : this.inWeekly ? this.weekly : this.inWoodpecker ? this.woodpecker : this.book;
  }

  /** Versuch an alle Modi melden — jede Strategie prüft selbst, ob sie zuständig ist (Reihenfolge wie bisher). */
  private recordAttempt(solved: boolean): void {
    this.woodpecker.recordAttempt(solved);
    if (!this.scored()) return;
    this.course.recordAttempt(solved);
    this.weekly.recordAttempt(solved);
    this.book.recordAttempt(solved);
  }

  private track(solved: boolean): void { if (this.scored()) this.book.recordTrack(solved); }

  // ===== Tagespuzzle (Datum statt Buch, BookDailyMode) =====
  get isDaily(): boolean { return this.daily.date != null; }

  /** P-1: der erste Fehlzug ist der gewertete Fehlversuch — Kurs, Wochenpost, Tagespuzzle/Einzel-Buch und „Track
   *  solves“ melden ihn sofort. Die Strategien halten ihre Sperre bis zum nächsten Puzzle (siehe {@link setupPuzzle}):
   *  Zurücksetzen, „Nochmal“ und Mausrutscher melden danach nichts, ein späteres Lösen zählt nicht als gelöst. */
  protected override onFirstWrongMove(seconds?: number): void { this.recordFailed(seconds); }

  protected override handleFailed(): void {
    this.state = 'FAILED';
    this.stopTimer();
    this.updateBoard();
    this.favoriteTracker.refresh();
    this.showFailureOrHoldMate();
    this.recordFailed();
  }

  private recordFailed(seconds = this.elapsedSeconds): void {
    this.solveSeconds = seconds;
    this.recordAttempt(false);
    this.track(false);   // „Track solves": Erstversuch nicht gelöst (Fehlzug)
  }

  ngOnInit(): void {
    // Optionale Anzeige-Overrides aus dem (geteilten) Link anwenden, BEVOR das Puzzle aufgebaut wird
    // (onSetupStart liest themeMode, der Solver-Setup liest visualizationMode). Gilt für alle Modi.
    this.applyShareViewOverrides();

    // „Letztes Puzzle" (analysieren / ♥ / teilen) über Navigation zu /analysis hinweg wiederherstellen —
    // ohne Persistenz wird `lastSolvedPuzzleId` beim Component-Destroy null und die Knöpfe verschwinden.
    // Nicht im Wochenpost: der Eintrag gehört zu Buch/Kurs, dort wäre er nicht das „letzte Puzzle".
    const weeklyIdParam = this.route.snapshot.paramMap.get('weeklyId');
    if (!weeklyIdParam && this.lastSolved.restore()) this.favoriteTracker.refresh();

    if (weeklyIdParam) {
      this.inWeekly = true;
      this.weekly.id = Number(weeklyIdParam);
      this.weekly.load();
      return;
    }

    const planIdParam = this.route.snapshot.paramMap.get('planId');
    if (planIdParam) {
      this.inWoodpecker = true;
      const recapId = this.route.snapshot.paramMap.get('recapId');
      this.woodpecker.start(Number(planIdParam), recapId ? Number(recapId) : null);
      return;
    }

    const bookIdParam = this.route.snapshot.paramMap.get('bookId');
    const modeParam = this.route.snapshot.paramMap.get('mode');
    if (bookIdParam && modeParam) {
      this.inCourse = true;
      // Reaktiv auf die Kurs-Params hören → der Schnellwechsel zum verknüpften Kurs (Buch↔Workbook)
      // und Browser zurück/vor laden neu, ohne die Komponente neu aufzubauen (Snapshot würde nicht
      // erneut feuern). paramMap emittiert den aktuellen Stand synchron → Erst-Load wie bisher.
      this.courseSub = this.route.paramMap.subscribe(pm => { this.flushWrongReport(); this.course.start(pm); });
      return;
    }

    if (this.route.snapshot.paramMap.has('date')) {
      // Reaktiv auf den :date-Param hören: prev/next-Daily (und Browser zurück/vor) wechseln
      // nur den Param, ohne die Komponente neu aufzubauen → Snapshot würde nicht neu laden.
      this.dailySub = this.route.paramMap.subscribe(pm => {
        this.flushWrongReport();
        const d = pm.get('date');
        if (d) this.daily.load(d);
      });
      return;
    }

    const idParam = this.route.snapshot.paramMap.get('id');
    if (idParam) {
      // Aus einer Freundes-Challenge geöffnet (nur Standalone-Buch-Modus) → Ergebnis zurückmelden.
      const challengeParam = this.route.snapshot.queryParamMap.get('challengeId');
      if (challengeParam) this.book.challengeId = Number(challengeParam) || null;
      // Direkt geteiltes Einzel-Puzzle (Teilen-Link `?single=1`) → am Ende stehen bleiben, nicht
      // weiterspringen UND Erstversuche immer mitzählen + anzeigen (kein separates Opt-in mehr).
      this.singlePuzzle = this.route.snapshot.queryParamMap.get('single') === '1';
      this.book.trackSolves = this.singlePuzzle;
      // Direkt geteiltes Einzel-Puzzle: kein Trainingsbereich → keine Spielweisen-Abfrage.
      if (this.singlePuzzle) this.solveModes.suppressed = true;
      const id = openBookRef(idParam);
      if (this.book.trackSolves) this.book.loadSharedCounts(id);
      this.book.load(id);
    }
  }

  /**
   * Transiente Anzeige-Overrides aus dem Link (`?crazy=1`, `?visualmode=0–4`) — verändert keine
   * gespeicherten Einstellungen. Praktisch, um ein geteiltes Puzzle als Blind-/Crazy-Variante zu
   * verlinken (Parameter manuell an den Teilen-Link anhängen).
   */
  private applyShareViewOverrides(): void {
    const ov = parseShareViewParams(this.route.snapshot.queryParamMap);
    if (ov.themeMode) this.themeMode = ov.themeMode;
    if (ov.visualization != null) {
      this.visualizationMode = ov.visualization;
      // Ansicht per Link festgelegt → nicht nach der Spielweise fragen (die Wahl steckt im Link).
      this.solveModes.suppressed = true;
    }
    // Challenge/Revanche: „schau dir das an"-Kontext aus einem Link, kein Trainingsbereich.
    const q = this.route.snapshot.queryParamMap;
    if (q.get('challengeId') || q.get('revengeUserId')) this.solveModes.suppressed = true;
    this.anarchyForcedByUrl = !!ov.enPassantForced;   // Anarchy per URL: e.p. immer forciert (sonst folgt es der Einstellung)
    if (ov.crazyPieceMode) this.crazyPieceMode = ov.crazyPieceMode;   // ?anarchy=max+1 → Feld bestimmt Stil
  }

  ngOnDestroy(): void {
    this.commentFit.stop();
    this.longSolve.leave();    // offene Zeit-Nachfrage: Versuch jetzt melden
    this.flushWrongReport();   // Seite mitten im Abseits verlassen: aufgeschobener Fehlzug zählt
    this.destroyed = true;
    this.loadEpoch++;          // noch laufende Ladeanfragen entwerten: sie fragten sonst über der nächsten Seite (K13)
    this.weekly.leave();
    this.solveModes.leave();
    this.dailySub?.unsubscribe();
    this.courseSub?.unsubscribe();
    this.stopTimer();
    // Tagespuzzle/Kurs mitten im Lauf verlassen → finalen Stand für den Wiederbesuch festhalten.
    // NUR bei offenem Lauf (isSolving, nicht im Rest nach dem „✔“): nach SOLVED/FAILED ist der Versuch erfasst und der Eintrag
    // gelöscht — ein Speichern hier würde ihn wieder aufleben lassen.
    if (this.isSolving && !this.restPhase) this.persistElapsed();
    this.releaseSolver();   // bricht auch die Lösungs-Wiedergabe ab
  }

  /** Brett-Vorschau einer angeklickten Kommentar-Variante (überlagert boardFen/lastMove); null = aus. */
  variationPreview: VariationPreview | null = null;
  /** Kurs-Fortschritt (ganzes Buch + Kapitel) aufgeklappt? Zu bis zum ⓘ neben der Sprachwahl (Wunsch 2026-10-20). */
  readonly statsOpen = signal(false);
  /** Einspaltig (< 900 px, Brett oben, DESIGN 4.2): der Zug-/Aufgaben-Kommentar steht direkt unter dem Brett statt
   *  hinter der Kontext-Karte (Woodpecker am Handy, Wunsch 2026-12-01). Ab 900 px bleibt er in der Seitenspalte —
   *  außer im App-Vollbild hochkant, das ist ebenfalls einspaltig ({@link singleColumnSignal}). */
  readonly singleColumn = singleColumnSignal();
  private readonly hostEl = inject(ElementRef, { optional: true });
  /** Zweispaltig: Kommentar wächst bis zur Höhe der Brett-Spalte, erst darüber scrollt er / „Im Fenster lesen“. */
  readonly commentFit = new BookCommentFit(() => this.hostEl?.nativeElement ?? null, () => this.singleColumn());

  ngAfterViewInit(): void { this.commentFit.start(); }

  retryLoad(): void {
    this.loadError = false;
    this.loadErrorCause = null;
    this.retryFn?.();
  }

  /**
   * Woodpecker-Statistik als Fenster über der Aufgabe (Wunsch 2026-11-18): solange es offen ist, steht die Lösezeit —
   * angezeigte Uhr und gemeldete Zeit — und das Brett ist unkenntlich (`timerPaused` → `.board-paused`), damit die
   * Pause keine Gratis-Denkzeit ist. Lädt hinter dem Fenster die nächste Aufgabe (Auto-Weiter), beginnt auch deren
   * Uhr angehalten ({@link pauseTimer}). Schließen (Knopf, Esc, Klick daneben, Seitenwechsel) lässt sie weiterlaufen.
   */
  openWoodpeckerStats(): void {
    const plan = this.woodpecker.plan;
    if (!plan || this.timerPaused) return;
    this.pauseTimer();
    WoodpeckerStatsDialogComponent.open(this.dialog, { plan, solving: this.isSolving }).afterClosed().subscribe(() => {
      this.resumeTimer();
      this.requestRender();
    });
  }

  /** „Zyklus beenden“ (fester Satz, Zyklus 1) bzw. „Recap beenden“: laufende Meldung abwarten, Uhr anhalten, fragen; beendet → Abschlussansicht. */
  async finishWoodpeckerCycle(): Promise<void> {
    const plan = this.woodpecker.plan;
    if (!plan || this.timerPaused) return;
    this.leaveAttempt();
    this.pauseTimer();
    try {
      await this.woodpecker.idle();
      const recapId = this.woodpecker.recapId;
      const done = recapId == null ? await this.woodpeckerFinish.finish(plan) : await this.woodpeckerFinish.finishRecap(plan, recapId);
      if (!done || this.destroyed) return;
      if (recapId != null && !done.recaps?.some(r => r.id === recapId)) this.woodpecker.backToOverview();   // ohne Versuch verworfen
      else this.woodpecker.loadNext();
    } finally {
      this.resumeTimer();
      this.requestRender();
    }
  }

  /** Auge im Wochenpost: NACH dem ersten Zug aufgedeckt → dieses Puzzle zählt als „einfach".
   *  Vor dem ersten Zug ist das Aufdecken die normale Vorbereitung (Stellung einprägen). */
  override onVizShow(): void {
    super.onVizShow();
    if (this.inWeekly && this.vizShowPressed && this.hasMadeFirstMove) this.weekly.revealedAfterMove = true;
  }

  /** Vor der Spielweisen-Frage: Kommt der Dialog nach einer Info-Linie (Kurs-Einführung, „Weiter im Buch"), steht
   *  noch deren Review-/INFO-Zustand: Pfeile, Kommentar, Varianten-Vorschau und die INFO-Karte würden über bzw. statt
   *  der neuen Aufgabe stehen. Darum hier verlassen; LOADING lässt die Karte um die Wahl bitten. */
  holdForSolveMode(puzzle: BookPuzzleDto): void {
    this.clearAltHold();
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    this.stopTimer();
    this.reviewMode = false;
    this.solutionReview = false;
    this.reviewShapes = [];
    this.variationPreview = null;
    this.moveComment = null;
    this.state = 'LOADING';
    // Bis zur Antwort die Aufgabe schon zeigen (ohne Uhr/Setup-Zug) statt Grundstellung + „lädt…".
    this.awaitingSolveMode = true;
    this.previewSetup(puzzle.fen, puzzle.moves, puzzle.startPly ?? 0);
  }

  /** Spielweise des laufenden Puzzles (gemeldeter Wert, siehe BookSolveModeController.attemptMode). */
  get attemptSolveMode(): SolveMode { return this.solveModes.attemptMode; }

  /**
   * `sameAttempt`: dasselbe Puzzle neu aufsetzen (Zurücksetzen, „Nochmal“, Stufenwechsel, „Zurück zum Puzzle“ aus der
   * ganzen Partie) — der laufende Durchgang
   * bleibt, ein schon gemeldeter Versuch also gemeldet (P-1). Ohne das Flag beginnt ein neuer, meldbarer Durchgang.
   */
  setupPuzzle(puzzle: BookPuzzleDto, sameAttempt = false): void {
    puzzle = this.swap.forSolving(puzzle);
    // Dieselbe Aufgabe neu (Zurücksetzen, Stufe, „Ganze Partie“ zurück): aufgeschobenen Fehlzug noch für SIE melden.
    if (sameAttempt) this.flushWrongReport();
    this.clearAltHold();   // auch vor Erklärlinien und Quizzen, die nicht durch setupSolver gehen
    this.markBoardTask(puzzle.fen, puzzle.moves, puzzle.startPly ?? 0);   // auch Info-Linien: alte Feld-Auswahl weg
    const quiz = parseBookQuiz(puzzle.quiz);
    // Info-/Erklärlinien und Quizze werden nicht per Zug gelöst → keine Spielweise nötig (weder fragen noch anwenden).
    if (!puzzle.isInfoOnly && !quiz) {
      if (this.solveModes.askIfNeeded(puzzle)) return;
      this.solveModes.apply();
    }
    this.clearSolutionPlay();
    this.variationPreview = null;   // etwaige Kommentar-Varianten-Vorschau aus dem Vorgänger-Puzzle beenden
    if (!sameAttempt) {
      this.book.resetAttempt();
      this.course.attemptRecorded = false;
      this.woodpecker.resetAttempt(puzzle.id);
    }
    this.hintLevel = 0;
    // Tipps werden pro erwartetem Zug on-the-fly aus der aktuellen Stellung erzeugt (currentMoveHint) —
    // kein vorab-klassifizierter erster Zug mehr nötig.
    this.reviewMode = false;
    this.restPhase = false;
    this.restPlayed = false;
    this.splits = {};
    this.failedView = null;
    if (!sameAttempt) this.practice = false;
    else if (this.woodpecker.attemptRecorded) this.practice = true;
    this.solutionReview = false;
    this.moveComment = null;
    this.reviewShapes = [];
    this.review.setShapes(puzzle.moveShapes);
    this.showEval = false;
    this.initialEval = '';
    this.currentEval = '';
    this.quizCtl.reset();
    // Auswahl-/Felderfrage (Chessly-Quiz): Vorspiel zeigen, dann fragen.
    if (quiz && !puzzle.isInfoOnly) { this.enterQuiz(puzzle, quiz); return; }
    // Info-/Erklärlinie (Chessable IsInfo): nicht abfragen, nur durchklicken.
    if (puzzle.isInfoOnly) { this.enterInfoReview(puzzle); return; }
    // Lös-Automat (Setup, StartPly-Vorspiel, Zug-Handling, Stockfish, Viz) aus BasePuzzleSolver.
    this.setupSolver(puzzle.fen, puzzle.moves, puzzle.startPly ?? 0);
    // Geduldete Alternativzüge NACH setupSolver setzen (das leert altMovesByPly beim Aufsetzen).
    this.altMovesByPly = parseAltMoves(puzzle.altMoves);
    // „✔“ in der Hauptlinie: gelöst ist die Aufgabe dort (Aufgabe 289), die Partiefortsetzung fragt die Rest-Phase ab.
    // Woodpecker: die eigene Angabe „Ab hier gelöst“ geht vor.
    const own = this.inWoodpecker ? this.woodpecker.solvePoint : null;
    const end = own ?? solveMarkEnd(puzzle.moves, this.swap.source?.moveComments, puzzle.startPly ?? 0);
    this.solveEnd = end != null && end < this.solutionMoves.length ? end : null;
  }

  // ===== Woodpecker: „Ab hier gelöst“ (1.114.0) =====
  private splits: SolveSplits = {};
  /** Wiederholung nach der Wertung: die Anzeige gehört nicht zum gewerteten Versuch. */
  private practice = false;
  /** Anzeige des gescheiterten Versuchs, solange er über den Lösungspunkt als gelöst zählt. */
  private failedView: { gaveUp: boolean; allHints: boolean } | null = null;
  get solveProgress(): { completed: number; splits: SolveSplits } { return { completed: this.moveIndex, splits: this.splits }; }

  protected override advanceAfterCorrectMove(): void {
    this.splits[this.moveIndex] = { seconds: this.elapsedSeconds, hints: this.hintsUsed };
    super.advanceAfterCorrectMove();
  }

  private bookSolveEnd(): number {
    return solveMarkEnd(this.puzzle?.moves, this.swap.source?.moveComments, this.puzzle?.startPly ?? 0) ?? this.solutionMoves.length;
  }
  /** Gültiger Lösungspunkt ab dem nächsten Lösen: eigene Angabe > „✔“ > ganze Linie. */
  private get solvePointEnd(): number {
    return (this.inWoodpecker ? this.woodpecker.solvePoint : null) ?? this.bookSolveEnd();
  }

  /** Zeile „Gelöst ab …“: erst nach der Wertung und nur in der Durchsicht der Lösung. */
  get showSolvePoint(): boolean {
    return this.inWoodpecker && this.woodpecker.recapId == null && this.woodpecker.attemptRecorded && this.solutionReview && this.solutionMoves.length > 0
      && (this.state === 'SOLVED' || this.state === 'FAILED');
  }
  get solvePointRow(): SolvePointRow {
    return solvePointRow(this.puzzle?.fen ?? '', (this.puzzle?.moves ?? '').split(' '), this.startPly, this.reviewIndex, this.solvePointEnd);
  }

  setSolvePoint(point: number | null): void {
    this.stopCountdown();
    this.clearSolutionPlay();
    this.woodpecker.saveSolvePoint(point, point ?? this.bookSolveEnd(), r => {
      const key = !r ? 'saved' : r.solved ? 'countsSolved' : 'countsFailed';
      this.snackbar.info(this.t(`woodpecker.solvePoint.${key}`), { duration: 4000 });
      if (r && !this.practice) this.showRegraded(r.solved, r.seconds);
      this.requestRender();
    });
  }

  /** Anzeige des gewerteten Versuchs auf „gelöst“ stellen bzw. zurück auf das ursprüngliche Ergebnis. */
  private showRegraded(solved: boolean, seconds: number): void {
    if (solved && this.state === 'FAILED') {
      this.failedView = { gaveUp: this.gaveUp, allHints: this.solvedWithAllHints };
      this.state = 'SOLVED';
      this.gaveUp = false;
      this.solvedWithAllHints = false;
      this.rememberLastSolved();
    } else if (!solved && this.failedView) {
      this.state = 'FAILED';
      this.gaveUp = this.failedView.gaveUp;
      this.solvedWithAllHints = this.failedView.allHints;
      this.failedView = null;
    } else if (!this.failedView) return;
    this.elapsedSeconds = seconds;
  }

  /**
   * Info-/Erklärlinie statt Quiz aufsetzen: Brett auf die Startstellung der Linie, Review-Modus an
   * (Brett nur lesend, ◀/▶-Navigation + Zug-Kommentare wie beim „Ganze Partie"-Durchspielen). Es gibt
   * keinen Trainingsstart, kein Aufgeben/Lösen und keinen Timer — nur „Weiter" (sequenziell/Buch).
   */
  private enterInfoReview(puzzle: BookPuzzleDto): void {
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    this.clearSolutionPlay();
    this.stopTimer();
    this.gaveUp = false;
    this.solutionReview = false;
    this.reviewMode = true;
    this.state = 'INFO';
    // Chessable-Muster-/Erklär-Diagramme benutzen z. T. ILLEGALE FENs (z. B. ohne König), die
    // chess.js verwirft. Solche Info-Linien trotzdem als reine Durchklick-Seite zeigen (chessground
    // rendert die Stellung; es gibt ohnehin keine Züge). reviewGoTo unten ist gegen illegale FEN robust.
    const chess = tryLoadFen(puzzle.fen);
    this.orientation = (chess ? chess.turn() : fenSideToMove(puzzle.fen)) === 'w' ? 'white' : 'black';
    this.reviewGoTo(0);   // setzt boardFen/turnColor/Kommentar für die Ausgangsstellung
  }

  // ===== Auswahl-/Felderfrage (1.176.0, Logik in book-quiz.ts) =====
  readonly quizCtl = new BookQuizController();

  /** Frage stellen: Brett nach dem Vorspiel (StartPly 0 = Gegnerzug vorgespielt), nur lesend, Uhr läuft bis zur Antwort. */
  private enterQuiz(puzzle: BookPuzzleDto, quiz: NonNullable<ReturnType<typeof parseBookQuiz>>): void {
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    this.clearSolutionPlay();
    this.stopTimer();
    this.gaveUp = false;
    this.solutionReview = false;
    this.reviewMode = true;
    this.state = 'QUIZ';
    const total = (puzzle.moves ?? '').trim() ? puzzle.moves.trim().split(/\s+/).length : 0;
    const f = this.review.fullGameFrame(puzzle, Math.min(total, Math.max(0, (puzzle.startPly ?? -1) + 1)));
    this.applyReviewFrame(f);
    this.moveComment = null;
    this.orientation = f.turnColor;
    this.applyQuizBoard(this.quizCtl.start(quiz, f.fen, f.lastMove, f.isCheck));
    this.elapsedSeconds = 0;
    this.startTimer(0);
  }

  private applyQuizBoard(b: { fen: string; lastMove?: [Key, Key]; check: boolean; shapes: DrawShape[] }): void {
    this.boardFen = b.fen;
    this.lastMove = b.lastMove;
    this.isCheck = b.check;
    this.reviewShapes = b.shapes;
  }

  /** Erste Antwort = der gewertete Versuch (P-1); weitere Antworten zeigen nur ihre Erklärung. */
  private onQuizAnswer(a: QuizAnswer | null): void {
    if (!a) return;
    this.applyQuizBoard(a.board);
    if (!a.first) return;
    this.stopTimer();
    if (a.correct) this.rememberLastSolved(); else this.favoriteTracker.refresh();
    this.solveSeconds = this.elapsedSeconds;
    this.recordAttempt(a.correct);
    this.track(a.correct);
  }
  onQuizOption(i: number): void { this.onQuizAnswer(this.quizCtl.choose(i)); }
  onQuizSquare(square: string): void { this.quizCtl.toggle(square); }
  onQuizCheck(): void { this.onQuizAnswer(this.quizCtl.check()); }

  /** Brettstand einer Durchsicht-Stelle übernehmen (Brett nur lesend, Kommentar + Pfeile dazu). */
  private applyReviewFrame(f: ReviewFrame): void {
    this.reviewIndex = f.index;
    this.chess = f.chess;
    this.lastMove = f.lastMove;
    this.boardFen = f.fen;
    this.turnColor = f.turnColor;
    this.isCheck = f.isCheck;
    this.dests = new Map();
    this.moveComment = f.moveComment;
    this.reviewShapes = f.shapes;
  }

  giveUp(): void {
    if (!this.puzzle) return;
    if (this.restPhase) { this.skipRest(); return; }   // schon gewertet
    this.flushWrongReport();
    this.abortSolver();
    this.stopTimer();
    this.gaveUp = true;
    this.state = 'FAILED';
    this.solveSeconds = this.elapsedSeconds;
    // Aufgeben = Versuch mit verbrachter Zeit (zählt fürs Trainingsziel), im Wochenpost als ✗ (gespielt, nicht gelöst).
    this.recordAttempt(false);
    this.track(false);   // „Track solves": Aufgeben zählt als failed
    // Auf die Anfangsstellung wechseln und die Lösung automatisch durchspielen.
    this.playSolutionFromStart();
  }

  /** Buch-Variante: spielt die LÖSUNG (ab Trainingsstart) durch, nicht die ganze Partie. */
  protected override playSolutionFromStart(): void {
    this.solutionReview = true;
    this.reviewMode = true;
    this.playReviewFrom(0, i => this.solutionReviewGoTo(i));
  }

  retry(): void {
    if (!this.puzzle) return;
    this.gaveUp = false;
    // Woodpecker: der erste Versuch je Zyklus ist schon gewertet — sagen, dass Wiederholen nichts mehr ändert.
    if (this.inWoodpecker) this.woodpecker.repeatHint = this.woodpecker.attemptRecorded;
    this.setupPuzzle(this.puzzle, true);   // Übung am selben Puzzle (P-1): kein zweiter Versuch
  }

  failedNext(): void {
    this.stopCountdown();
    this.clearSolutionPlay();
    if (this.bookLocked) return;
    if (this.isDaily) { this.goToRandomPuzzles(); return; }
    this.modeStrategy.next();
  }

  /** Tagespuzzle hat kein „nächstes“ (Tage blättert die Datumsleiste) — „Nächstes Puzzle“ startet die
   *  Zufallspuzzles wie der Einstieg „Puzzles lösen“ auf der Startseite. */
  private goToRandomPuzzles(): void {
    this.router.navigate(['/puzzles']);
  }

  showSolution(): void {
    if (!this.puzzle) return;
    this.aborted = true;
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    this.aborted = false;
    this.solutionReview = true;
    this.reviewMode = true;
    this.solutionReviewGoTo(0);
  }

  private solutionReviewGoTo(index: number): void {
    if (!this.puzzle) return;
    this.variationPreview = null;   // Stellungswechsel → Varianten-Vorschau beenden
    this.applyReviewFrame(this.review.solutionFrame(this.puzzle, this.startPly, index));
  }

  protected override enterSolutionReview(): void {
    this.solutionReview = true;
    this.reviewMode = true;
    // Nach dem Lösen in der ENDSTELLUNG stehen bleiben (zeigt einen etwaigen Abschlusstext nach dem
    // letzten Zug). Frühe Zug-Kommentare/Pfeile werden bereits WÄHREND des Lösens live gestapelt
    // (siehe 0.240.6) — ein Zurückspringen zum ersten annotierten Zug hier fühlte sich für den User
    // wie ein „irgendwohin zurück"-Sprung an; siehe Feedback zu 0.240.0.
    // Rest nach dem „✔“ nicht gespielt: dort stehen bleiben (Kommentar der Marke), die Partiefortsetzung per ▶.
    this.solutionReviewGoTo(this.restUnplayed ? this.solveEnd! - Math.max(0, this.startPly) : this.reviewTotal);
  }

  // ---- „Ganze Partie" Review ---------------------------------------------
  /** Zeigt die komplette Partie zum Durchklicken (◀/▶), unabhängig vom Trainingsstart. */
  enterReview(): void {
    if (!this.puzzle) return;
    this.aborted = true;
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    this.clearSolutionPlay();
    this.stopTimer();
    this.solutionReview = false;
    this.reviewMode = true;
    this.reviewGoTo(0);
  }

  override get reviewTotal(): number {
    return this.review.total(this.puzzle, this.solutionReview, this.startPly);
  }

  override reviewNext(): void { this.reviewStep(1); }
  override reviewPrev(): void { this.reviewStep(-1); }
  override reviewFirst(): void { this.reviewStep(-this.reviewIndex); }
  override reviewLast(): void { this.reviewStep(this.reviewTotal - this.reviewIndex); }
  private reviewStep(by: number): void {
    this.stopCountdown();       // Blättern stoppt auch das Auto-Weiter (wie Standard/Endless)
    this.clearSolutionPlay();   // manuelles Klicken stoppt die Auto-Wiedergabe
    if (this.solutionReview) this.solutionReviewGoTo(this.reviewIndex + by);
    else this.reviewGoTo(this.reviewIndex + by);
  }

  protected override reviewGoTo(index: number): void {
    if (!this.puzzle) return;
    this.variationPreview = null;   // Stellungswechsel → Varianten-Vorschau beenden
    this.applyReviewFrame(this.review.fullGameFrame(this.puzzle, index));
  }

  override exitReview(): void {
    this.reviewMode = false;
    this.solutionReview = false;
    this.moveComment = null;
    this.reviewShapes = [];
    if (!this.puzzle) return;
    // „Ganze Partie“ → „Zurück zum Puzzle“ ist derselbe Durchgang (P-1, F1-012): ein Fehlversuch bleibt der einzige.
    if (this.inWoodpecker) this.woodpecker.repeatHint = this.woodpecker.attemptRecorded;
    this.setupPuzzle(this.puzzle, true);
  }

  @ViewChild(PuzzleBoardComponent) private puzzleBoard?: PuzzleBoardComponent;
  protected override drawnShapes() { return this.puzzleBoard?.drawn() ?? []; }
  override presentView(): PresentView | null {
    const view = super.presentView(), line = this.variationPreview;
    if (!view) return null;
    return { ...view, ...line && { fen: line.fen, lastMove: line.lastMove }, title: this.titleDisplay ?? this.chapterDisplay, comment: this.moveComment,
      task: view.task && { ...view.task, counted: this.inWoodpecker } };
  }

  /** Vor der Lösung keine: sie verrieten sie. */
  shortcuts(): ShortcutId[] {
    const advance = available([this.canAdvance, 'advance']);
    if (this.state === 'QUIZ') return this.quizCtl.answered ? advance : [];
    if (this.state !== 'SOLVED' && this.state !== 'FAILED' && !this.reviewMode) return this.restPhase && this.restScored ? advance : [];
    return [...this.comments.shortcuts(), ...this.reviewShortcuts(), ...advance];
  }

  laterShortcuts(): LaterShortcuts | null {
    const keys = available([this.state !== 'QUIZ', 'previous', 'next'], [this.canAdvance, 'advance']);
    return keys.length ? { when: 'solved', keys } : null;
  }

  /** Führt die Leertaste hier zum nächsten Puzzle? Nicht beim Tagespuzzle und beim geteilten Einzel-Puzzle. */
  private get canAdvance(): boolean { return !this.standalone || this.browseInBook; }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent): void {
    const advance = shortcutOf(e) === 'advance', first = isFirstKey(e, 'advance');
    if (advance && this.advanceKey.isRepeat(e)) return;
    // Quiz: keine Pfeiltasten (zeigten die Lösung), Leertaste = weiter erst nach der Antwort; Enter bleibt den Knöpfen.
    if (this.state === 'QUIZ') {
      if (this.quizCtl.answered && first && isBoardHotkey(e)) this.advanceKey.press(e, () => this.advanceKeyAction());
      return;
    }
    if (!advance && isBoardHotkey(e) && this.comments.key(shortcutOf(e))) { e.preventDefault(); return; }
    // Rest nach dem „✔“ (gewertet): nur die Leertaste = „Nächstes Puzzle“; Enter bleibt Knöpfen und Zug-Eingabe.
    const rest = this.restPhase && this.restScored && first;
    if (!rest && this.state !== 'SOLVED' && this.state !== 'FAILED' && !this.reviewMode) return;
    // Auch nicht im offenen Einstellungsdialog/Menue: Enter auf einer Auswahl luede sonst das naechste Puzzle.
    if (!isBoardHotkey(e) && !isSpaceInEmptyMoveInput(e)) return;
    // Leertaste/Enter = „nächstes Puzzle" (wie der primäre Weiter-Knopf) im Kurs-/Wochenpost-/Buch-Blätter-Modus.
    if (advance) this.advanceKey.press(e, () => this.advanceKeyAction());
    else this.reviewArrowKey(e);
  }
  private readonly advanceKey = new AdvanceKey();

  /** Löst die primäre „Weiter/nächstes Puzzle"-Aktion des aktuellen Kontexts aus (Kurs/Wochenpost/
   *  Buch-Blättern), passend zum jeweils angezeigten Primär-Knopf. Liefert true, wenn etwas passierte. */
  private advanceKeyAction(): boolean {
    if (!this.canAdvance) return false;
    this.skipRest();
    // failedNext hält auch den Countdown an: sonst spränge das Auto-Weiter bei langsamem Laden ein zweites Mal.
    if (!this.standalone || !this.book.navLoading) this.failedNext();
    return true;
  }

  resetPuzzle(): void {
    if (!this.puzzle || this.restPhase) return;   // Rest nach dem „✔“: schon gewertet, nichts zurückzusetzen
    this.flushWrongReport();   // Zurücksetzen abseits der Lösung zählt wie bisher; gratis nur „Zurück zur Lösung“
    // Daily: ein Reset mitten im Lauf (mind. ein Zug gespielt) zählt als Fehlversuch (rotes ✗).
    // Nach FAILED/SOLVED nicht erneut melden — der Fehlzug bzw. Solve wurde bereits erfasst.
    if (this.isDaily && this.moveLog.length > 0 && this.state !== 'FAILED' && this.state !== 'SOLVED')
      this.book.recordAttempt(false);
    // Wochenpost: Reset nach mind. einem Zug zählt als ✗ (gespielt, nicht gelöst).
    if (this.inWeekly && this.moveLog.length > 0) this.weekly.recordAttempt(false);
    // Woodpecker: Zurücksetzen nach einem Zug zählt wie ein Fehlversuch — sonst ließe sich jede Aufgabe „gratis“ neu beginnen.
    if (this.inWoodpecker && this.moveLog.length > 0 && this.state !== 'FAILED' && this.state !== 'SOLVED')
      this.woodpecker.recordAttempt(false);
    // „Track solves": Reset zählt als failed (alles mit Reset gilt als nicht gelöst).
    this.track(false);
    this.aborted = true;
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    this.setupPuzzle(this.puzzle, true);   // derselbe Durchgang (P-1): ein gemeldeter Fehlversuch bleibt der einzige
  }
}
