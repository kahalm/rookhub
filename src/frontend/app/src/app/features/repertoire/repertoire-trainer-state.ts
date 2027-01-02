import { Key } from 'chessground/types';
import type { DrawShape } from 'chessground/draw';
import { whiteToMove } from '../../shared/chess/fen-side';
import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import type { MoveAnswer } from './repertoire-position-book';
import type { LineReviewRequest } from './repertoire-training.service';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { RepertoireGraph, normFen } from './repertoire-tree.util';
import {
  LineMoveToken, commentParagraphs, lineChapterTitle, lineLabel, lineMoveTokens, plyComment, plyPrettyLabel,
} from './repertoire-trainer-line-view.util';
import { DEFAULT_LEARN_SETTINGS, LearnSettings } from './repertoire-learn-settings';

export type TrainerPhase = 'LOADING' | 'EMPTY' | 'PLAYING' | 'FEEDBACK' | 'DONE' | 'LINE_DONE' | 'LEARN_SHOW' | 'COMMENT'
  /** Lernen: die Züge einer Portion lesen, bis man sie spielt. */
  | 'READ';
export type TrainerOutcome = 'correct' | 'tolerated' | 'wrong';
export type TrainerMode = 'quiz' | 'learn';
export interface BoardMove { orig: Key; dest: Key; promotion?: string }
/** Ein Kommentar eines gespielten Zugs für „Kommentare zeigen“ (0.893.0). */
export interface PlayedComment { ply: number; label: string; paragraphs: string[] }

// Wie lange das „Correct/Tolerated"-Feedback nach einem Zug stehen bleibt, bevor automatisch
// weitergerückt wird (der User kann per Klick/Leertaste/Enter überspringen). correct: 1,5 s → 600 →
// 300 ms (der grüne Haken blitzt kurz, dann kommt zügig der Gegnerzug). Geduldet bleibt länger
// stehen (der Alternativzug soll wirken): 1,5 s → 3,5 s (0.886.0, Wunsch: „beim playable move … länger stehen lassen").
export const TOLERATED_HOLD_MS = 3500;
export const ADVANCE_MS: Record<TrainerOutcome, number> = { correct: 300, tolerated: TOLERATED_HOLD_MS, wrong: 0 };
/** Nach Tipp-Stufe 3 (Zug ausgespielt) so lange stehen lassen, dann weiter. */
export const HINT_PLAYED_MS = 900;
export const OPP_MOVE_DELAY_MS = 250;   // kurze Pause vor jedem automatischen Gegnerzug
export const LEARN_SHOW_MS = 1000;      // Zug im Learn-Modus ohne Kommentar so lange zeigen, dann zurücknehmen
/** Nur die Stellung abfragen: so schnell spielt das Brett den Weg dorthin vor. */
export const LEAD_IN_MS = 150;
export const LEARN_GAP_MS = 400;        // Learn: Pause zwischen Gegnerzug und dem Zeigen des eigenen Zugs (fühlte sich beim Wiederholen zu lang an, halbiert von 800)
/** Portionen: so lange steht die letzte Stellung, bevor das Brett für den nächsten Durchgang zurückspringt. */
export const LEARN_REWIND_MS = 900;

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Uhr der Sitzung — im Trainer die des Browsers, in Specs eine von Hand weitergestellte. */
export interface TrainerClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const browserClock: TrainerClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: h => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** Was die Sitzung nach außen meldet (die Komponente verdrahtet SR-Abgleich, Bewertungsvergleich, Change Detection). */
export interface TrainerSessionHooks {
  /** Anzeige geändert (OnPush: markForCheck). */
  changed(): void;
  /** Trainingsfarbe einer Linie (aus ihrem Kapitel). */
  colorOf(line: ParsedGame): TrainColor;
  /** Lern-Modus: Linie oft genug durchgespielt → in den Pool. */
  lineLearned(lineKey: string): void;
  /** Lern-Modus, „Nur neue Züge": Halbzug, ab dem die Linie zu lernen ist. */
  learnFrom?(line: ParsedGame): number;
  /** Halbzug, bei dem die Linie in jedem Modus beginnt (Entscheidungen); 0 = von vorn. */
  enterAt?(line: ParsedGame): number;
  /** Abfragen: Urteil über die Linie (fehlerfrei oder nicht). Die Fälligkeit kommt über {@link TrainerSession.showNextRepeat} zurück. */
  lineReviewed(req: LineReviewRequest, line: ParsedGame, answers: ReadonlyMap<number, MoveAnswer>): void;
  /** Abfragen: nur diese Halbzüge fragen, den Rest vorspielen; `null` = die ganze Linie. */
  askOnly?(line: ParsedGame): ReadonlySet<number> | null;
  /** Abfragen: an dieser Linie ist nichts mehr zu tun, alles Fällige kam in einer anderen vor. */
  settled?(line: ParsedGame): boolean;
  /** Fehlzug: Bewertungsvergleich Spielerzug ↔ Repertoirezug starten. */
  wrongMove(startFen: string, fenAfterPlayer: string, expectedSan: string, color: TrainColor): void;
  /** Neuversuch nach dem Fehlzug: laufenden Vergleich verwerfen. */
  retryAfterWrong(): void;
}

