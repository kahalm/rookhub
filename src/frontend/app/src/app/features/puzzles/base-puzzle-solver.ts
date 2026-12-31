import type { DrawShape } from 'chessground/draw';
import { presentScores } from '../../shared/present/present-scores';
import { PresentTask, PresentView, shapeArrows } from '../../shared/present/present-frame';
import { Chess } from 'chess.js';
import { Key } from 'chessground/types';
import { applyUci, tryFreeMove } from './puzzle-move.util';
import { BackToLineOffer, backToLineOffer, playerEvalText, whiteEvalToPlayerPawns } from './off-path-policy';
import { clampStartPly, solverOrientation } from './solver-setup.util';
import { ExpectedMove, judgeMove } from '../../shared/chess/line-solver';
import { whiteToMove } from '../../shared/chess/fen-side';
import { SolverReviewBase } from './solver-review-base';

export interface MoveLogEntry { i: number; uci: string; exp: string; ms: number; ok: boolean; }

export type { SolverCoreState } from './solver-board-base';

/** Wie lange ein gespielter (geduldeter) Alternativzug auf dem Brett stehen bleibt, bevor er
 *  zurückgenommen wird und der Hauptzug weiter erwartet wird. */
const ALT_HOLD_MS = 1400;

/** Verzeiht den Mausrutscher nach dem ersten Fehlzug, einmal je Aufgabe (Woodpecker). */
export interface SlipForgiver { readonly canForgiveSlip: boolean; forgiveSlip(): void; }

/**
 * Gemeinsamer Lös-Automat für alle 3 Puzzle-Modi (Normal, Endless, Buch).
 * Kapselt chess.js-State, den Zustandsautomaten (SETUP→AWAITING→THINKING→PLAYING),
 * Lösungsvergleich, Stockfish-Übernahme bei Fehlzug, Mouseslip, Brett-Präsentation und
 * den Visualisierungs-/Blindfold-Modus. Vorher in jeder Komponente ~400 Zeilen dupliziert.
 *
 * Modus-Unterschiede laufen über Hooks: {@link handleSolved}/{@link handleFailed} (Pflicht),
 * {@link depth}, {@link stockfishErrorContinues}, {@link onSetupStart}, {@link onSolvingBegins}, {@link onFirstWrongMove}.
 * Die konkrete Komponente setzt am Ende ihren eigenen `state` (SOLVED/FAILED/...) — die erlaubten Endzustände
 * gibt sie als Typ-Parameter an (`extends BasePuzzleSolver<'SOLVED' | 'FAILED'>`).
 *
 * Aufbau in Schichten (je eine Datei, ohne Angular): {@link SolverBoardBase} (Brett, chess.js, Visualisierung)
 * → {@link SolverAssistBase} (Tipps, Eval, Off-Path, Stoppuhr) → {@link SolverReviewBase} (Durchsicht,
 * Einstellungs-Panel, Countdown, Abbruch) → diese Klasse (Setup, Zug-Bewertung, Gegnerzug, Mausrutscher).
 */
export abstract class BasePuzzleSolver<S extends string = never> extends SolverReviewBase<S> {
  alternativeSolve = false;
  /** Kennung der aufgesetzten Aufgabe fürs Brett (`[taskKey]`): wechselt sie, löscht das Brett die Feld-Auswahl des
   *  Trainingsmodus (grüner Ring). „Nochmal“ an derselben Aufgabe ergibt dieselbe Kennung. */
  boardTaskKey = '';
  /** Die Aufgabe für eine Präsentation: ihre Stellung steht erst, wenn gelöst werden kann. `null` = nichts zu lösen (Info-Linie). */
  private presentTask: PresentTask | null = null;
  /** Aufgabe, die während einer Präsentation auf dem Brett stand und deshalb nicht zählt. */
  private unscoredTask: string | null = null;
  /** Selbst zu Ende gelöst, aber zu einem Zug alle drei Tipps geholt ({@link HintLadder.failsSolve}): gewertet als
   *  nicht gelöst (FAILED), die Statuskarte zeigt trotzdem „Correct (kind of)“ (Wunsch 2026-11-23). */
  solvedWithAllHints = false;
  mouseslipUsed = false;
  /** Anzahl Fehlzüge (Züge, die weder der erwartete Lösungszug noch eine geduldete Alternative waren)
   *  in diesem Puzzle. Für die Wochenpost-Aufzeichnung (Fehlversuche); über alle Modi verfügbar. */
  wrongMoveCount = 0;

  /** Von Chessable geduldete Alternativzüge je Halbzug als UCI (Schlüssel = Index in `solutionMoves`;
   *  aus `puzzle.altMoves` geparst, nur im Buch-/Kurs-Modus befüllt). Spielt der User an einem eigenen
   *  Zug eine dieser Alternativen statt des Hauptzugs, wird sie NICHT als Fehler gewertet: kurz gezeigt
   *  („auch eine Alternative"), dann zurückgenommen — der Hauptzug wird weiterhin verlangt. */
  protected altMovesByPly: Record<number, string[]> = {};
  /** Timer, der einen kurz gezeigten Alternativzug wieder zurücknimmt. */
  protected altHoldTimer?: ReturnType<typeof setTimeout>;
  /** Läuft gerade ein Alternativzug-Hold? Der Zustand ist dabei `THINKING`, obwohl der Solver seine
   *  Antwort längst gespielt hat und `this.chess` unangetastet ist — ohne dieses Flag hielt der
   *  Mausrutscher genau das für „Solver hat noch nicht geantwortet" und nahm einen Halbzug zu wenig
   *  zurück: die Stellung landete beim Gegner am Zug, kein Timer lief mehr, es gab keine legalen
   *  Züge und der Mausrutscher war verbraucht — nur noch Zurücksetzen oder Aufgeben. */
  protected altHolding = false;

  protected moveLog: MoveLogEntry[] = [];
  protected moveStartTime = 0;

  /** Ob seit dem letzten Fehlzug wirklich ein Gegnerzug gespielt wurde (fuer Mouseslip-Undo). */
  protected lastOpponentReplied = false;
  /** Länge der Zughistorie vor dem ersten Fehlzug (Abzweigung vom Lösungsweg); null auf dem Pfad. Der Mausrutscher
   *  erkennt daran, ob nach dem Zurücknehmen noch ein Fehlzug auf dem Brett steht. */
  protected offPathStartPlies: number | null = null;

