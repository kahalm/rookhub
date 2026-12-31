import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { Chess } from 'chess.js';
import { Key } from 'chessground/types';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { PreferencesService } from '../../core/preferences.service';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';
import { HintLadder } from '../puzzles/hint-ladder';
import { buildStagedHints, classifyMoveFromFen } from '../puzzles/puzzle-hints.util';
import { whiteToMoveView } from '../../shared/chess/color-mirror';
import { LineSolver } from '../../shared/chess/line-solver';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { loadErrorKind } from '../../shared/load-error/load-error-cause';
import { ShareUnavailableComponent } from '../../shared/share-unavailable/share-unavailable.component';
import { SharedWorksheet, SharedWorksheetItem, WorksheetService, worksheetBoardTheme } from './worksheet.service';

/**
 * Gleicher Text bis auf Groß-/Kleinschreibung, Leerraum und Satzzeichen am Ende? Damit entfällt ein Begleittext,
 * der nur den Untertitel wiederholt („Weiß am Zug." unter „Weiß am Zug").
 */
export function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (s: string | null | undefined) =>
    (s ?? '').trim().replace(/[\s.!:…]+$/u, '').replace(/\s+/g, ' ').toLocaleLowerCase();
  const x = norm(a);
  return x.length > 0 && x === norm(b);
}

/**
 * Wie das Brett hinter dem Link aussieht: `color` = die eigene Brett-Einstellung des Betrachters (Brett & Figuren,
 * Standard Braun), `print` = das Thema des Blatts wie auf dem Ausdruck (meist schwarzweiß). Je Gerät gemerkt.
 */
export type WorksheetSolveLook = 'color' | 'print';
export const WORKSHEET_SOLVE_LOOK_KEY = 'rookhub_worksheet_solve_look';
/** Gemerkte Wahl lesen; alles Unbekannte (auch nichts) = farbig. */
export function readWorksheetSolveLook(): WorksheetSolveLook {
  return readRaw(localStore(), WORKSHEET_SOLVE_LOOK_KEY) === 'print' ? 'print' : 'color';
}

/** Was gerade an der aktuellen Aufgabe passiert. */
export type SolveState = 'solving' | 'wrong' | 'solved' | 'given-up' | 'free';

/**
 * Eine Aufgabe des Blatts: Zustand, Aufgeben, Zurücksetzen, Rechenbrett. Was „richtig gezogen"
 * heißt, steht NICHT hier, sondern im gemeinsamen {@link LineSolver} (`shared/chess/line-solver.ts`)
 * — dieselbe Regel, nach der die Puzzles urteilen.
 *
 * <p>Geurteilt wird bewusst OHNE die Umwandlungsfigur aus dem Dialog: auf dem Blatt entscheiden
 * Start und Ziel, und was auf dem Brett landet, setzt die Lösung. Genau das ist die Sonderregel,
 * die hier früher ausgeschrieben stand (`expected.length === 5 && expected.startsWith(orig + dest)`).</p>
 */
export class WorksheetTask {
  private readonly solver: LineSolver;
  state: SolveState;
  readonly solution: string[];
  /** Gestufte Tipps wie in den Puzzle-Lösern (Zugart → Figur → Zug), je erwartetem Zug neu verdeckt. */
  readonly hints = new HintLadder();

  constructor(public readonly item: SharedWorksheetItem) {
    this.solution = (item.solutionMoves || '').split(' ').filter(m => m.length >= 4);
    this.solver = new LineSolver({ fen: item.fen, line: this.solution.map(uci => ({ uci })) });
    // Ohne Lösung ist die Aufgabe eine zum RECHNEN: das Brett bleibt frei, nichts wird geprüft.
    this.state = this.solution.length === 0 ? 'free' : 'solving';
  }

  get chess(): Chess { return this.solver.chess; }
  /** Halbzug-Index in {@link solution}, der als Nächstes vom Lösenden erwartet wird. */
  get index(): number { return this.solver.ply; }
  get fen(): string { return this.solver.chess.fen(); }
  get orientation(): 'white' | 'black' { return this.item.orientation; }
  get turnColor(): 'white' | 'black' { return this.solver.turn === 'w' ? 'white' : 'black'; }
  get finished(): boolean { return this.state === 'solved' || this.state === 'given-up'; }
  get dests(): Map<Key, Key[]> { return this.finished ? new Map() : this.solver.dests(); }
  /** Steht noch die Ausgangsstellung (kein Zug auf dem Brett)? Dann gibt es nichts zurückzusetzen. */
  get atStart(): boolean { return this.solver.chess.history().length === 0; }

  /** Der Zug, den die Lösung jetzt vom Lösenden erwartet — `null` ohne Lösung, am Ende oder nicht auflösbar. */
  get expectedUci(): string | null {
    if (this.state === 'free' || this.finished || !this.solver.userToMove) return null;
    return this.solver.expectedUci();
  }