/**
 * Zustand und Anzeige der Trainer-Sitzung ({@link TrainerSession}): Phase, Warteschlange, Brett, Zähler und Feedback,
 * die daraus abgeleiteten Anzeige-Werte fürs Template und die Timer der laufenden Linie. Die Abläufe (Linie
 * durchspielen, urteilen, Lern-Modus) stehen in der Unterklasse.
 */
export abstract class TrainerSessionState {
  phase: TrainerPhase = 'LOADING';
  /** 'quiz' = fällige Pool-Linien abfragen; 'learn' = neue Linien durchspielen → in Pool. */
  mode: TrainerMode = 'quiz';
  /** Trainingsfarbe der AKTUELL laufenden Linie (Brett-Orientierung / „X am Zug" / Eval-Vorzeichen). */
  color: TrainColor = 'w';
  queue: ParsedGame[] = [];
  qIndex = 0;
  /** Repertoire-Graph für die geduldeten Alternativen je Stellung. */
  /** Geduldete Züge je Stellung (`buildToleranceGraph`); `null` = das Repertoire hat keine. */
  graph: RepertoireGraph | null = null;
  /** Alle Linien des Repertoires, auch die nicht in der Warteschlange stehenden. */
  lines: ParsedGame[] = [];

  fen = START_FEN;
  dests = new Map<Key, Key[]>();
  lastMove?: [Key, Key];
  currentPly = 0;
  startFen = '';
  correct = 0;
  wrong = 0;
  currentStreak = 0;   // fortlaufende ✓/geduldet-Zug-Serie; echter Fehler setzt zurück (Mausrutscher nicht).
  bestStreak = 0;      // Session-Rekord.
  sessionUserMoves = 0;   // Zähler für Progress-Balken (grob geschätzt)