  // ---- „Zurück zur Lösung“ (Woodpecker-Wunsch 2026-11-30, relativ zur Buchlinie seit 2026-12-01) ----
  /** Der erste Fehlzug ist noch NICHT gemeldet ({@link onFirstWrongMove}), weil die Bewertung danach einen Rücksprung
   *  erlaubt (nur mit {@link freeReturnToLine}). Gemeldet wird nachgeholt ({@link flushWrongReport}), sobald sie es nicht
   *  mehr tut, die Partie endet, er aufgibt/zurücksetzt/den Mausrutscher nimmt oder die Aufgabe verlässt; nur
   *  {@link returnToLine} verwirft die Meldung. */
  protected wrongReportPending = false;
  /** Woodpecker (1.124.0): die Bewertung erlaubt keinen Rücksprung, gemeldet wird trotzdem erst, wenn der Löser
   *  weiterzieht, einen Tipp nimmt, aufgibt, zurücksetzt oder geht — bis dahin verzeiht der Mausrutscher
   *  ({@link canForgiveSlip}). Hält Zeit und Tipp-Stufe von da fest. */
  protected slipHold: { seconds: number; hintLevel: number } | null = null;
  /** Wer den Mausrutscher verzeiht (einmal je Aufgabe); null = niemand, der Fehlversuch bleibt gezählt. */
  protected get slipForgiver(): SlipForgiver | null { return null; }

  /** Nach dem ersten Fehlzug, noch nicht weitergezogen und nichts gemeldet: „Mausrutscher“ zählt nicht als Fehler. */
  get canForgiveSlip(): boolean {
    return (this.wrongReportPending || this.slipHold != null) && !this.mouseslipUsed && this.offPath.userPlies === 1
      && !!this.slipForgiver?.canForgiveSlip;
  }

  /** Off-Path-Tipp genommen = der Fehlzug gilt. */
  override showNextHint(): void {
    if (this.slipHold) this.flushWrongReport();
    super.showNextHint();
  }
  /** Was die letzte Bewertung abseits der Lösung anbietet ({@link backToLineOffer}): `'close'` = „auch gut“ (nah an der
   *  Buchlinie), `'winning'` = schlechter als das Buch, aber noch auf Gewinn; null = nichts. */
  protected backOffer: BackToLineOffer = null;
  /** Bewertung (Weiß-Sicht) nach dem eigenen Zug, zu der {@link backOffer} gilt — für „−1,1 statt −1,3“. */
  private backOfferEval = '';
  /** Abzweigung: Stellung vor dem abweichenden Zug und der vorgesehene Buchzug (für die Buch-Bewertung). */
  private deviationFen = '';
  private deviationExpectedUci = '';
  /** Bewertung der Buchlinie (Stellung nach dem vorgesehenen Zug), einmal je Abzweigung — Spieler-Sicht, null = keine. */
  private bookLineRef: Promise<number | null> | null = null;
  /** Dieselbe Bewertung in Weiß-Sicht als Engine-String (Anzeige). */
  private bookLineEval = '';

  // ===== Hooks (von den Komponenten überschrieben) =====
  /** Puzzle gelöst — Komponente setzt Endzustand + Mode-Logik (Elo/Leben/Review/…). */
  protected abstract handleSolved(alternative: boolean): void;
  /** Puzzle verloren — Komponente setzt Endzustand + Mode-Logik. */
  protected abstract handleFailed(): void;
  /** Bei Stockfish-Fehler weiterspielen (true) oder als verloren werten (false, z.B. Buch). */
  protected get stockfishErrorContinues(): boolean { return true; }
  /** Am Anfang von setupSolver (z.B. Theme-Modus anwenden). */
  protected onSetupStart(): void {}
  /** Sobald gelöst werden kann (Trainingsstellung erreicht) — z.B. Timer/initialFen. */
  protected onSolvingBegins(): void {}
  /**
   * Erster Fehlzug dieses Lösungsgangs (Produktentscheidung P-1, 2026-10-25): die Komponente meldet SOFORT den
   * Fehlversuch (Standard `recordAttempt(false)`, Kurs `recordCourseAttempt(false)`, Endless über den Leben-Mechanismus …).
   * Danach darf weitergespielt werden (Übung) — die Komponente sorgt dafür, dass derselbe Aufgaben-Durchgang weder ein
   * zweites Mal noch am Ende als „gelöst“ gemeldet wird (auch nicht nach „Zurücksetzen“/„Nochmal“). Der Mausrutscher
   * meldet nichts: er nimmt den Zug auf dem Brett zurück, der Fehlversuch bleibt gezählt. Läuft je
   * {@link setupSolver} höchstens einmal (bei `wrongMoveCount` 0 → 1).
   */
  protected onFirstWrongMove(_seconds?: number): void { /* Basis: nichts melden — die Komponenten überschreiben */ }

  /** Darf der Löser nach einer Abweichung, bei der er noch auf Gewinn steht, ohne Verlust zur Stellung vor dem
   *  abweichenden Zug zurück ({@link returnToLine})? Dann wartet die Fehlzug-Meldung auf die erste Bewertung.
   *  Default aus (Standard-/Endless-Löser melden wie bisher sofort); der Buch-/Kurs-Löser schaltet es ein. */
  protected get freeReturnToLine(): boolean { return false; }

  /** Abseits der Lösung, die letzte Bewertung bietet einen Rücksprung an ({@link backToLineOffer}: nah an der Buchlinie
   *  oder noch auf Gewinn), Fehlzug noch nicht gemeldet und der Löser am Zug: der Tipp-Knopf zeigt „Auch gut …“ bzw.
   *  „… du stehst aber noch auf Gewinn“ + „Zurück zur Lösung“. */
  get canReturnToLine(): boolean {
    return this.wrongReportPending && this.backOffer != null && !this.onSolutionPath
      && this.offPathStartPlies != null && this.state === 'PLAYING';
  }