  /** Die drei Tipp-Stufen zum erwarteten Zug (dieselben Texte wie in Puzzle, Endlos und Buch-Puzzle). */
  hintTexts(t: (key: string, params?: object) => string, lang: string | null = null): string[] {
    const uci = this.expectedUci;
    return uci ? buildStagedHints(classifyMoveFromFen(this.fen, uci), t, lang) : [];
  }

  /**
   * Zug des Lösenden. Richtig = derselbe Zug wie in der Lösung; dann folgt die Gegnerantwort
   * sofort. Falsch = die Stellung bleibt, wie sie war (kein Zurücknehmen nötig, es wurde nie
   * gezogen), und die Aufgabe steht weiter offen.
   */
  play(orig: string, dest: string, promotion?: string): boolean {
    if (this.state === 'free') { this.solver.playFree(orig, dest, promotion); return true; }
    if (this.finished) return false;

    if (this.solver.judge(orig, dest) !== 'correct') { this.state = 'wrong'; return false; }

    this.solver.playExpected();
    this.solver.opponentReply();   // der Antwortzug gehört nicht zur Aufgabe
    this.hints.level = 0;          // Tipps gelten je Zug
    this.state = this.solver.done ? 'solved' : 'solving';
    return true;
  }

  /** Aufgeben: die restliche Lösung wird vorgespielt (wie im Solver nach „Aufgeben"). */
  giveUp(): void {
    if (this.finished || this.state === 'free') return;
    while (!this.solver.done && this.solver.playExpected() !== null) { /* Rest vorspielen */ }
    this.state = 'given-up';
  }

  /**
   * Zurück auf die Ausgangsstellung: gezogene Züge weg, neuer Versuch. Wie „Zurücksetzen“ im Puzzle-Löser vergisst das
   * die aufgedeckten Tipps nicht (`fresh = false`: wer alle drei Tipps geholt hat, löst nicht mehr „auf Anhieb“);
   * `fresh` (Blatt von vorn) vergisst auch sie.
   */
  reset(fresh = false): void {
    this.hints.level = 0;
    if (fresh) this.hints.maxLevel = 0;
    if (!this.solver.startFenAccepted) return;   // unbrauchbare FEN: das Ersatzbrett bleibt stehen
    this.solver.reset();
    this.state = this.solution.length === 0 ? 'free' : 'solving';
  }
}

/**
 * Das GETEILTE Aufgabenblatt hinter dem Link (`/w/:token`) — ohne Anmeldung, das ist der Sinn des
 * QR-Codes auf dem Ausdruck: Blatt auf dem Tisch, Handy daneben, Aufgabe für Aufgabe am Brett.
 *
 * <p>Gelöst wird gegen die Lösung, die beim Zusammenstellen mit ins Blatt gewandert ist. Aufgaben
 * ohne Lösung (eine von Hand eingefügte Stellung, eine Stellung aus einer Kommentar-Variante)
 * bleiben ein RECHENBRETT: Züge sind frei, nichts wird bewertet — besser als eine Aufgabe, die
 * jeden Zug für falsch erklärt.</p>
 */
@Component({
  // Default + markForCheck: Angular 22 refresht nach HTTP-Antworten keine unmarkierte View.
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-worksheet-solve',
  standalone: true,
  imports: [
    GoldIconComponent, CommonModule, MatButtonModule, MatButtonToggleModule, MatCardModule, MatIconModule, MatProgressBarModule,
    MatProgressSpinnerModule, TranslatePipe, PuzzleBoardComponent, LoadErrorComponent, ShareUnavailableComponent,
  ],
  templateUrl: './worksheet-solve.component.html',
  styleUrls: ['./worksheet-solve.component.scss'],
})
export class WorksheetSolveComponent implements OnInit {
  loading = true;
  /** Netz/5xx: „Erneut versuchen“ statt „gibt es nicht“. */
  loadFailed = false;
  sheet: SharedWorksheet | null = null;
  tasks: WorksheetTask[] = [];
  current = 0;
  /** Auf Anhieb gelöst (ohne Fehlzug, ohne Aufgeben) — die Zahl am Ende des Blatts. */
  private cleanSolves = new Set<number>();
  private stumbled = new Set<number>();

  private route = inject(ActivatedRoute);
  private worksheets = inject(WorksheetService);
  private prefs = inject(PreferencesService);
  private cdr = inject(ChangeDetectorRef);
  private translate = inject(TranslateService);
  private readonly tr = (k: string, p?: object) => this.translate.instant(k, p) as string;
  /** Farbig (eigene Brett-Einstellung, Standard) oder wie gedruckt — Wahl des Betrachters, je Gerät gemerkt. */
  look: WorksheetSolveLook = readWorksheetSolveLook();