  outcome: TrainerOutcome = 'correct';
  expectedDisplay = '';
  wrongRevealed = false;
  /** Ergebnis der AKTUELLEN Linie: true, sobald ein NICHT als Mausrutscher verziehener Fehler passiert ist. */
  lineHadWrong = false;
  /** Ein offener Fehler an der aktuellen Stellung, der noch als Mausrutscher verziehen werden kann. */
  pendingWrong = false;
  /** Der falsche Zug steht noch auf dem Brett (0.886.0): Brett gesperrt, bis „Nochmal"/Tippen/Leertaste/Enter. */
  wrongShown = false;
  /** Tipp-Stufe an der aktuellen Stellung (0 = keiner, 1 = Figur, 2 = Pfeil, 3 = Zug ausgespielt). */
  hintLevel = 0;
  /** Der erwartete Zug als UCI, solange ein Tipp läuft. */
  hintUci: string | null = null;
  /** Tipps dieser Sitzung (Statistik — zählen NICHT als Fehler). */
  hints = 0;
  /** Die aktuelle Linie brauchte einen Tipp (SR: rückt nicht vor, `hinted`). */
  lineHadHint = false;
  /** Urteil je abgefragtem Halbzug der aktuellen Linie. */
  protected answers = new Map<number, MoveAnswer>();
  /** Nur diese Halbzüge der Linie werden gefragt; `null` = alle. */
  protected askOnly: ReadonlySet<number> | null = null;
  /** Der gespielte Zug steht in diesem anderen Repertoire: kein Fehler, gefragt ist weiter der Zug dieses Repertoires. */
  elsewhere: string | null = null;
  /** Der Fehlzug steht an dieser Stellung in einer anderen Linie desselben Repertoires: er bleibt ein Fehler, heißt aber so. */
  otherLine = false;
  /** LINE_DONE (Abfragen): wann die gerade beendete Linie erneut fällig wird (ISO); null solange offen bzw. Lernen. */
  nextRepeatAt: string | null = null;
  /** true, während der Gegnerzug automatisch gespielt wird — erlaubt einen Premove. */
  oppMoving = false;
  /** Learn-Modus: Kommentar des gerade gezeigten Zugs (hält die Anzeige, bis der User weitertippt). */
  learnComment = '';
  /** Lernen: nach „Zug zurück“ bleibt der gezeigte Zug auch ohne Kommentar stehen, bis man weitertippt. */
  learnHold = false;
  /** COMMENT-Phase: Kommentar eines gerade gespielten Gegnerzugs, hält bis der User „Weiter" bestätigt. */
  holdComment = '';
  /** Learn-Modus: wie oft die AKTUELLE Linie schon komplett durchgespielt wurde (bis `learnSettings.passes`). */
  learnPass = 0;
  /** Wie gelernt wird (#88); die Vorgabe ist Zug für Zug mit drei Durchläufen. */
  learnSettings: LearnSettings = { ...DEFAULT_LEARN_SETTINGS };
  /** Portionen der aktuellen Linie als Halbzug, vor dem die Portion endet; leer = Zug für Zug. */
  portionEnds: number[] = [];
  portion = 0;
  /** Portion ansehen → aus dem Gedächtnis spielen → (zum Schluss) die ganze Linie. */
  portionStage: 'show' | 'play' | 'whole' = 'show';
  portionPass = 0;
  /** Halbzug, bei dem das Lernen der aktuellen Linie beginnt. */
  learnStart = 0;
  /** LINE_DONE: true = beim „Weiter" wird DIESELBE Linie erneut gestartet (Learn-Wiederholung). */
  pendingRepeat = false;
  /** Nachbetrachtung (LINE_DONE, 0.890.0): angezeigte Stellung als Halbzug-Zahl (0 = Anfang … `currentPly` = Schluss). */
  reviewPly = 0;

  advanceTimer: unknown = null;
  protected oppTimer: unknown = null;
  protected learnTimer: unknown = null;

  constructor(protected readonly hooks: TrainerSessionHooks, protected readonly clock: TrainerClock = browserClock) {}

  // ===== Nachbetrachtung (0.890.0) =====

  /** Im „Linie fertig"-Kasten steht eine FRÜHERE Stellung der Linie auf dem Brett (durchgeklickt). */
  get reviewing(): boolean { return this.phase === 'LINE_DONE' && this.reviewPly !== this.currentPly; }

  /** Durchklicken geht: Linie fertig (Abfragen, Lernen, Gegner-Modus). */
  get canReview(): boolean { return this.phase === 'LINE_DONE' && !!this.currentLine; }

  /** Stellung auf dem Brett — beim Durchklicken die der Linie, sonst die der Sitzung. */
  get viewFen(): string {
    if (!this.reviewing) return this.fen;
    return this.currentLine?.fens[this.reviewPly] ?? this.fen;
  }

  /** Letzter Zug der angezeigten Stellung (beim Durchklicken aus der Linie). */
  get viewLastMove(): [Key, Key] | undefined {
    if (!this.reviewing) return this.lastMove;
    const m = this.reviewPly > 0 ? this.currentLine?.moves[this.reviewPly - 1] : undefined;
    return m ? [m.from as Key, m.to as Key] : undefined;
  }