  /** Abgewichen, aber noch nicht als Fehlversuch gewertet (Rücksprung möglich bzw. Bewertung steht aus): die Tipp-Leiter
   *  des erwarteten Zugs bleibt — gleiche Stufe, gleiche Gesamtzahl („1/3“ bleibt „1/3“), aufgedeckte Tipps zählen wie
   *  auf dem Pfad. Erst die nachgeholte Meldung ({@link flushWrongReport}) schaltet auf die „falsch abgebogen“-Tipps. */
  protected override get onHintLine(): boolean { return this.onSolutionPath || this.wrongReportPending; }
  /** Abseits der Lösung mit gültiger Tipp-Leiter beziehen sich die Tipps auf die Abzweigung (Stellung vor dem eigenen
   *  Zug), nicht auf das Brett danach. */
  protected override get expectedMoveFen(): string {
    return !this.onSolutionPath && this.wrongReportPending && this.deviationFen ? this.deviationFen : this.chess.fen();
  }

  /** Art des Rücksprungs, solange {@link canReturnToLine}; sonst null. */
  get returnToLineKind(): BackToLineOffer { return this.canReturnToLine ? this.backOffer : null; }

  /** „Auch gut“: Bewertungen in Weiß-Sicht wie die Eval-Anzeige („-1.1“ nach dem eigenen Zug, „-1.3“ der Buchlinie). */
  get backOfferEvals(): { now: string; book: string } | null {
    const now = playerEvalText(this.backOfferEval, 'white');
    const book = playerEvalText(this.bookLineEval, 'white');
    return now && book ? { now, book } : null;
  }

  // ===== „Uhr auf 0 setzen“ (Wunsch 08.12.2026: „wenn ich nicht da war“) =====
  /** Läuft die Uhr, und wird ihre Zeit noch gewertet? Nur dann steht der Knopf neben ihr. */
  get canResetClock(): boolean { return this.isSolving && !this.reviewMode && !this.restPhase && !this.clockLocked; }
  /** Kein Zurücksetzen: Versuch schon gemeldet, Zeitlimit oder Vergleich mit anderen über die Zeit (je Modus). */
  protected get clockLocked(): boolean { return false; }

  /** Uhr der laufenden Aufgabe auf 0; gewertet wird nur die Zeit ab jetzt. Stellung, Züge, Tipps, Fehlversuche bleiben. */
  resetClock(): void {
    if (!this.canResetClock) return;
    this.restartClock();
    this.moveStartTime = Date.now();               // auch die Bedenkzeit des offenen Zugs im Zugprotokoll
    if (this.slipHold) this.slipHold.seconds = 0;  // zurückgehaltener Fehlversuch: seine Zeit ist mit verworfen
    this.requestRender();
  }

  /** Uhr neu starten und den gemerkten Zwischenstand mitziehen. Endless hat eigene Stoppuhren. */
  protected restartClock(): void {
    this.startTimer(0);
    this.onTimerTick();
  }

  /** Aufgeschobene Fehlzug-Meldung jetzt abschicken (idempotent). Für Komponenten-Wege, die die Aufgabe verlassen. */
  protected flushWrongReport(): void {
    if (!this.wrongReportPending && !this.slipHold) return;
    const seconds = this.slipHold?.seconds;
    this.dropWrongReport();
    if (!this.onSolutionPath) this.hintLevel = 0;   // jetzt gelten die „falsch abgebogen“-Tipps, ab Stufe 1
    this.onFirstWrongMove(seconds);
  }

  private dropWrongReport(): void {
    this.wrongReportPending = false;
    this.slipHold = null;
    this.backOffer = null;
  }

  /**
   * Nach einer Bewertung abseits der Lösung (`currentEval` = Stellung nach dem eigenen Zug): mit der Bewertung der
   * Buchlinie vergleichen ({@link backToLineOffer}) — nah dran oder noch auf Gewinn → Rücksprung anbieten, sonst die
   * Meldung nachholen. Die Buch-Bewertung rechnet Stockfish einmal je Abzweigung NACH dem Gegnerzug (kein Warten auf
   * die Antwort); bis sie da ist, bleibt ein früheres Angebot stehen.
   */
  private async judgeFreeReturn(): Promise<void> {
    if (!this.wrongReportPending) return;
    const epoch = this.solverEpoch;
    const afterEval = this.currentEval;
    const after = this.playerEvalPawns();
    const book = await this.bookLinePawns();
    if (epoch !== this.solverEpoch || !this.wrongReportPending) return;
    const offer = backToLineOffer(after, book);
    if (offer) {
      this.backOffer = offer;
      this.backOfferEval = afterEval;
      this.requestRender();
    } else {
      if (this.canForgiveSlip) {
        const hold = { seconds: this.elapsedSeconds, hintLevel: this.hintLevel };
        this.dropWrongReport();
        this.hintLevel = 0;
        this.slipHold = hold;
      } else this.flushWrongReport();
      this.requestRender();
    }
  }

  /** Bewertung der Buchlinie (Stellung nach dem vorgesehenen Zug an der Abzweigung), Spieler-Sicht; einmal je
   *  Abzweigung gerechnet. Setzt der Buchzug matt: +100 ohne Engine. Engine-Fehler → null (nur die Gewinn-Regel). */
  private bookLinePawns(): Promise<number | null> {
    if (!this.bookLineRef) {
      const fen = this.deviationFen, uci = this.deviationExpectedUci, orient = this.orientation, depth = this.depth;
      this.bookLineRef = (async () => {
        try {
          const probe = new Chess(fen);
          applyUci(probe, uci);
          if (probe.isCheckmate()) {
            this.bookLineEval = orient === 'white' ? '#1' : '#-1';
            return 100;
          }
          const r = await this.stockfish.getBestMove(probe.fen(), depth);
          this.bookLineEval = r.eval;
          return whiteEvalToPlayerPawns(r.eval, orient);
        } catch {
          return null;
        }
      })();
    }
    return this.bookLineRef;
  }