  get task(): WorksheetTask | null { return this.tasks[this.current] ?? null; }
  get total(): number { return this.tasks.length; }
  get progress(): number { return this.total === 0 ? 0 : ((this.current + 1) / this.total) * 100; }
  get atEnd(): boolean { return this.total > 0 && this.current >= this.total - 1; }
  get solvedCount(): number { return this.cleanSolves.size; }
  /** Thema des BLATTS (wie auf dem Ausdruck, Standard schwarzweiß). */
  get printTheme(): string { return worksheetBoardTheme(this.sheet?.boardTheme); }
  /** Ist der Ausdruck schwarzweiß? Dann heißt die Wahl „Schwarz-weiß“, sonst „Wie gedruckt“. */
  get printIsBw(): boolean { return this.printTheme.startsWith('bw'); }
  /**
   * Farbig: kein Thema setzen — das Brett folgt der eigenen Einstellung „Brett & Figuren“ (auch ohne Konto, Gerät)
   * und zeigt deren Knopf. Wie gedruckt: das Thema des Blatts.
   */
  get boardTheme(): string | null { return this.look === 'print' ? this.printTheme : null; }
  get pieceSet(): string | null { return this.look === 'print' ? this.prefs.pieceSet : null; }

  setLook(look: WorksheetSolveLook): void {
    this.look = look;
    writeRaw(localStore(), WORKSHEET_SOLVE_LOOK_KEY, look);   // nur Bequemlichkeit — scheitert still
    this.cdr.markForCheck();
  }

  /** Tipps zur aktuellen Aufgabe (leer bei Rechenbrett, fertig oder ohne auflösbaren Zug). */
  get hintTexts(): string[] { return this.task?.hintTexts(this.tr, this.translate.currentLang()) ?? []; }
  get shownHints(): string[] { return this.task ? this.task.hints.shown(this.hintTexts) : []; }
  get canShowMoreHints(): boolean { return !!this.task && this.task.hints.canReveal(this.hintTexts.length); }
  /** Alle drei Tipps zu einem Zug geholt → wie im Puzzle „Geschafft (mehr oder weniger)“, zählt nicht auf Anhieb. */
  get kindOf(): boolean { return !!this.task?.hints.failsSolve; }

  /** Nächste Tipp-Stufe aufdecken (Puzzle-Regel: alle drei zu einem Zug = vorgesagt, nicht auf Anhieb). */
  showNextHint(): void {
    const task = this.task;
    if (!task) return;
    task.hints.reveal(this.hintTexts.length, true);
    if (task.hints.failsSolve) this.stumbled.add(this.current);
    this.cdr.markForCheck();
  }
  readonly sameText = sameText;
  /** Alle Aufgaben abgearbeitet → Schlussbild statt Brett. */
  done = false;

  ngOnInit(): void { this.load(); }

  /** Blatt laden; auch „Erneut versuchen“ nach einem Netz-/Serverfehler. */
  load(): void {
    this.loading = true; this.loadFailed = false;
    const token = this.route.snapshot.paramMap.get('token') || '';
    this.worksheets.getShared(token).subscribe({
      next: sheet => {
        this.sheet = sheet;
        // „Alle Stellungen: Weiß am Zug“ (am Blatt eingestellt, wie der Ausdruck): Stellung, Sicht und Lösung gespiegelt.
        this.tasks = sheet.items.map(i => new WorksheetTask(whiteToMoveView(i, !!sheet.allWhiteToMove)));
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: err => { this.loadFailed = loadErrorKind(err) === 'failed'; this.loading = false; this.cdr.markForCheck(); },
    });
  }

  onMove(e: { orig: string; dest: string; promotion?: string }): void {
    const task = this.task;
    if (!task) return;
    if (!task.play(e.orig, e.dest, e.promotion)) this.stumbled.add(this.current);
    // „Auf Anhieb" zählt nur, wer vorher nicht danebengegriffen und die Lösung nicht gesehen hat.
    else if (task.state === 'solved' && !this.stumbled.has(this.current)) this.cleanSolves.add(this.current);
    this.cdr.markForCheck();
  }

  /** Nach einem Fehlzug weiterprobieren: die Stellung stand ja noch, nur der Hinweis geht weg. */
  retry(): void {
    const task = this.task;
    if (task?.state === 'wrong') { task.state = 'solving'; this.cdr.markForCheck(); }
  }

  giveUp(): void {
    const task = this.task;
    if (!task) return;
    const before = task.state;
    task.giveUp();
    // Wer die Lösung gesehen hat, löst danach nicht mehr auf Anhieb; ein schon gelöstes Blatt bleibt gelöst.
    if (task.state === 'given-up' && before !== 'given-up') this.stumbled.add(this.current);
    this.cdr.markForCheck();
  }
  resetBoard(): void { this.task?.reset(); this.cdr.markForCheck(); }

  next(): void {
    if (this.current < this.total - 1) { this.current++; this.cdr.markForCheck(); }
    else { this.done = true; this.cdr.markForCheck(); }
  }

  prev(): void {
    if (this.current > 0) { this.current--; this.done = false; this.cdr.markForCheck(); }
  }

  /** Von vorn — ohne die Seite neu zu laden (Verein: das Blatt geht reihum). */
  restart(): void {
    this.tasks.forEach(t => t.reset(true));
    this.cleanSolves.clear();
    this.stumbled.clear();
    this.current = 0;
    this.done = false;
    this.cdr.markForCheck();
  }
}