  /** Kommentar zur angezeigten Stellung (zum Zug, der zu ihr führte). */
  get reviewComment(): string { return this.reviewPly > 0 ? plyComment(this.currentLine, this.reviewPly - 1) : ''; }

  /** Zu einer Stellung der fertigen Linie springen (geklemmt auf 0 … Schluss). */
  reviewTo(ply: number): void {
    if (!this.canReview) return;
    const p = Math.max(0, Math.min(this.currentPly, ply));
    if (p === this.reviewPly) return;
    this.reviewPly = p;
    this.hooks.changed();
  }

  reviewStep(delta: number): void { this.reviewTo(this.reviewPly + delta); }

  // ===== Anzeige =====

  /** Lernen: der Zug wird gerade nicht vorgezeigt, sondern erinnert — dann steht er auch nirgends. */
  get fromMemory(): boolean {
    return this.mode === 'learn' && (this.portionEnds.length ? this.portionStage !== 'show' : this.learnPass > 0);
  }

  /** Lernen: der gesuchte Zug ist verdeckt. */
  private get recalling(): boolean { return this.phase === 'PLAYING' && this.fromMemory; }

  /** LEARN_SHOW wartet auf „Weiter“, statt nach {@link LEARN_SHOW_MS} von selbst weiterzugehen. */
  get learnWaits(): boolean { return this.phase === 'LEARN_SHOW' && (!!this.learnComment || this.learnHold); }

  /** Lernen: woran man gerade ist (i18n-Schlüssel und Werte). */
  get learnStatus(): { key: string; params: Record<string, number> } | null {
    if (this.mode !== 'learn' || !this.currentLine || (this.phase === 'LINE_DONE' && !this.pendingRepeat)) return null;
    const passes = this.learnSettings.passes;
    if (!this.portionEnds.length) return { key: 'statusSingle', params: { pass: Math.min(this.learnPass + (this.phase === 'LINE_DONE' ? 0 : 1), passes), passes } };
    if (this.portionStage === 'whole') return { key: 'statusWhole', params: {} };
    const at = { n: this.portion + 1, of: this.portionEnds.length };
    return this.portionStage === 'show' ? { key: 'statusShow', params: at }
      : { key: 'statusPlay', params: { ...at, pass: Math.min(this.portionPass + 1, passes), passes } };
  }

  get isPlayable(): boolean {
    if (this.phase === 'PLAYING') return true;
    // Nach falschem Zug, sobald er zurückgenommen ist, UND vor „Lösung zeigen": weiter spielbar.
    return this.phase === 'FEEDBACK' && this.outcome === 'wrong' && !this.wrongRevealed && !this.wrongShown;
  }

  /** Zuletzt gelieferte Brett-Markierungen: dieselbe Liste bleibt dasselbe Array (OnPush-Input, keine Dauer-Neuzeichnung). */
  private shapesCache: { key: string; shapes: DrawShape[] } = { key: '', shapes: [] };

  /**
   * Markierungen fürs Brett: die Pfeile/Felder aus dem PGN-Kommentar ({@link annotationShapes}) und ZUSÄTZLICH der
   * stehende Fehlzug rot bzw. ein Tipp grün (Stufe 1 Startfeld, Stufe 2 Pfeil) — nichts ersetzt das andere (0.887.0).
   */
  get boardShapes(): DrawShape[] {
    const shapes = [...this.annotationShapes, ...this.feedbackShapes];
    const key = shapes.map(s => `${s.orig}${s.dest ?? ''}:${s.brush ?? ''}`).join(',');
    if (key !== this.shapesCache.key) this.shapesCache = { key, shapes };
    return this.shapesCache.shapes;
  }

  /** Fehlzug-/Tipp-Markierungen (0.886.0). */
  private get feedbackShapes(): DrawShape[] {
    if (this.wrongShown && this.lastMove) return [{ orig: this.lastMove[0], dest: this.lastMove[1], brush: 'red' }];
    const uci = this.hintUci;
    if (!uci || this.hintLevel === 0 || this.hintLevel >= 3) return [];
    const from = uci.slice(0, 2) as Key;
    return this.hintLevel === 1 ? [{ orig: from, brush: 'green' }] : [{ orig: from, dest: uci.slice(2, 4) as Key, brush: 'green' }];
  }