  /**
   * „Zurück zur Lösung“, ohne Verlust (die aufgeschobene Meldung entfällt, `wrongMoveCount` wie vorher, keine
   * Tipp-Wertung: `maxHintLevel` bleibt, die Uhr läuft weiter, die Off-Path-Episode ist vergessen): das Brett springt
   * auf die letzte Stellung der Lösung, VOR dem abweichenden Zug, der Löser ist am Zug und sucht den Buchzug selbst —
   * für `'close'` („auch gut“) wie für `'winning'` (noch auf Gewinn). Der vorgesehene Zug wird weder gespielt noch
   * verraten (Wunsch 2026-12-03: vorher spielte „auch gut“ den Buchzug gleich mit). Die Tipp-Stufe des Zugs bleibt
   * unverändert (sie galt abseits weiter, {@link onHintLine}). Findet der Löser danach den Buchweg, ist die Aufgabe
   * normal gelöst.
   */
  returnToLine(): void {
    if (!this.canReturnToLine) return;
    const target = this.offPathStartPlies as number;
    const hintLevel = this.hintLevel;   // Tipp-Leiter des erwarteten Zugs galt abseits weiter → Stufe behalten
    this.solverEpoch++;   // eine evtl. noch laufende Stockfish-Antwort verwerfen
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    const undoCount = Math.max(0, this.chess.history().length - target);
    for (let i = 0; i < undoCount; i++) this.chess.undo();
    if (this.visualizationMode && undoCount > 0) this.vizMoves.splice(-undoCount);
    if (this.moveLog.length > 0 && !this.moveLog[this.moveLog.length - 1].ok) this.moveLog.pop();
    this.wrongMoveCount = Math.max(0, this.wrongMoveCount - 1);
    this.wrongReportPending = false;
    this.backOffer = null;
    this.bookLineRef = null;
    this.onSolutionPath = true;
    this.offPathStartPlies = null;
    this.lastOpponentReplied = false;
    this.resetOffPathTracking();
    this.aborted = false;
    this.hintLevel = hintLevel;
    const before = this.chess.history({ verbose: true }).at(-1);
    this.lastMove = before ? [before.from as Key, before.to as Key] : undefined;
    this.state = 'AWAITING_USER_MOVE';
    this.moveStartTime = Date.now();
    this.updateBoard();
    this.refreshEvalIfShown();
  }

  /** Ein Zug wurde gemacht — auch nach dem Mausrutscher, der ihn aus dem Log nimmt: „Zurücksetzen“ bleibt dann
   *  sichtbar (holt u. a. den Mausrutscher zurück; Meldung 2026-11-23: nach dem Mausrutscher fehlte der Knopf). */
  get hasMadeFirstMove(): boolean { return this.moveLog.length > 0 || this.mouseslipUsed; }

  /**
   * Die Zugfolge passt nicht zur FEN: chess.js warf beim Vorspiel- bzw. Setup-Zug `Invalid move` (TODO 2026-09-13 —
   * ein Import ohne Prüfung hatte so ein Puzzle eingeschleust). Dann steht der Löser in `ERROR`, und die Statuskarte
   * zeigt `solver.status.invalidPuzzle`, statt für immer auf „Watch the opponent's move…" zu hängen.
   */
  invalidPuzzle = false;

  /** Nach dem Wechsel in `ERROR` wegen einer unspielbaren Zugfolge (z. B. Fehler melden, Weiter anbieten). */
  protected onInvalidPuzzle(): void { /* Basis: nichts — die Statuskarte zeigt die Meldung */ }

  private failInvalidSetup(): void {
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    this.invalidPuzzle = true;
    this.state = 'ERROR';
    this.onInvalidPuzzle();
    this.updateBoard();
  }

  /**
   * Puzzle aufsetzen. `startPly`: -1 = FEN ist Trainingsstellung (lösen ab moves[0]);
   * 0 = klassisch (moves[0] Setup, lösen ab moves[1]); k = Vorspiel bis moves[k].
   */
  /** Neue Aufgabe fürs Brett vermerken (siehe `boardTaskKey`); auch für Aufgaben ohne Lös-Automat (Info-Linien). */
  protected markBoardTask(fen: string, movesStr: string, startPly = 0): void {
    this.boardTaskKey = `${fen}|${movesStr}|${startPly}`;
    this.presentTask = null;
  }

  protected setupSolver(fen: string, movesStr: string, startPly = 0): void {
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    this.clearAltHold();
    this.dropEval();
    this.altMovesByPly = {};    // wird von der Komponente nach setupSolver neu gesetzt (nur Buch/Kurs)
    this.solveEnd = null;       // ebenso („✔“-Lösungsende, nur Buch/Kurs)
    this.restPhase = false;
    this.clearSolutionPlay();   // evtl. laufende Lösungs-Wiedergabe (nach Aufgeben) stoppen
    this.stopCountdown();
    this.reviewMode = false;
    this.solverEpoch++;
    this.markBoardTask(fen, movesStr, startPly);
    this.presentTask = { key: this.boardTaskKey, fen: null };
    this.solutionMoves = movesStr.split(' ');
    this.startPly = clampStartPly(startPly, this.solutionMoves.length);
    this.moveIndex = 0;
    this.maxHintLevel = 0;   // Tipp-Nutzung fürs neue Puzzle zurücksetzen (hintLevel setzen die Modi)
    this.chess = new Chess(fen);
    this.onSolutionPath = true;
    this.aborted = false;
    this.mouseslipUsed = false;
    this.offPathStartPlies = null;
    this.dropWrongReport();   // Komponenten melden vorher per flushWrongReport (gleiche Aufgabe)
    this.bookLineRef = null;
    this.wrongMoveCount = 0;
    this.alternativeSolve = false;
    this.solvedWithAllHints = false;
    this.resetOffPathTracking();
    this.offPath.startEvalPawns = null;
    this.moveLog = [];
    this.evalShown = false;
    this.viz.showCount = 0;
    this.frozenFen = fen;
    this.vizMoves = [];
    this.clearVizOpponentArrow();
    this.endVisualizationHide();
    this.solutionHidden = false;
    this.invalidPuzzle = false;
    this.onSetupStart();

    try {
      for (let i = 0; i < this.startPly; i++) applyUci(this.chess, this.solutionMoves[i]);
    } catch {
      this.failInvalidSetup();
      return;
    }
    this.lastMove = undefined;

    if (this.startPly < 0) {
      // FEN ist bereits die Trainingsstellung → sofort lösen, kein Setup-Zug.
      this.moveIndex = 0;
      this.orientation = solverOrientation(this.chess, this.solutionMoves, this.startPly);
      this.beginSolving();
      this.state = 'AWAITING_USER_MOVE';
      this.solvingBegins();
      this.updateBoard();
      return;
    }

    this.orientation = solverOrientation(this.chess, this.solutionMoves, this.startPly);
    this.updateBoard();
    this.state = 'SETUP';

    this.autoAdvanceTimer = setTimeout(() => {
      if (this.state !== 'SETUP') return;
      try {
        this.playMove(this.solutionMoves[this.startPly]);
      } catch {
        this.failInvalidSetup();   // vorher: Wurf im Timer, Karte blieb auf „Watch the opponent's move…"
        return;
      }
      this.moveIndex = this.startPly + 1;
      this.beginSolving();
      this.state = 'AWAITING_USER_MOVE';
      this.solvingBegins();
      // Auch der ERSTE (automatische) Gegnerzug bekommt den Pfeil — genau der Zug, der die
      // Puzzle-Stellung erzeugt und den der Löser sehen will (v.a. auf dem Crazy-Brett, wo der
      // Zug kaum erkennbar ist). Vorher nur die Antwortzüge (advanceAfterCorrectMove/opponentRespond).
      this.showVizOpponentArrow();
      this.moveStartTime = Date.now();
      this.updateBoard();
    }, 600);
  }