  /**
   * [%cal]/[%csl] aus dem PGN-Kommentar — seit 0.893.0 NUR am Linienende: in der Schlussstellung und in der
   * Nachbetrachtung je gewählter Stellung (Nutzerwunsch 07.11.: während des Spiels verraten die Pfeile den nächsten
   * Zug bzw. lenken ab). Während des Spiels (Abfragen, Lernen, Gegner-Modus) bleibt das Brett ohne Kommentar-Formen;
   * Tipp- und Fehlzug-Markierungen ({@link feedbackShapes}) kommen weiter.
   */
  get annotationShapes(): DrawShape[] {
    const line = this.currentLine;
    if (!line?.shapes || this.phase !== 'LINE_DONE') return [];
    return line.shapes[this.reviewPly - 1] ?? [];
  }

  /**
   * Halbzug, dessen Stellung während des Spiels auf dem Brett steht (-1 = Anfangsstellung der Linie), `null` = keine
   * Stellung der Linie (z. B. geduldeter Alternativzug). Über die Stellung bestimmt statt über einen eigenen Zähler —
   * so passt es in jeder Phase (Abfragen, Lernen, „Lösung zeigen", Tipp 3). Ein stehender Fehlzug zählt als
   * Ausgangsstellung.
   */
  get shownPly(): number | null {
    const line = this.currentLine;
    if (!line) return null;
    const shown = normFen(this.wrongShown && this.startFen ? this.startFen : this.fen);
    // Stellung vor bzw. nach dem aktuellen Halbzug (fens[p + 1] = Stellung nach Halbzug p)
    for (const p of [this.currentPly - 1, this.currentPly]) {
      const f = line.fens[p + 1];
      if (f && normFen(f) === shown) return p;
    }
    return null;
  }