  /** Trainingsstellung merken, dann den Hook der Komponente rufen. */
  private solvingBegins(): void {
    this.initialFen = this.chess.fen();
    this.presentTask = { key: this.boardTaskKey, fen: this.initialFen, lastMove: this.lastMove };
    this.onSolvingBegins();
  }

  /** Zählt das Ergebnis der Aufgabe? Was das Publikum mitgelöst hat, zählt auch nach dem Ende der Präsentation nicht. */
  protected scored(): boolean {
    if (!presentScores()) this.unscoredTask = this.boardTaskKey;
    return this.unscoredTask !== this.boardTaskKey;
  }

  /** Eigene Pfeile auf dem Brett der Seite. */
  protected drawnShapes(): readonly DrawShape[] { return []; }

  presentView(): PresentView | null {
    return this.boardTaskKey ? {
      fen: this.actualFen, flipped: this.orientation === 'black', lastMove: this.lastMove, arrows: shapeArrows(this.drawnShapes()), task: this.presentTask,
    } : null;
  }

  protected beginSolving(): void {
    this.frozenFen = this.chess.fen();
    const f = this.frozenFen.split(' ');
    this.vizStartWhite = whiteToMove(this.frozenFen);
    this.vizStartNum = parseInt(f[5], 10) || 1;
    this.vizMoves = [];
    if (this.visualizationMode >= 2) this.viz.startCountdown();
    this.captureStartEval();
  }

  // ===== Zug-Handling =====
  onMoveMade(event: { orig: Key; dest: Key; promotion?: string }): void {
    // User zieht → einen noch stehenden Gegnerzug-Pfeil (Crazy-„persist") entfernen.
    if (this.vizOpponentLastMove) this.clearVizOpponentArrow();
    if (this.state === 'PLAYING') { this.handleOffPathMove(event); return; }
    if (this.state !== 'AWAITING_USER_MOVE') return;

    if (this.onSolutionPath) {
      const expectedUci = this.solutionMoves[this.moveIndex];
      const userUci = event.orig + event.dest + (event.promotion || '');
      const thinkMs = Date.now() - this.moveStartTime;
      // Das Urteil kommt aus dem gemeinsamen Kern (shared/chess/line-solver): Feldvergleich UND
      // [%alt]-Alternativen in EINEM Schritt, ohne den Zug anzuwenden — angewendet wird hier
      // weiterhin der ERWARTETE Zug (seine Umwandlungsfigur gehört der Lösung, nicht dem Dialog).
      // `illegal`/`not-your-turn` landen im selben Zweig wie `wrong`: dort fängt playFreeMove sie
      // ab, wie eh und je. Über die Bretter kommt das Brett-Component ohnehin nur mit legalen
      // Zügen herein.
      const verdict = judgeMove(this.chess, { uci: expectedUci }, this.altsAt(this.moveIndex),
                                event.orig, event.dest, event.promotion);

      if (verdict === 'correct') {
        this.moveLog.push({ i: this.moveIndex, uci: expectedUci, exp: expectedUci, ms: thinkMs, ok: true });
        this.playMove(expectedUci);
        this.moveIndex++;
        this.advanceAfterCorrectMove();
      } else if ((verdict === 'alternative' || verdict === 'wrong') && this.matesAfter(event)) {
        // Ein anderer Zug, der selbst mattsetzt, beendet die Aufgabe erfolgreich (Woodpecker-Meldung 2026-11-30:
        // 3.h3# statt des Buchzugs 3.f3#) — vor der [%alt]-Prüfung, sonst hieße es „auch gut, spiel aber …“.
        this.solveByOtherMate(event, userUci, expectedUci, thinkMs);
      } else if (verdict === 'alternative') {
        // Von Chessable geduldeter Alternativzug (softFail → [%alt]): kein Fehler. Kurz zeigen,
        // als Alternative würdigen, dann zurücknehmen und weiter auf den Hauptzug warten.
        this.handleAlternativeMove(event, () => this.onAlternativeMove(userUci));
      } else if (this.restPhase) {
        // Rest nach dem „✔“: die Aufgabe ist gewertet — ein anderer Zug wird nur gezeigt und zurückgenommen.
        if (verdict === 'wrong') this.handleAlternativeMove(event, () => this.onRestOtherMove());
      } else {
        this.moveLog.push({ i: this.moveIndex, uci: userUci, exp: expectedUci, ms: thinkMs, ok: false });
        const pliesBefore = this.chess.history().length;
        const fenBefore = this.chess.fen();
        if (!this.playFreeMove(event.orig, event.dest, event.promotion)) return;
        this.deviationFen = fenBefore;
        this.deviationExpectedUci = expectedUci;
        this.bookLineRef = null;   // neue Abzweigung → Buchlinie neu bewerten
        this.offPathStartPlies = pliesBefore;   // Abzweigung merken (Mausrutscher: noch off-path?)
        this.onSolutionPath = false;
        this.wrongMoveCount++;     // Fehlzug (Abweichung vom Lösungszug)
        this.offPath.userPlies++;   // erster Abweich-Zug
        // P-1: der ERSTE Fehlzug meldet sofort (wie Lichess) — sonst umgingen „Zurücksetzen“ und Neuladen die
        // Wertung. Ein abweichender Zug, der selbst mattsetzt, ist eine Lösung (handleGameOver), kein Fehlzug.
        // Mit freeReturnToLine wartet die Meldung auf die Bewertung nach dem Zug (opponentRespond): nah an der
        // Buchlinie oder noch auf Gewinn → „Zurück zur Lösung“ ohne Verlust möglich, sonst wird nachgemeldet.
        if (this.wrongMoveCount === 1 && !this.chess.isCheckmate()) {
          if (this.freeReturnToLine) { this.wrongReportPending = true; this.backOffer = null; }
          else this.onFirstWrongMove();
        }
        // Zug-Nr der Abzweigung merken + Off-Path-Tipps von vorn — NACH wrongReportPending: steht die Wertung noch aus,
        // bleibt die Tipp-Leiter des erwarteten Zugs samt Stufe (Meldung 2026-12-01: „1/3“ sprang auf „1/1“).
        this.markOffPathDeviation();
        if (this.chess.isGameOver()) { this.handleGameOver(); return; }
        this.opponentRespond();
      }
    } else {
      this.handleOffPathMove(event);
    }
  }

  protected handleOffPathMove(event: { orig: Key; dest: Key; promotion?: string }): void {
    if (!this.playFreeMove(event.orig, event.dest, event.promotion)) return;
    if (this.slipHold) this.flushWrongReport();   // weitergezogen: kein Mausrutscher
    this.offPath.userPlies++;   // weiterer off-path-Zug des Users
    if (this.chess.isGameOver()) { this.handleGameOver(); return; }
    this.opponentRespond();
  }

  /** Die geduldeten Alternativen eines Halbzugs in der Form des Kerns ({@link ExpectedMove}).
   *  `altMovesByPly` hält sie als UCI — das bleibt so, der Import liefert nichts anderes. */
  protected altsAt(ply: number): ExpectedMove[] {
    const alts = this.altMovesByPly[ply];
    return alts ? alts.map(uci => ({ uci })) : [];
  }

  /**
   * Geduldeten Alternativzug (bzw. im Rest nach dem „✔“ jeden anderen Zug) behandeln — kein Fehler, kein
   * Fortschritt: den Zug kurz auf dem Brett zeigen, die Komponente darüber informieren (`notify`:
   * {@link onAlternativeMove} → Hinweis „auch eine Alternative", {@link onRestOtherMove}), dann zurücknehmen und dieselbe Stellung wieder spielbar lassen — der Hauptzug
   * wird weiterhin verlangt. `this.chess` bleibt unangetastet (kein moveIndex-Fortschritt).
   */
  protected handleAlternativeMove(event: { orig: Key; dest: Key; promotion?: string }, notify: () => void): void {
    // Zug testweise auf einer Kopie anwenden, um ihn kurz sichtbar zu machen.
    const probe = new Chess(this.chess.fen());
    tryFreeMove(probe, event.orig, event.dest, event.promotion);
    this.lastMove = [event.orig, event.dest];
    this.boardFen = probe.fen();
    this.turnColor = probe.turn() === 'w' ? 'white' : 'black';
    this.isCheck = probe.isCheck();
    this.dests = new Map();       // während des Holds gesperrt
    this.state = 'THINKING';
    this.altHolding = true;
    notify();
    if (this.altHoldTimer) clearTimeout(this.altHoldTimer);
    this.altHoldTimer = setTimeout(() => {
      this.altHolding = false;
      if (this.aborted) return;
      this.lastMove = undefined;
      this.state = 'AWAITING_USER_MOVE';
      this.moveStartTime = Date.now();
      this.updateBoard();         // schnappt auf die Stellung VOR dem Zug zurück (Hauptzug erwartet)
    }, ALT_HOLD_MS);
  }

  /** Gezeigten Alternativzug abbrechen: sein Zeitgeber stellt sonst nach dem Wechsel der Aufgabe das Brett um. */
  protected clearAltHold(): void {
    if (this.altHoldTimer) clearTimeout(this.altHoldTimer);
    this.altHolding = false;
  }

  protected override abortSolver(): void {
    this.clearAltHold();
    super.abortSolver();
  }

  /** Setzt der Zug (vom aktuellen Brett aus) matt? Probe auf einer Kopie, `this.chess` bleibt unangetastet. */
  private matesAfter(event: { orig: Key; dest: Key; promotion?: string }): boolean {
    const probe = new Chess(this.chess.fen());
    return !!tryFreeMove(probe, event.orig, event.dest, event.promotion) && probe.isCheckmate();
  }

  /** Setzt der erwartete Buchzug matt? */
  private expectedMates(expectedUci: string): boolean {
    try {
      const probe = new Chess(this.chess.fen());
      applyUci(probe, expectedUci);
      return probe.isCheckmate();
    } catch {
      return false;
    }
  }

  /**
   * Matt mit einem anderen Zug als dem Buchzug (Nutzerwunsch 2026-11-30: „wenn es matt ist auch alternative Züge
   * zulassen“): kein Fehler, die Aufgabe ist gelöst. Setzt auch der Buchzug matt, ist es gleichwertig — gelöst wie
   * auf der Linie (`alternative` false, Auto-Weiter wie gewohnt). Spielt das Buch länger, gilt das Matt als eigene
   * Lösung (`alternative` true, „Originallösung zeigen“) — wie ein Matt abseits der Linie ({@link handleGameOver}).
   */
  private solveByOtherMate(event: { orig: Key; dest: Key; promotion?: string }, userUci: string,
                           expectedUci: string, thinkMs: number): void {
    const bookMates = this.expectedMates(expectedUci);
    if (!this.playFreeMove(event.orig, event.dest, event.promotion)) return;
    this.moveLog.push({ i: this.moveIndex, uci: userUci, exp: expectedUci, ms: thinkMs, ok: true });
    this.moveIndex++;
    this.updateBoard();
    this.onOtherMate(bookMates);
    this.solvedInternal(!bookMates);
  }

  /** Hook: der User hat mit einem anderen Zug als dem Buchzug mattgesetzt (gelöst). `bookMates`: der Buchzug war
   *  ebenfalls Matt. Komponente zeigt einen Hinweis („Auch Matt – gelöst“). */
  protected onOtherMate(_bookMates: boolean): void { /* von der Komponente überschrieben */ }

  /** Hook: der User hat einen geduldeten Alternativzug gespielt. Komponente zeigt einen Hinweis. */
  protected onAlternativeMove(_userUci: string): void { /* von der Komponente überschrieben */ }

  /** „✔“-Lösungsende der Buchlinie (Anzahl Halbzüge, {@link solveMarkEnd}); null = die ganze Linie. Die Züge danach sind
   *  Partiefortsetzung ({@link restPhase}). Setzt die Komponente NACH {@link setupSolver}. */
  protected solveEnd: number | null = null;