  /**
   * „Kommentare zeigen" (0.893.0): Kommentare der zuletzt gespielten Züge während des Spiels — der Halbzug der
   * Brettstellung und der davor (eigener Zug + Antwort des Gegners), damit der Kommentar des eigenen Zugs nicht nach dem
   * sofortigen Gegnerzug verschwindet. Ohne `[%…]`, ohne Halt. Nicht doppelt: in der COMMENT-Phase steht der
   * Gegnerkommentar schon in der Halte-Box, im Lern-Modus der des aktuellen Zugs in der Kontextkarte; am Linienende
   * übernimmt die Nachbetrachtung.
   */
  get playedComments(): PlayedComment[] {
    const line = this.currentLine;
    if (!line || !['PLAYING', 'FEEDBACK', 'COMMENT', 'LEARN_SHOW'].includes(this.phase)) return [];
    const top = this.shownPly;
    if (top === null) return [];
    const out: PlayedComment[] = [];
    for (let p = Math.max(0, top - 1); p <= top; p++) {
      if (this.phase === 'COMMENT' && p === this.currentPly - 1) continue;
      if (this.mode === 'learn' && p === this.currentPly) continue;
      const text = plyComment(line, p).replace(/\[%[^\]]*\]/g, '').trim();
      if (text) out.push({ ply: p, label: plyPrettyLabel(line, p), paragraphs: commentParagraphs(text) });
    }
    const key = out.map(c => `${c.ply}:${c.paragraphs.join('\n')}`).join('|');
    if (key !== this.playedCache.key) this.playedCache = { key, list: out };
    return this.playedCache.list;
  }

  private playedCache: { key: string; list: PlayedComment[] } = { key: '', list: [] };

  /** Ein Tipp ist möglich: Abfragen, eigener Zug gesucht (auch nach einem Fehlzug, vor „Lösung zeigen"), noch nicht ausgespielt. */
  get canHint(): boolean {
    if (this.mode !== 'quiz' || this.oppMoving || this.hintLevel >= 3) return false;
    const line = this.queue[this.qIndex];
    if (!line || this.currentPly >= line.moves.length) return false;
    return this.phase === 'PLAYING' || (this.phase === 'FEEDBACK' && this.outcome === 'wrong' && !this.wrongRevealed);
  }

  /** „Linie überspringen" ist möglich: eine Linie läuft. */
  get canSkip(): boolean {
    return !!this.queue[this.qIndex] && ['PLAYING', 'FEEDBACK', 'COMMENT', 'LEARN_SHOW', 'READ', 'LINE_DONE'].includes(this.phase);
  }

  get progressPct(): number {
    if (this.sessionUserMoves === 0) return 0;
    return Math.round(((this.correct + this.wrong) / this.sessionUserMoves) * 100);
  }

  get currentLine(): ParsedGame | undefined { return this.queue[this.qIndex]; }

  get currentLineLabel(): string { return lineLabel(this.currentLine); }

  get currentLineChapter(): string { return lineChapterTitle(this.currentLine); }

  /** Züge der aktuellen Linie fürs Template. Im Abfragen-Modus, solange der User seinen Zug noch SUCHT (auch nach
   *  einem Fehlzug vor „Lösung zeigen“ oder einem geduldeten Zug),
   *  erscheint der aktuelle Halbzug NICHT — sonst stünde die Lösung in der Zugliste. */
  get movesInLine(): LineMoveToken[] {
    // COMMENT hält noch beim Gegnerzug — der nächste eigene Zug bleibt verdeckt.
    const revealCurrent = this.phase !== 'COMMENT' && !this.recalling && (this.mode === 'learn' || this.phase !== 'PLAYING' && !this.stillAsking);
    return lineMoveTokens(this.currentLine, this.currentPly, revealCurrent);
  }

  /** Nach einem Zug, der nicht der gesuchte war, ist die Lösung weiter offen. */
  private get stillAsking(): boolean {
    return this.phase === 'FEEDBACK' && (this.outcome === 'tolerated' || this.outcome === 'wrong' && !this.wrongRevealed);
  }

  /** Kommentar zum anstehenden Halbzug (Lern-Modus); leer beim Halt am Gegnerzug und wenn der Zug erinnert werden soll. */
  get currentComment(): string { return this.phase === 'COMMENT' || this.recalling ? '' : plyComment(this.currentLine, this.currentPly); }

  /** Zug, zu dem {@link holdComment} gehört (der zuletzt gespielte Gegnerzug). */
  get holdLabel(): string { return plyPrettyLabel(this.currentLine, this.currentPly - 1); }

  /** Menschenlesbares Label des aktuellen Halbzugs, z. B. „3. exd5" oder „2… d6". */
  get currentMovePrettyLabel(): string { return plyPrettyLabel(this.currentLine, this.currentPly); }

  get userColorName(): 'white' | 'black' { return this.color === 'w' ? 'white' : 'black'; }

  get boardTurn(): 'white' | 'black' { return whiteToMove(this.fen) ? 'white' : 'black'; }

  /** Premove erlauben, solange der GEGNER am Zug ist — während des automatischen Gegnerzugs und im kurzen
   *  Feedback nach einem richtigen/geduldeten Zug. Nur im Abfragen-Modus. */
  get premovable(): boolean {
    if (this.mode !== 'quiz') return false;
    if (this.boardTurn === this.userColorName) return false;
    if (this.oppMoving) return true;
    return this.phase === 'FEEDBACK' && this.outcome !== 'wrong';
  }

  // ===== Timer =====

  /** Alle Timer der laufenden Linie wegräumen (Weiter, Gegnerzug, Lern-Anzeige). */
  clearTimers(): void {
    this.clearAdvance(); this.clearOppTimer(); this.clearLearn();
  }

  protected clearAdvance(): void {
    if (this.advanceTimer !== null) { this.clock.clearTimeout(this.advanceTimer); this.advanceTimer = null; }
  }

  protected clearOppTimer(): void {
    if (this.oppTimer !== null) { this.clock.clearTimeout(this.oppTimer); this.oppTimer = null; }
  }

  protected clearLearn(): void {
    if (this.learnTimer !== null) { this.clock.clearTimeout(this.learnTimer); this.learnTimer = null; }
  }
}