  // Rest der Linie nach dem „✔“ (`restPhase`, Wunsch 2026-12-07): die Aufgabe ist gewertet und gespeichert
  // ({@link onSolveMark}), die übrigen Züge werden weiter abgefragt. Fehler, Tipps und Mausrutscher haben hier keine
  // Wirkung auf die Wertung. Endet mit dem letzten Zug, einem anderen Matt oder {@link skipRest} → {@link onRestEnd}.
  protected override get hintsCount(): boolean { return super.hintsCount && !this.restPhase; }

  /** Hook: der „✔“-Zug ist gespielt — jetzt werten (`solved` false = alle drei Tipps zu einem Zug geholt). `proceed`
   *  spielt den Rest an; erst rufen, wenn die Wertung steht (Nachfrage bei langer Lösezeit). */
  protected onSolveMark(_solved: boolean, proceed: () => void): void { proceed(); }
  /** Hook: der Rest ist zu Ende gespielt (`played`) bzw. übersprungen — Komponente setzt den Endzustand, wertet nichts. */
  protected onRestEnd(_played: boolean): void { /* von der Komponente überschrieben */ }
  /** Hook: im Rest ein anderer Zug als der der Buchlinie. Komponente zeigt einen Hinweis. */
  protected onRestOtherMove(): void { /* von der Komponente überschrieben */ }

  /** Im Rest, und die Wertung steht (nicht mehr in der Nachfrage bei langer Lösezeit). */
  protected restScored = false;

  /** „Rest zeigen“ / „Rest überspringen“: Abfrage beenden. */
  skipRest(): void { if (this.restPhase) this.endRest(false); }

  private endRest(played: boolean): void {
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    this.clearAltHold();
    this.restPhase = false;
    this.onRestEnd(played);
  }

  protected advanceAfterCorrectMove(): void {
    if (this.moveIndex >= this.solutionMoves.length) { this.solvedInternal(false); return; }
    this.state = 'THINKING';
    const atMark = !this.restPhase && this.moveIndex === this.solveEnd;
    if (atMark) {
      // Ab hier normales Brett, egal welche Stufe ({@link vizLevel}): auch ein noch laufender Verdeck-Countdown endet.
      this.restPhase = true;
      this.restScored = false;
      this.endVisualizationHide();
      this.vizMoves = [];
    }
    this.updateBoard();
    if (atMark) {
      this.solvedWithAllHints = this.hintLadder.failsSolve;
      this.onSolveMark(!this.solvedWithAllHints, () => { this.restScored = true; this.playLineReply(); });
      return;
    }
    this.playLineReply();
  }

  /** Antwortzug der Linie nach kurzer Pause, danach ist der Löser wieder dran (oder die Linie zu Ende). */
  private playLineReply(): void {
    this.autoAdvanceTimer = setTimeout(() => {
      if (this.aborted) return;
      this.playMove(this.solutionMoves[this.moveIndex]);
      this.moveIndex++;
      this.showVizOpponentArrow();
      this.updateBoard();
      if (this.moveIndex >= this.solutionMoves.length) { this.solvedInternal(false); return; }
      // Solver-Antwort im Lösungspfad → User soll seinen nächsten Lösungszug machen.
      // PLAYING ist reserviert für off-path/freies Spiel; in onMoveMade wird PLAYING
      // direkt als off-path interpretiert und der Lösungsvergleich übersprungen.
      this.state = 'AWAITING_USER_MOVE';
      this.hintLevel = 0;   // Tipps gelten PRO Zug → für den neuen erwarteten Zug wieder verdeckt (maxHintLevel bleibt)
      this.moveStartTime = Date.now();
      this.updateBoard();
      this.refreshEvalIfShown();   // Eval auf die neue Stellung nachziehen (auch im Lösungspfad)
    }, 400);
  }

  protected async opponentRespond(): Promise<void> {
    const epoch = this.solverEpoch;
    this.lastOpponentReplied = false;
    this.state = 'THINKING';
    this.updateBoard();
    try {
      const result = await this.stockfish.getBestMove(this.chess.fen(), this.depth);
      if (this.aborted || epoch !== this.solverEpoch) return;
      this.currentEval = result.eval;
      // Eval ist hier die der Stellung NACH dem (evtl. off-path) Spielerzug → jetzt prüfen,
      // ob der Spieler eine mögliche falsche Abbiegung merken sollte.
      // „Auch gut“ steht an (nah an der Buchlinie): keine Warnung „nicht mehr klar gewonnen“ daneben.
      if (!this.onSolutionPath) { if (this.backOffer !== 'close') this.maybeWarnOffPath(); void this.judgeFreeReturn(); }
      this.playMove(result.move);
      this.lastOpponentReplied = true;
      this.showVizOpponentArrow();
      this.updateBoard();
      if (this.chess.isGameOver()) { this.handleGameOver(); return; }
      this.autoAdvanceTimer = setTimeout(() => {
        if (this.aborted || epoch !== this.solverEpoch) return;
        this.state = 'PLAYING';
        this.moveStartTime = Date.now();
        this.updateBoard();
        this.refreshEvalIfShown();   // Eval auf die Stellung NACH dem Gegnerzug nachziehen
      }, 400);
    } catch {
      if (this.aborted || epoch !== this.solverEpoch) return;
      this.flushWrongReport();   // ohne Bewertung kein Gratis-Rücksprung
      if (this.stockfishErrorContinues) {
        this.state = 'PLAYING';
        this.moveStartTime = Date.now();
        this.updateBoard();
        this.refreshEvalIfShown();
      } else {
        this.handleFailed();
      }
    }
  }

  protected handleGameOver(): void {
    this.flushWrongReport();   // Partieende abseits der Lösung: gewertet wie bisher
    if (this.chess.isCheckmate()) {
      const loserColor = this.chess.turn();
      const userColor = this.orientation === 'white' ? 'w' : 'b';
      if (loserColor !== userColor) { this.solvedInternal(true); return; }
    }
    this.handleFailed();
  }

  private solvedInternal(alternative: boolean): void {
    this.alternativeSolve = alternative;
    if (this.restPhase) { this.endRest(true); return; }   // am „✔“ schon gewertet
    // Zu einem Zug alle drei Tipps geholt: der Zug war vorgesagt — gewertet wie ein Fehlversuch (Lösung zeigen, nicht gelöst).
    if (this.hintLadder.failsSolve) { this.solvedWithAllHints = true; this.handleFailed(); return; }
    this.handleSolved(alternative);
  }

  /** Statuskarte: FAILED-Ende, bei dem der Spieler die Lösung selbst zu Ende gespielt hat, aber zu einem Zug alle drei
   *  Tipps geholt hatte. Nur die Anzeige („Correct (kind of)“), die Wertung bleibt. „Lösung zeigen“ nach einem Matt
   *  zählt NICHT dazu (Nutzerentscheidung 2026-11-23, dort bleibt „Incorrect“). */
  get kindOfSolved(): boolean { return this.solvedWithAllHints; }

  mouseslip(): void {
    if (this.mouseslipUsed || this.restPhase) return;
    if (this.onSolutionPath) {
      // Lösungspfad-Mouseslip: letzten Korrekt-Zug (+ ggf. bereits gespielte Solver-Antwort) rückgängig.
      if (this.moveLog.length === 0) return;
      if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
      // Läuft ein Alternativzug-Hold, ihn abbrechen: sein Timer würde sonst nach Ablauf den
      // zurückgenommenen Stand mit `AWAITING_USER_MOVE` überschreiben.
      const wasAltHold = this.altHolding;
      this.clearAltHold();
      this.aborted = false;
      this.solverEpoch++;
      // Im THINKING-State hat der Solver noch nicht geantwortet → nur 1 Zug zurück;
      // im AWAITING-State hat der Solver bereits gespielt → 2 Züge zurück. Der Alternativzug-Hold
      // steht ebenfalls auf THINKING, DORT hat der Solver aber schon geantwortet (und `this.chess`
      // ist unangetastet) — er gehört also zu den 2.
      const undoCount = (this.state === 'AWAITING_USER_MOVE' || wasAltHold) ? 2 : 1;
      for (let i = 0; i < undoCount; i++) this.chess.undo();
      this.moveIndex -= undoCount;
      if (this.visualizationMode) this.vizMoves.splice(-undoCount);
      if (this.moveLog.length > 0 && this.moveLog[this.moveLog.length - 1].ok) this.moveLog.pop();
      this.mouseslipUsed = true;
      const hist = this.chess.history({ verbose: true });
      const lm = hist.length > 0 ? hist[hist.length - 1] : undefined;
      this.lastMove = lm ? [lm.from as Key, lm.to as Key] : undefined;
      this.state = 'AWAITING_USER_MOVE';
      this.moveStartTime = Date.now();
      this.updateBoard();
      this.refreshEvalIfShown();   // Eval auf die zurückgenommene Stellung nachziehen
      return;
    }
    const forgiven = this.canForgiveSlip;
    const hintLevel = this.slipHold?.hintLevel ?? this.hintLevel;
    if (forgiven) {
      this.slipForgiver?.forgiveSlip();
      this.dropWrongReport();
      this.wrongMoveCount--;   // der nächste Fehlzug ist wieder der erste und zählt normal
    } else this.flushWrongReport();   // sonst bleibt der Fehlversuch gezählt
    this.mouseslipUsed = true;
    this.aborted = true;
    this.solverEpoch++;                         // verspätete Stockfish-Antwort verwerfen
    if (this.autoAdvanceTimer) clearTimeout(this.autoAdvanceTimer);
    // Zurueckzunehmende Plies: Fehlzug + (nur falls Stockfish wirklich geantwortet hat)
    // der Gegnerzug. Im Stockfish-Fehlerpfad ist state zwar PLAYING, aber es wurde KEIN
    // Gegnerzug gespielt -> dann nur 1 Ply zuruecknehmen, sonst faellt ein gueltiger
    // Loesungszug mit weg.
    // Hat Stockfish schon geantwortet, auch wenn der Zustand noch THINKING ist (400 ms bis PLAYING, der Knopf steht
    // nach dem ersten Zug schon da — E2E seit 26.10. rot), müssen BEIDE Plies weg, sonst bleibt der Fehlzug stehen.
    const undoCount = this.lastOpponentReplied ? 2 : 1;
    for (let i = 0; i < undoCount; i++) this.chess.undo();
    // Visualisierungs-Modus: Brett bleibt eingefroren → die zurückgenommenen Züge auch aus der
    // SAN-Zugliste entfernen, sonst „passiert" sichtbar nichts und die Liste ist inkonsistent.
    if (this.visualizationMode) this.vizMoves.splice(-undoCount);
    // Nur das letzte Zugpaar geht zurück (Wunsch 2026-11-23). Steht danach noch ein Fehlzug auf dem Brett (nach dem
    // Fehlzug weitergespielt), bleibt der Löser off-path: freies Spiel weiter, der Tipp-Knopf deckt die
    // „falsch abgebogen“-Hinweise auf (Stufe 3 nennt den Zug). Vorher hielt er sich wieder für „auf dem Pfad“ —
    // der erwartete Zug passte nicht zur Stellung, und der Tipp verschwand.
    const stillOffPath = this.offPathStartPlies != null && this.chess.history().length > this.offPathStartPlies;
    if (stillOffPath) {
      this.offPath.userPlies = Math.max(1, this.offPath.userPlies - 1);
    } else {
      // Fehlzug aus dem Log streichen (war als ok:false eingetragen).
      if (this.moveLog.length > 0 && !this.moveLog[this.moveLog.length - 1].ok) this.moveLog.pop();
      // Zurück auf den Lösungspfad — sonst ginge der nächste User-Zug wieder in handleOffPathMove.
      this.onSolutionPath = true;
      this.offPathStartPlies = null;
      this.resetOffPathTracking();
      if (forgiven) this.hintLevel = hintLevel;
    }
    const before = this.chess.history({ verbose: true }).at(-1);   // „Letzter Zug“ nicht auf dem zurückgenommenen stehen lassen
    this.lastMove = before ? [before.from as Key, before.to as Key] : undefined;
    this.aborted = false;
    this.state = stillOffPath ? 'PLAYING' : 'AWAITING_USER_MOVE';
    this.moveStartTime = Date.now();
    this.updateBoard();
    this.refreshEvalIfShown();   // Eval auf die zurückgenommene Stellung nachziehen
  }
}
