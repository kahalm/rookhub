import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef, HostBinding, HostListener, Optional, DoCheck } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EMPTY, Observable, Subscription, catchError, forkJoin, map, of } from 'rxjs';
import { Key } from 'chessground/types';

import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';
import { StockfishService } from '../puzzles/stockfish.service';
import { PreferencesService } from '../../core/preferences.service';
import { RepertoireTrainingService, LineStateDto, RepertoireMeta, RepertoireOpponent, SrConfigDto } from './repertoire-training.service';
import { TrainerSrSync } from './repertoire-trainer-sr-sync';
import { buildToleranceGraph } from './repertoire-tree.util';
import { loadToleranceGraph } from './repertoire-tolerance-loader';
import { chapterColorsOf, mergeChapterColorsFromServer, storeRepertoireColor, TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { SrConfigDialogComponent } from './sr-config-dialog.component';
import { ParsedGame, exceedsSyncLimits, parsePgnTextWithSource } from '../../shared/pgn-viewer/pgn-parser';
import { parsePgnTextParallel } from '../../shared/pgn-viewer/pgn-parse-pool';
import { isInfoLineGame } from './repertoire-info-line.util';
import { isStateDue, isStateDueOrUntrained, isStateLearnable, earliestDueIso, hoursUntilReturnIfSolved, relDueLabel } from './repertoire-sr.util';
import { OfflineTrainerSettings, getRepertoireOffline, readRepertoireOfflinePgn, refreshRepertoireOffline, updateRepertoireOfflineSettings } from './repertoire-offline.util';
import { AskScope, DEFAULT_LINE_ORDER, LineOrder, effectiveLineOrder, lineOrderLabelKey, readAskScope, readLearnOrder, readLegacyFrequencyOrder, readLineTies, saveAskScope } from './repertoire-line-order';
import { LearnSettingsDialogComponent } from './learn-settings-dialog.component';
import { LearnSettings, changesLearning, readLearnSettings, saveLearnSettings } from './repertoire-learn-settings';
import { TrainerSecondBoard } from './repertoire-trainer-second-board';
import { TrainerVariants } from './repertoire-trainer-variants';
import { VariationBoardComponent } from '../../shared/reading/variation-board.component';
import type { SecondBoard } from '../../shared/reading/reading-view.component';
import { TrainerReading } from './repertoire-trainer-reading';
import { ReadingViewComponent } from '../../shared/reading/reading-view.component';
import { ReadingEngineDirective } from '../games/reading-engine.directive';
import { TakeHome, injectMoveTaker } from './take/move-taker';
import { OwnNotes, annotate, splitNotes, withNotes } from './take/own-notes';
import type { TakeMovesResult } from './take/take-moves-dialog.component';
import { withTaken } from './take/taken-line';
import { isOwnLine } from '../../shared/own-line-tag';
import { splitLineComment } from './reading-comment.util';
import type { CommentPart } from '../../shared/reading/reading.util';
import { PackedPositions, packPositions } from './repertoire-position-book';
import type { LineNovelty } from './repertoire-learned-moves';
import { TrainerNovelty } from './repertoire-trainer-novelty';
import { BranchMove, LineBranch } from './repertoire-line-branches';
import { TrainerBranches } from './repertoire-trainer-branches';
import { ReadingMovesComponent } from '../../shared/reading/reading-moves.component';
import { LearnTextCursor, LineReadings } from './repertoire-trainer-text';
import { LearnChapter, learnChapters, uniqueLines, withoutChapters } from './learn-chapters';
import { openLearnChaptersDialog } from './learn-chapters-dialog.component';
import { destsAt, linesInChapter, sanAt } from './repertoire-trainer.util';
import { movesParam } from './merged-tree/merged-tree.util';
import { mainPath, movesTo, pathInLine, pathInReading, pathWritten } from './shown-path';
import { ForkNote, forkNotes } from './decisions/fork-notes';
import { DecisionScope, Fork, NO_DECISIONS, RepertoireDecisions, forkKey, repertoireForks } from './decisions/repertoire-decisions';
import { LineBranchesComponent } from './line-branches.component';
import { TrainerPeek } from './repertoire-trainer-peek';
import { isOfflineMode } from '../../core/offline-mode';
import { openTrainOrderDialog } from './train-order-dialog.component';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { EvalCompare } from './repertoire-trainer-eval-compare';
import { ExplorerAnalysisResult, RepertoireExplorerService, formatPercent } from './repertoire-explorer.service';
import { TrainerFrequencyLoader } from './repertoire-trainer-frequency-loader';
import {
  TrainerLineSet, TrainerPositionFilter, UNRANKED, continueQueue, extendQueue, lineKeyOf, opponentLines, orderLines, playableLines, reopenTrainer, storedOpponentLines,
} from './repertoire-trainer-queue.util';
import { BoardMove, TrainerMode, TrainerOutcome, TrainerPhase, TrainerSession } from './repertoire-trainer-session';
import { LineMoveToken, lineChapterTitle, lineLabel, plyPrettyLabel } from './repertoire-trainer-line-view.util';
import { RepertoireShareButtonComponent } from './share/repertoire-share-button.component';
import { RepertoireShareTarget, lineShareTarget } from './share/repertoire-share.util';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { injectOptional } from '../../core/inject-optional';
import { handleTrainerKey, trainerShortcuts } from './repertoire-trainer-keys';
import { TRAINER_PASS_THROUGH, TRAINING_LINES_ALL, TrainingLines, trainingLinesUrl } from '../../shared/player-card/training-lines';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import type { DrawShape } from 'chessground/draw';
import { AuthService } from '../../core/auth.service';
import { BoardGripComponent } from '../../shared/board-view/board-grip.component';
import { BoardTabsComponent } from '../../shared/board-view/board-tabs.component';
import { NoteLineComponent } from '../../shared/reading/note-line.component';
import { OpeningExplorerComponent } from '../analysis/opening-explorer.component';
import { PositionLookupTabsComponent } from '../analysis/position-lookup/position-lookup-tabs.component';
import { BoardEnginePanelComponent } from '../games/board-engine-panel.component';
import { BoardEngineService } from '../games/board-engine.service';
import { OpponentPositions } from '../../shared/player-card/opponent-positions';
import { OpponentNoteView, opponentNoteView } from './opponent-note.util';
import { cardLang } from '../../shared/player-card/card-lang';
import { TrainerEngine, TrainerEngineSource } from './repertoire-trainer-engine';
import { TrainerFrame } from './repertoire-trainer-frame';
import { ChessableMisses, MissInfo, chessableOid, chessableUrl, missAt } from './repertoire-trainer-misses.util';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { loadErrorKind } from '../../shared/load-error/load-error-cause';
import { lineAnalysisLink } from './trainer-links';
import { SanPipe } from '../../shared/chess/san.pipe';
import { MoveNavComponent } from '../../shared/move-nav/move-nav.component';
import { KeyHintPipe, ShortcutKeyPipe } from '../../shared/shortcuts/shortcut-key.pipe';
import { PHONE_QUERY, mediaSignal } from '../../shared/layout/wide-media';
import { TrainerSteps } from './repertoire-trainer-steps';


/** Hängt am `body`, solange das Lernen am Handy den festen Rahmen hat (Regeln in `styles.scss`). */
const LEARN_FRAME = 'learn-frame-mode';

/** „Kommentare zeigen" (0.893.0) merkt sich ebenfalls das Gerät; Vorgabe aus. */
export const SHOW_COMMENTS_KEY = 'rookhub_rep_train_show_comments';

function readShowComments(): boolean {
  return readRaw(localStore(), SHOW_COMMENTS_KEY) === '1';
}

function saveShowComments(on: boolean): void {
  writeRaw(localStore(), SHOW_COMMENTS_KEY, on ? '1' : '0');   // gesperrt/voll → nur diese Sitzung
}

/**
 * Line-basiertes Repertoire-Training: eine ganze PGN-Linie wird vom Startzug an durchgespielt,
 * Gegnerzüge automatisch, an jedem eigenen Zug pausiert der Trainer und wertet den User-Zug gegen
 * die Linie (erwarteter Zug + [%alt]-tolerierte Alternativen). Nach dem letzten Zug: nächste Linie.
 * Ein `?chapter=Name`-Query beschränkt die Sitzung auf ein Kapitel (Black-Header). SM-2-Reviews
 * werden je Linie ans Backend gesendet.
 *
 * <p>Aufbau (Zerlegung Z21): die Komponente lädt (PGN, Zustände, Einstellungen, Gegner-Reihung), baut die Warteschlange
 * (`repertoire-trainer-queue.util`, Reihenfolge nach {@link LineOrder}) und verdrahtet; das Abspielen samt Phasen, Timern
 * und Zugurteil ist {@link TrainerSession}, der SR-Abgleich {@link TrainerSrSync}, die Häufigkeiten für „Häufigste
 * zuerst" {@link TrainerFrequencyLoader},
 * der Stockfish-Vergleich nach einem Fehlzug {@link EvalCompare}. Die Felder fürs Template reicht sie durch.</p>
 */
/** So viele Linien-Schlüssel nimmt der Server je Anfrage (`LineKeyListAttribute.MaxKeys`). */
const MAX_LINE_KEYS = 20_000;

@Component({
  selector: 'app-repertoire-trainer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GoldIconComponent, IconLabelDirective,
    CommonModule, RouterLink, MatCardModule, MatButtonModule, MatButtonToggleModule,
    MatIconModule, MatProgressBarModule, MatTooltipModule, MatDialogModule, MatMenuModule, TranslatePipe, ShortcutKeyPipe, KeyHintPipe, SanPipe, PuzzleBoardComponent,
    LoadErrorComponent, RepertoireShareButtonComponent, MoveNavComponent, ReadingViewComponent, VariationBoardComponent, ReadingEngineDirective, LineBranchesComponent, ReadingMovesComponent, BoardEnginePanelComponent, BoardGripComponent, BoardTabsComponent, NoteLineComponent, OpeningExplorerComponent, PositionLookupTabsComponent],
  templateUrl: './repertoire-trainer.component.html',
  styleUrls: ['./repertoire-trainer.component.scss', './repertoire-trainer-learn.scss'],
  providers: [BoardEngineService],
})
export class RepertoireTrainerComponent implements OnInit, DoCheck, OnDestroy {
  repertoireId = 0;
  /** Effektive Trainingsfarbe je Kapitel (Auto-Erkennung + manuelle Overrides, siehe repertoire-color.util). */
  private chapterColors = new Map<string, TrainColor>();
  /** Kapitel-Filter aus ?chapter=…. Null = alle Kapitel. */
  chapterFilter: string | null = null;
  /** Optional nur EINE Linie (?line=<lineKey>) — für „Diese Linie lernen/üben". */
  private singleLineKey: string | null = null;
  resetting = false;
  poolBusy = false;
  private allLines: ParsedGame[] = [];
  /** Originaltext je Linie (Varianten, Kommentare) — für „Teilen“. */
  private rawByLine = new WeakMap<ParsedGame, string>();
  /** Für die EMPTY-Ansicht: wann die nächste Pool-Linie fällig wird (ISO) — null = nichts im Pool. */
  nextDueAt: string | null = null;
  /** true = Session läuft aus der Offline-Kopie (Server unerreichbar); Bewertungen werden lokal
   *  berechnet und via Offline-Queue nachgereicht, Pool-/Config-Verwaltung ist ausgeblendet. */
  offlineSession = false;
  /** Name des Repertoires für den Kopf (d3-rk-trainer-leer-zwei-aktionen); null = noch nicht da → „Repertoire-Trainer“. */
  repertoireName: string | null = null;

  /** Bewertungsvergleich nach einem Fehlzug (Stockfish, Spielerzug ↔ Repertoirezug). */
  private readonly evalCmp = new EvalCompare(
    { getEval: (fen, depth) => this.stockfish.getEval(fen, depth) }, () => this.cdr.markForCheck());
  /** SR-Zustände je Linie + Abgleich mit dem Server (Offline-Kopie, Offline-Queue). */
  private readonly sr = new TrainerSrSync({
    repertoireId: () => this.repertoireId, training: () => this.training, queue: () => this.offlineQueue,
  });
  private readonly readings = new LineReadings(line => this.rawByLine.get(line), (reading, line) => annotate(reading, line, this.ownNotes));
  /** Eigene Zeichen und Kommentare aus den Ergänzungen. */
  private ownNotes: OwnNotes = new Map();
  readonly reading = new TrainerReading(() => this.session, this.readings);
  readonly splitComment = splitLineComment;
  /** Das Abspielen der Linien (Phasen, Timer, Zugurteil). */
  readonly session = new TrainerSession({
    changed: () => { this.reading.sessionChanged(); this.syncReviewEngine(); this.cdr.markForCheck(); },
    colorOf: line => this.colorOf(line),
    lineLearned: key => {
      this.sr.promoteLearned(key);
      const line = this.s.currentLine;
      if (line) this.news.add(line);
      this.branches.refresh();
    },
    learnFrom: line => this.news.learnFrom(line),
    enterAt: line => this.decided?.startOf(line) ?? 0,
    lineReviewed: (req, line, answers) => this.sr.review(req, dueAt => this.session.showNextRepeat(dueAt), line, answers),
    askOnly: line => {
      if (this.askScope !== 'position') return null;
      const due = this.sr.duePlies(line);
      return due.size ? due : null;   // ausdrücklich geübt, obwohl nichts fällig ist → ganz
    },
    settled: line => this.dueAtStart.has(line) && !this.isDue(line, Date.now()),
    wrongMove: (startFen, fenAfterPlayer, san, color) => {
      this.evalCmp.start(startFen, fenAfterPlayer, san, color);
      this.lookElsewhere(startFen, fenAfterPlayer);
    },
    retryAfterWrong: () => this.evalCmp.reset(),
  });
  private get s(): TrainerSession { return this.session; }
  /** Beim Aufbau fällige Linien der Sitzung: sie entfallen, sobald alles Fällige darin in einer anderen vorkam. */
  private dueAtStart: ReadonlySet<ParsedGame> = new Set();
  private askScope: AskScope = 'line';

  /** Ein Zug aus einem anderen eigenen Repertoire ist kein Fehler. Ohne Antwort bleibt er einer, „Mausrutscher“ geht weiter. */
  private lookElsewhere(fen: string, after: string): void {
    if (this.offlineSession || !this.sr.byPosition) return;
    this.training.getMoveElsewhere(this.repertoireId, fen, after).pipe(catchError(() => EMPTY)).subscribe(found => {
      if (!found?.name || this.destroyed) return;
      this.evalCmp.reset();
      this.s.excuse(fen, found.name);
    });
  }

  private readonly news = new TrainerNovelty({
    lines: () => this.allLines, colorOf: l => this.colorOf(l), inPool: l => !!this.sr.stateOf(lineKeyOf(l))?.inPool,
    knowsMove: (l, ply) => this.sr.knowsMove(l, ply),
  });

  /** Lernen: was an der Linie neu ist. */
  get novelty(): LineNovelty | null {
    const line = this.s.currentLine;
    return this.mode === 'learn' && line ? this.news.ofCurrent(line) : null;
  }

  // ===== Alternativen und kurzes Ansehen (#88) =====

  readonly peek = new TrainerPeek(() => this.session);
  readonly steps = new TrainerSteps(() => this.session, this.peek, () => this.endPeek(), position => this.goToMove(position - 1));
  readonly phone = mediaSignal(PHONE_QUERY);
  private readonly branches = new TrainerBranches({
    line: () => this.mode === 'learn' ? this.shownLine : undefined, current: () => this.s.currentLine,
    ply: () => this.reading.isOpen ? this.reading.ply - 1 : this.peek.isOpen && !this.peek.inPlace ? this.peek.ply - 1
      : this.canReview ? this.reviewPly - 1 : this.movesInLine.length - 1,
    reading: () => this.reading.isOpen, scope: () => this.learnScope, all: () => this.allLines,
    colorOf: l => this.colorOf(l), learned: l => !!this.sr.stateOf(lineKeyOf(l))?.inPool,
  });
  /** Beim Lernen: die Verzweigungen bis zum gezeigten Zug. */
  get branchPath(): LineBranch[] { return this.branches.path; }

  /** Die Linie, um die es in Zugliste und Namen gerade geht. */
  private get shownLine(): ParsedGame | undefined { return this.peek.line ?? this.s.currentLine; }
  get shownChapter(): string { return lineChapterTitle(this.shownLine); }

  /** Eine Linie läuft: Brett und Seitenspalte stehen da. */
  get inLine(): boolean { return !!this.s.currentLine && !['LOADING', 'EMPTY', 'DONE'].includes(this.phase); }
  get learning(): boolean { return this.mode === 'learn' && this.inLine; }
  /** Der Text beim Spielen; beim Lesen hat {@link reading} seinen eigenen. */
  readonly text = new LearnTextCursor(this.readings, ply => this.goToMove(ply), (ply, parts, part) => this.showCommentMove(ply, parts, part));

  /** Am Handy füllt der Trainer genau das Fenster, wie die Leseansicht. */
  private framed = false;

  ngDoCheck(): void {
    this.frame.lock(!this.lookupFree);
    this.syncReviewEngine();   // Blättern in einer Variante meldet sich nicht eigens
    const line = this.shownLine, inLine = this.inLine, framed = inLine && this.phone();
    if (framed !== this.framed) document.body.classList.toggle(LEARN_FRAME, this.framed = framed);
    if (!inLine || !line || this.reading.isOpen) return;
    const moves = this.shownMoves.length;
    const at = this.peek.isOpen ? this.peek.ply : this.canReview ? this.reviewPly : moves;
    // Beim Abfragen ohne „Kommentare zeigen“ nur die Züge; was vor dem ersten steht, erst nach der Linie.
    const comments = this.learning || this.canReview ? 'all' : this.showComments ? 'moves' : 'none';
    this.text.sync({ line, moves, index: at - 1, part: this.peek.commentMove, comments });
  }

  get shownOwn(): boolean { return isOwnLine(this.shownLine); }
  get shownLabel(): string { return lineLabel(this.shownLine); }
  get shownMoves(): LineMoveToken[] { return this.peek.isOpen ? this.peek.moves : this.movesInLine; }
  get shownNovelty(): LineNovelty | null { return this.peek.isOpen ? this.peek.novelty : this.novelty; }
  /** Halbzug, dessen Stellung angesehen wird oder an dessen Kommentar das Lernen hält; -1 = keiner davon. */
  /** Alles, was die Lösung verriete, geht erst nach der Linie oder beim Lesen. */
  get lookupFree(): boolean { return !this.offlineSession && this.inLine && (this.canReview || this.reading.isOpen); }
  get lookupFen(): string { return this.reading.isOpen ? this.reading.cursor.position().fen : this.fen; }
  get loggedIn(): boolean { return !!this.auth?.isLoggedIn; }
  /** Züge aus Engine-Linie oder Nachschlagen ab der gezeigten Stellung. */
  explore(sans: readonly string[]): void {
    if (this.reading.isOpen) this.reading.cursor.explore(sans);
    else for (const san of sans) this.variants.play(san, this.fen);
    this.syncReviewEngine();
    this.cdr.markForCheck();
  }

  get activePly(): number { return this.peek.isOpen ? this.peek.ply - 1 : this.canReview ? this.reviewPly - 1 : this.phase === 'COMMENT' ? this.s.currentPly - 1 : -1; }

  /** Zug in der Zugliste angeklickt. */
  goToMove(ply: number): void {
    if (this.peek.isOpen) this.peek.to(ply + 1);
    else if (this.canReview) this.reviewTo(ply + 1);
    else this.peek.show(this.s.currentLine!, ply + 1, this.novelty);
  }

  private showCommentMove(ply: number, parts: readonly CommentPart[], part: CommentPart): void {
    this.peek.showCommentMove(this.shownLine!, ply, parts, part, this.shownNovelty);
    this.syncReviewEngine();
  }

  // ===== Varianten im Kommentar und zweites Brett (#88) =====

  playVariation({ san, fen }: { san: string; fen: string }): void { this.variants.play(san, fen); this.cdr.markForCheck(); }

  readonly variants = new TrainerVariants(this.peek, {
    line: () => this.shownLine,
    ply: () => this.activePly >= 0 || this.peek.isOpen || this.canReview ? this.activePly : this.movesInLine.length - 1,
    parts: ply => this.text.partsAt(splitLineComment, 0, ply),
    show: (ply, parts, part) => this.showCommentMove(ply, parts, part), endPeek: () => this.endPeek(),
  });
  private readonly secondBoard = new TrainerSecondBoard(() => this.s.learnSettings.secondBoard);
  readonly frame = new TrainerFrame(() => this.twoBoards);
  /** Zwei gleich große Bretter nebeneinander; hängt nur an Einstellung und Fenster, damit die Größe während der Linie gleich bleibt. */
  @HostBinding('class.two-boards') get twoBoards(): boolean { return this.secondBoard.place === 'beside'; }
  @HostBinding('class.hand') get sizedByHand(): boolean { return this.frame.hand !== null; }
  @HostBinding('style.--hand') get handSize(): string | null { return this.sizedByHand ? `${this.frame.hand}px` : null; }
  get second(): SecondBoard { return this.shownLine ? this.secondBoard.place : null; }
  /** Dort selbst ziehen: beim Abfragen erst nach der Linie oder beim Zurückblättern, vorher zeigt es nur die Aufgabe. */
  get canSecond(): boolean { return this.learning || this.canReview || this.peek.isOpen; }
  get canSplit(): boolean { return this.inLine; }
  toggleSecondBoard(): void {
    this.s.learnSettings = { ...this.s.learnSettings, secondBoard: this.secondBoard.toggled };
    saveLearnSettings(this.s.learnSettings);
    this.syncReviewEngine();
    this.cdr.markForCheck();
  }
  /** Die Variante läuft auf dem zweiten Brett: das große bleibt bei der Linie. */
  get apart(): boolean { return !!this.peek.commentMove && !!this.second; }
  get boardFen(): string { return this.apart ? this.peek.lineFen ?? this.s.viewFen : this.fen; }
  /** Nach der Linie mit nur einem Brett: dort ausprobieren, sobald ein Tipp aufs Brett nicht mehr „Nächste Linie“ heißt. */
  get tryOnBoard(): boolean { return this.canReview && !this.second && (this.peek.isOpen || this.analysingLineEnd); }
  private triedOf: { fen: string; dests: Map<Key, Key[]> } | null = null;
  get boardDests(): Map<Key, Key[]> {
    if (!this.tryOnBoard) return this.dests;
    if (this.triedOf?.fen !== this.boardFen) this.triedOf = { fen: this.boardFen, dests: destsAt(this.boardFen) };
    return this.triedOf.dests;
  }
  get boardTurnShown(): 'white' | 'black' { return this.tryOnBoard ? (this.boardFen.split(' ')[1] === 'b' ? 'black' : 'white') : this.boardTurn; }
  /** Name des Zugs auf dem ersten Brett. */
  get boardMove(): string { const ply = this.variants.ply; return this.shownLine && ply >= 0 ? plyPrettyLabel(this.shownLine, ply) : ''; }
  /** Der Kommentar gilt dem eigenen Zug in der Variante, sonst dem der Linie. */
  get noteLine(): boolean { return !this.variants.view.own; }
  get noteMove(): string { return this.noteLine ? this.boardMove : this.peek.commentMove?.move ?? ''; }

  get boardLastMove(): [Key, Key] | undefined {
    if (!this.apart) return this.lastMove;
    if (this.peek.inPlace) return this.s.viewLastMove;
    const m = this.peek.line?.moves[this.peek.ply - 1];
    return m ? [m.from as Key, m.to as Key] : undefined;
  }

  /** Zug aus der Liste der Alternativen. */
  pickBranch(m: BranchMove): void {
    const reading = this.reading.isOpen;
    if (m.current) {
      if (reading) this.reading.cursor.goTo(0, m.ply); else this.goToMove(m.ply);
      return;
    }
    if (reading) this.reading.suspend();
    if (m.line === this.s.currentLine && this.peek.isOpen) this.endPeek();
    else this.peek.show(m.line, m.ply + 1, this.news.of(m.line), reading);
    this.syncReviewEngine();
  }

  endPeek(): void {
    const reading = this.peek.fromReading;
    this.peek.close();
    if (reading) this.reading.open();
    this.syncReviewEngine();
    this.cdr.markForCheck();
  }

  /** Die angesehene Linie jetzt lernen; die laufende kommt danach. */
  learnPeeked(): void {
    const line = this.peek.line;
    this.peek.reset();
    if (line) this.s.jumpTo(line);
  }

  get learnStatus(): TrainerSession['learnStatus'] { return this.s.learnStatus; }
  get fromMemory(): boolean { return this.s.fromMemory; }

  /** Reihenfolge der Linien (0.996.0) — je Nutzer und Repertoire am Server gewählt (`GET …/training/config`), offline aus
   *  der Kopie; Vorgabe „Wenig trainierte zuerst". Bis die Einstellung da ist bzw. solange nichts gewählt wurde, gilt der
   *  frühere Geräte-Schalter „Häufigste zuerst" weiter ({@link effectiveLineOrder}). Gilt für Abfragen und Lernen ({@link orderApplies}); die
   *  Gegner-Sitzung und eine ausdrücklich gewählte Einzellinie berührt sie nicht. */
  lineOrder: LineOrder = effectiveLineOrder(null, readLegacyFrequencyOrder());
  private lineTies = readLineTies();
  private learnOrder = readLearnOrder();
  private freqTried = false;
  /** Linien, Zustände und Einstellungen sind da (online oder aus der Offline-Kopie). Erst dann gibt es den Knopf
   *  „Reihenfolge": vorher stünde dort die Vorgabe statt der gespeicherten Wahl, und eine Wahl während des ersten Ladens
   *  würde von der eintreffenden Antwort wieder überschrieben. */
  sessionLoaded = false;
  /** „Kommentare zeigen" (0.893.0): Kommentare der zuletzt gespielten Züge während des Spiels in allen Modi, ohne Halt.
   *  Aus = wie bisher (Abfragen ohne Kommentare; Lern-Kontextkarte und COMMENT-Halt bleiben). Formen kommen nie
   *  während des Spiels, nur am Linienende. */
  showComments = readShowComments();
  /** Häufigkeiten über den Explorer (Fortschritt, Hinweis, Sortierung). */
  private readonly freq = new TrainerFrequencyLoader(() => this.explorer, () => this.cdr.markForCheck(), () => this.frequenciesDone());

  /** Reihenfolge nach einem Gegner (`?opponent=prep:<id>|league:<fide>`, „Alle in dieser Reihenfolge trainieren" der
   *  Spielerkarte, 2026-10-07): dieselben Trainingslinien wie dort, wahrscheinlichste zuerst; nur die Kapitel der Farbe
   *  (`?color=`). Ohne den Parameter bleibt der Trainer, wie er war. */
  opponent: string | null = null;
  /**
   * Der Gegner kommt vom Repertoire selbst (gespeichert an einem „Prep: …"-Repertoire), nicht aus der Adresse (0.999.3).
   * Dann ist es die Sitzung gegen den GESPEICHERTEN Gegner ({@link storedOpponentSession}): Abfragen bringt nur fällige
   * und noch nie trainierte Linien, Lernen alle, und die Reihenfolge-Einstellung gilt (bei Gleichstand seine
   * Reihenfolge). Die ausdrückliche Sitzung (`?opponent=` von der Spielerkarte) bleibt: alle Linien in seiner Reihenfolge.
   */
  private opponentStored = false;
  private opponentColor: TrainColor | null = null;
  /** Linien-Schlüssel → Platz in der Reihenfolge des Gegners; null = (noch) keine. */
  private opponentRank: Map<string, number> | null = null;
  /** Reihung des Gegners: lädt noch / da / Abruf gescheitert; `null` = keine Gegner-Sitzung. */
  private opponentRankState: 'loading' | 'loaded' | 'failed' | null = null;
  /** Ausdrückliche Wiederholung gegen den gespeicherten Gegner („Alle Linien üben", „Von vorn"): diese eine Sitzung bringt
   *  ALLE Linien, ohne Fälligkeit — bis zum nächsten Moduswechsel. */
  private practiceAll = false;
  /** Leerzustand gegen den gespeicherten Gegner (nichts fällig, nichts neu): so viele Linien brächte „Alle Linien üben";
   *  0 = der Knopf hätte nichts zu tun und fehlt. */
  practiceAllCount = 0;
  /** Einstieg der Gegner-Sitzung (`?line=` aus der Karte): diese Linie zuerst, danach die nach ihr in der Reihung. */
  private opponentStart: string | null = null;
  /** So viele Linien umfasst die Gegner-Sitzung (für „Alle N Linien … durch"). */
  opponentTotal = 0;
  /** Seine Partien je Stellung (0.892.0, `positions=true`) — für „in seinen Partien n× erreicht / ab hier keine mehr". */
  private opponentPositions: OpponentPositions | null = null;
  /** Wertungsband der Lichess-Schätzung („2000–2300"), `null` = keine Schätzung. */
  private opponentBand: string | null = null;
  /** Name des Gegners für die Anzeige (`?name=` von der Karte). */
  private opponentName: string | null = null;
  /** Filter für die Trainingslinien (`TRAINER_PASS_THROUGH`): aus der Adresse oder — ohne `?opponent=` — vom gespeicherten Gegner. */
  private opponentParams: Record<string, string> = {};
  private opponentSub: Subscription | null = null;
  /** Erstes Laden (PGN + Zustände); wird beim Verlassen abbestellt (Codereview F3-025). */
  private loadSub: Subscription | null = null;
  /** Abbruch-Token: nach ngOnDestroy baut keine verspätete Antwort mehr eine Sitzung (und startet keinen Explorer-Lauf). */
  private destroyed = false;

  // ===== Durchreicher fürs Template (Zustand liegt in Session, Häufigkeiten, Bewertungsvergleich) =====
  get phase(): TrainerPhase { return this.s.phase; }
  get mode(): TrainerMode { return this.s.mode; }
  get color(): TrainColor { return this.s.color; }
  get queue(): ParsedGame[] { return this.s.queue; }
  get qIndex(): number { return this.s.qIndex; }
  /** Brett: beim Durchklicken der fertigen Linie deren Stellung (Nachbetrachtung, 0.890.0). */
  get fen(): string { return this.peek.isOpen ? this.peek.fen : this.s.viewFen; }
  get dests(): Map<Key, Key[]> { return this.s.dests; }
  get lastMove(): [Key, Key] | undefined { return this.peek.isOpen ? this.peek.lastMove : this.s.viewLastMove; }
  get correct(): number { return this.s.correct; }
  get wrong(): number { return this.s.wrong; }
  get currentStreak(): number { return this.s.currentStreak; }
  get bestStreak(): number { return this.s.bestStreak; }
  get sessionUserMoves(): number { return this.s.sessionUserMoves; }
  get outcome(): TrainerOutcome { return this.s.outcome; }
  get expectedDisplay(): string { return this.s.expectedDisplay; }
  get wrongRevealed(): boolean { return this.s.wrongRevealed; }
  get learnWaits(): boolean { return this.s.learnWaits; }
  /** Hauptknopf der Leseansicht: weiter mit dem Lernen bzw. mit der nächsten Linie. */
  get readingNextKey(): string {
    if (this.phase === 'READ') return 'repertoireTrainer.' + (this.s.portionEnds.length < 2 ? 'playSelf' : this.s.portionMoves === 1 ? 'playMove' : 'playMoves');
    return 'repertoireTrainer.' + (this.phase !== 'LINE_DONE' ? 'resumeLearning' : this.pendingRepeat ? 'repeatLine' : 'nextLine');
  }
  leaveReading(): void { if (this.phase === 'LINE_DONE') this.continueLine(); else this.toggleReading(); }
  get pendingRepeat(): boolean { return this.s.pendingRepeat; }
  get nextRepeatAt(): string | null { return this.s.nextRepeatAt; }
  get oppMoving(): boolean { return this.s.oppMoving; }
  get isPlayable(): boolean { return !this.peek.isOpen && this.s.isPlayable; }
  get premovable(): boolean { return !this.peek.isOpen && this.s.premovable; }
  get progressPct(): number { return this.s.progressPct; }
  get currentLineLabel(): string { return this.s.currentLineLabel; }
  get currentLineChapter(): string { return this.s.currentLineChapter; }
  get movesInLine(): LineMoveToken[] { return this.s.movesInLine; }
  get currentComment(): string { return this.s.currentComment; }
  get currentMovePrettyLabel(): string { return this.s.currentMovePrettyLabel; }
  get holdLabel(): string { return this.s.holdLabel; }
  get userColorName(): 'white' | 'black' { return this.s.userColorName; }
  /** Die laufende Linie — zugleich die Kennung der Aufgabe fürs Brett (`[taskKey]`). */
  get currentLine() { return this.s.currentLine; }
  get boardTurn(): 'white' | 'black' { return this.s.boardTurn; }
  /** Kompakte Restzeit bis zur nächsten Fälligkeit, z. B. „4 h", „3 d", „2 w". */
  get nextDueLabel(): string { return relDueLabel(this.nextDueAt); }
  /** LINE_DONE: „in X" bis die gerade beendete Linie erneut abgefragt wird (Abfragen-Modus). */
  get nextRepeatLabel(): string { return relDueLabel(this.s.nextRepeatAt); }
  get freqLoading(): ExplorerAnalysisResult | null { return this.freq.progress; }
  get freqRunning(): boolean { return this.freq.running; }
  /** Hinweis unter der Leiste, wenn die Häufigkeiten fehlen oder unvollständig sind (i18n-Key). */
  get freqNotice(): string | null { return this.freq.notice; }
  get evalLoading(): boolean { return this.evalCmp.loading; }
  get evalDeltaPawns(): number | null { return this.evalCmp.deltaPawns; }
  get evalMateNote(): 'missed' | 'allowed' | null { return this.evalCmp.mateNote; }
  get evalDeltaAbsDisplay(): string { return this.evalCmp.deltaAbsDisplay(this.translate.currentLang()); }
  get evalFailed(): boolean { return this.evalCmp.failed; }
  get wrongShown(): boolean { return this.s.wrongShown; }
  get hints(): number { return this.s.hints; }
  get hintLevel(): number { return this.s.hintLevel; }
  get canHint(): boolean { return this.s.canHint; }
  get canSkip(): boolean { return this.s.canSkip; }
  get boardShapes(): DrawShape[] { return this.peek.isOpen ? [] : this.s.boardShapes; }
  /** Der Schalter „Kommentare zeigen" steht, solange eine Linie läuft (nicht im Lade-/Leer-/Fertig-Zustand). */
  get canToggleComments(): boolean { return !['LOADING', 'EMPTY', 'DONE'].includes(this.s.phase); }
  /** „Kommentare zeigen" an/aus (Taste K); gemerkt je Gerät. Hält das Spiel nicht an. */
  toggleShowComments(): void {
    this.showComments = !this.showComments;
    saveShowComments(this.showComments);
    this.cdr.markForCheck();
  }

  /** Chessable-Fehler je Linie (0.886.0) — einmal je Repertoire geladen; `null` = (noch) keine. */
  private chessableMisses: ChessableMisses | null = null;

  /** Nach einem Fehlzug: wie oft schon falsch (Chessable an diesem Zug, RookHub die Linie); `null` = nichts anzeigen. */
  get currentMiss(): MissInfo | null {
    if (this.s.phase !== 'FEEDBACK' || this.s.outcome !== 'wrong') return null;
    const line = this.s.currentLine;
    const lapses = line ? this.sr.stateOf(this.lineKeyOf(line))?.lapses ?? 0 : 0;
    return missAt(line, this.s.currentPly, this.s.color, this.chessableMisses, lapses);
  }

  /** Link der aktuellen Linie auf Chessable (nur mit `[ChessableOid]`). */
  get currentChessableUrl(): string | null {
    const oid = chessableOid(this.s.currentLine);
    return oid ? chessableUrl(oid) : null;
  }

  constructor(
    private route: ActivatedRoute,
    private training: RepertoireTrainingService,
    public prefs: PreferencesService,
    private translate: TranslateService,
    private cdr: ChangeDetectorRef,
    private stockfish: StockfishService,
    private dialog: MatDialog,
    private offlineQueue: OfflineQueueService,
    private explorer: RepertoireExplorerService,
    private snackbar: SnackbarService,
    private confirm: ConfirmService,
    /** Nur für die Reihenfolge nach einem Gegner (`?opponent=`); optional, damit die Specs ohne HTTP bauen. */
    @Optional() private http: HttpClient | null = null,
  ) {}

  private auth = injectOptional(AuthService);
  private boardEngine: TrainerEngineSource | null = injectOptional(BoardEngineService);

  /** „Linien wiederholen" (`?position=`): geht einem gespeicherten Gegner und `?line=` vor. `null` = ohne Filter. */
  positionFilter: TrainerPositionFilter | null = null;
  private router = injectOptional(Router);

  // ===== Nachbetrachtung (0.890.0): fertige Linie durchklicken, Engine zuschalten =====

  readonly engine = new TrainerEngine(() => this.boardEngine);

  get canReview(): boolean { return this.s.canReview; }
  get reviewPly(): number { return this.s.reviewPly; }
  /** Halbzüge der fertigen Linie (Schluss der Nachbetrachtung). */
  get reviewMax(): number { return this.s.currentPly; }
  get reviewComment(): string { return this.s.reviewComment; }
  get reviewLabel(): string { return plyPrettyLabel(this.shownLine, this.reviewPly - 1); }
  /** Offline (und ohne Engine-Dienst) gibt es keine Engine — Durchklicken geht trotzdem. */
  get reviewEngineAvailable(): boolean { return !this.offlineSession && this.engine.available; }
  get reviewEngineOn(): boolean { return this.engine.on; }

  reviewTo(ply: number): void { this.s.reviewTo(ply); }
  reviewStep(delta: number): void { this.s.reviewStep(delta); }

  /** Leseansicht auf/zu (Taste R). */
  toggleReading(): void {
    if (this.peek.isOpen) {
      const reading = this.peek.fromReading;
      this.endPeek();
      if (reading) return;   // von dort kam man
    }
    this.reading.toggle();
    this.syncReviewEngine();
    this.cdr.markForCheck();
  }

  toggleReviewEngine(): void {
    if (!this.reviewEngineAvailable) return;
    this.engine.toggle();
    this.syncReviewEngine();
    this.cdr.markForCheck();
  }

  /** Engine nur nach der Linie mit eingeschaltetem Schalter. Sie rechnet, was man gerade ansieht, auch Züge auf dem zweiten Brett. */
  private syncReviewEngine(): void {
    const want = this.s.canReview && !this.reading.isOpen && this.reviewEngineOn && this.reviewEngineAvailable && !this.destroyed;
    this.engine.sync(want ? this.fen : null);
  }

  private treeOf: { line: ParsedGame; fen: string; link: string | null } | null = null;
  /** Die gezeigte Stellung im Baum, nur dieses Repertoire; bei Zügen aus dem Kommentar und eigenen die, von der sie abgehen (der Baum kennt sie nicht). Wie die Leseansicht nicht mitten im Abfragen: der Baum zeigt die Lösung. */
  get treeLink(): string | null {
    const line = this.shownLine, reading = this.reading.isOpen;
    if (!line || this.offlineSession || !(reading || this.reading.available)) return null;
    const fen = reading ? this.reading.cursor.position().fen : this.peek.commentMove ? line.fens[this.variants.ply + 1] : this.fen;
    if (this.treeOf?.line !== line || this.treeOf.fen !== fen) {
      const sans = reading ? pathWritten(this.reading.cursor) : pathInLine(line, fen, this.s.currentPly, null, []);
      const query = sans && new URLSearchParams({ moves: movesParam(sans), color: this.colorOf(line), only: `${this.repertoireId}` });
      this.treeOf = { line, fen, link: query && `/repertoires/tree?${query}` };
    }
    return this.treeOf.link;
  }

  /** Die gespielte Linie im Analysebrett (neuer Tab). */
  get analysisLink(): string | null {
    const line = this.s.currentLine;
    return line ? lineAnalysisLink(line, this.s.currentPly, this.userColorName, { id: this.repertoireId, name: this.repertoireName }) : null;
  }

  /** „Teilen“ (Wunsch 05.12.2026): die Linie samt Varianten, Stelle = Zug der Nachbetrachtung. Angeboten im Kasten
   *  „Linie fertig“ neben „Im Analysebrett öffnen“ — mitten in der Abfrage lenkte ein Knopf neben dem Brett nur ab. */
  readonly shareTarget = (): RepertoireShareTarget | null => {
    const line = this.s.currentLine;
    if (!line) return null;
    return lineShareTarget({ repertoireId: this.repertoireId, repertoireName: this.repertoireName, game: line,
      raw: this.rawByLine.get(line), ply: this.reading.isOpen ? this.reading.ply : this.phase === 'LINE_DONE' ? this.reviewPly : this.s.currentPly,
      flipped: this.userColorName === 'black' });
  };

  ngOnInit(): void {
    this.s.learnSettings = readLearnSettings();
    this.frame.load();
    this.repertoireId = Number(this.route.snapshot.paramMap.get('id')) || 0;
    this.chapterFilter = this.route.snapshot.queryParamMap.get('chapter');
    this.s.mode = this.route.snapshot.queryParamMap.get('mode') === 'learn' ? 'learn' : 'quiz';
    this.singleLineKey = this.route.snapshot.queryParamMap.get('line');
    this.opponent = trainingLinesUrl(this.route.snapshot.queryParamMap.get('opponent')) ? this.route.snapshot.queryParamMap.get('opponent') : null;
    this.opponentName = this.route.snapshot.queryParamMap.get('name');
    const oc = this.route.snapshot.queryParamMap.get('color');
    this.opponentColor = oc === 'w' || oc === 'b' ? oc : null;
    if (this.opponent) {
      for (const k of TRAINER_PASS_THROUGH) {
        const v = this.route.snapshot.queryParamMap.get(k);
        if (v) this.opponentParams[k] = v;
      }
    }
    this.positionFilter = TrainerPositionFilter.from(this.route.snapshot.queryParamMap);
    if (this.positionFilter) this.opponent = this.singleLineKey = null;
    this.positionFilter?.resolveNext(id => this.training.getRepertoireMeta(id), () => this.cdr.markForCheck());
    this.stockfish.init().catch(() => {});
    this.loadRepertoire();
  }

  /** Ladefehler ohne Offline-Kopie (G3-003): dann steht im Leerzustand app-load-error bzw. „gibt es nicht (mehr)“
   *  statt „Noch keine Linien im Übungspool“ samt wirkungslosem „Alle in den Pool“. */
  loadError: unknown = null;
  get loadMissing(): boolean { return this.loadError !== null && loadErrorKind(this.loadError) === 'missing'; }

  /** „Erneut versuchen“ nach einem Ladefehler. */
  retryLoad(): void {
    this.loadError = null;
    this.s.phase = 'LOADING';
    this.cdr.markForCheck();
    this.loadRepertoire();
  }

  private loadRepertoire(): void {
    this.loadSub?.unsubscribe();
    if (isOfflineMode()) this.startFromCopy(() => this.loadFromServer()); else this.loadFromServer();
  }

  private loadFromServer(): void {
    this.loadSub = forkJoin({
      pgn: this.training.getPgn(this.repertoireId),
      states: this.training.getLineStates(this.repertoireId),
      positions: this.loadPositions(),
      meta: this.loadMeta(),
      config: this.loadConfig(),
    }).subscribe({
      next: ({ pgn, states, positions, meta, config }) => {
        this.shared = meta?.isOwner === false;
        if (meta?.name && !this.repertoireName) this.repertoireName = meta.name;
        this.useStoredOpponent(meta?.opponent ?? null);
        // Eine vorhandene Offline-Kopie beim Online-Öffnen aktuell halten (No-op ohne Kopie) — samt den Einstellungen,
        // damit offline dieselbe Reihenfolge und dieselben Intervalle gelten.
        void refreshRepertoireOffline(this.repertoireId, pgn, states, { ...this.useConfig(config), positions });
        void this.initSession(pgn, states, positions).then(() => this.reportCounted());
        this.loadChessableMisses(pgn);
      },
      error: err => {
        // Server unerreichbar → heruntergeladene Kopie verwenden (Offline-Training); ohne Kopie
        // zeigt der Leerzustand den Ladefehler (nie „keine Linien“).
        this.startFromCopy(() => {
          this.loadError = err ?? true;
          this.s.phase = 'EMPTY';
          this.cdr.markForCheck();
        });
      },
    });
  }

  /** Stand je Stellung; ohne ihn (Ausfall, Test-Doubles ohne die Methode) zählt der Stand der Linien. */
  private loadPositions(): Observable<PackedPositions | null> {
    return (this.training.getPositionStates?.(this.repertoireId) ?? of(null)).pipe(map(p => p && packPositions(p)), catchError(() => of(null)));
  }

  /** Dem Server sagen, welche Linien vollständig nach Stellungen zählen: sonst nennt die Übersicht andere fällige als der Trainer. */
  private reportCounted(): void {
    const keys = this.destroyed ? [] : this.sr.uncounted().slice(0, MAX_LINE_KEYS);
    if (keys.length) this.training.countByPosition(this.repertoireId, keys).pipe(catchError(() => EMPTY)).subscribe();
  }

  /** Sitzung aus der heruntergeladenen Kopie beginnen; `none`, wenn es keine (lesbare) gibt. */
  private startFromCopy(none: () => void): void {
    if (!getRepertoireOffline(this.repertoireId)) { none(); return; }
    this.loadSub = readRepertoireOfflinePgn(this.repertoireId).subscribe(pgn => { if (pgn === null) none(); else this.startCopy(pgn); });
  }

  private startCopy(pgn: string): void {
    const cached = getRepertoireOffline(this.repertoireId);
    if (!cached) return;
    this.offlineSession = true;
    this.repertoireName ??= cached.meta?.name || null;
    this.sr.setSrLevels(cached.config);
    // Offline gibt es keine Gegner-Sitzung (die Reihung käme vom Server): ein gewähltes „Nach dem Gegner" fällt auf die Vorgabe.
    this.lineOrder = effectiveLineOrder(cached.lineOrder, readLegacyFrequencyOrder());
    this.skippedChapters = new Set(cached.skippedChapters);
    this.decisions = cached.decisions ?? NO_DECISIONS;
    void this.initSession(pgn, cached.states, cached.positions ?? null);
  }

  /** Name + gespeicherter Gegner (`GET /api/repertoires/{id}`). Ein Ausfall ändert nichts (Titel bleibt „Repertoire-Trainer“, kein
   *  Gegner) und fällt NICHT in die Offline-Kopie. `?.`: Test-Doubles ohne die Methode(n). */
  private loadMeta(): Observable<RepertoireMeta | null> {
    const meta: Observable<RepertoireMeta | null> = this.training.getRepertoireMeta?.(this.repertoireId)
      ?? this.training.getRepertoireName?.(this.repertoireId)?.pipe(map((name): RepertoireMeta => ({ name, opponent: null })))
      ?? of(null);
    return meta.pipe(catchError(() => of(null)));
  }

  /** Effektive SR-Intervalle + gewählte Reihenfolge (`GET …/training/config`, EIN Abruf). Ein Ausfall hält den Trainer nicht
   *  auf und fällt NICHT in die Offline-Sitzung: dann gelten die Werte einer Offline-Kopie bzw. die Vorgaben. `?.`: Test-Doubles
   *  ohne die Methode. */
  private loadConfig(): Observable<SrConfigDto | null> {
    return (this.training.getConfig?.(this.repertoireId) ?? of(null)).pipe(catchError(() => of(null)));
  }

  /** Einstellungen vom Server übernehmen; liefert, was davon in eine Offline-Kopie gehört (offline gilt dann dasselbe). */
  private useConfig(config: SrConfigDto | null): OfflineTrainerSettings {
    if (!config) {
      // Server-Einstellungen nicht zu haben: was die Offline-Kopie weiß, sonst Vorgabe/Geräte-Schalter (steht schon).
      const cached = getRepertoireOffline(this.repertoireId);
      if (cached) {
        this.lineOrder = effectiveLineOrder(cached.lineOrder, readLegacyFrequencyOrder(), this.storedOpponentSession);
        this.skippedChapters = new Set(cached.skippedChapters);
        this.decisions = cached.decisions ?? NO_DECISIONS;
      }
      return {};
    }
    this.lineOrder = effectiveLineOrder(config.lineOrder, readLegacyFrequencyOrder(), this.storedOpponentSession);
    this.skippedChapters = new Set(config.skippedChapters);
    this.decisions = config.decisions ?? NO_DECISIONS;
    // Kapitelfarben aus dem Konto (1.020.2): nach dem Abmelden bzw. auf einem neuen Gerät sonst wieder die Auto-Erkennung.
    const recolored = storeRepertoireColor(this.repertoireId, config.repertoireColor);
    if ((mergeChapterColorsFromServer(this.repertoireId, config.chapterColors) || recolored) && this.allLines.length)
      this.chapterColors = chapterColorsOf(this.repertoireId, this.allLines);
    return { ...this.useLevels(config), lineOrder: config.lineOrder ?? null, skippedChapters: config.skippedChapters ?? null, decisions: config.decisions ?? null };
  }

  /** Nur die effektiven Intervalle übernehmen (Reihenfolge nach Wiederkehr, lokales Fälligkeits-Rechnen). */
  private useLevels(config: SrConfigDto): OfflineTrainerSettings {
    const levels = Array.isArray(config.effective) && config.effective.length ? config.effective : null;
    this.sr.setSrLevels(levels);
    return levels ? { config: levels } : {};
  }

  /** Ohne `?opponent=` in der Adresse gilt der Gegner, den ein „Prep: …"-Repertoire beim Anlegen behalten hat (0.894.0) —
   *  egal ob der Trainer von der Detailseite, der Liste oder dem Dashboard kommt. Die Adresse geht immer vor. */
  private useStoredOpponent(o: RepertoireOpponent | null): void {
    if (this.positionFilter || this.opponent || !o || !trainingLinesUrl(o.opponent)) return;
    this.opponent = o.opponent;
    this.opponentStored = true;
    this.opponentName ??= o.name || null;
    if (!this.opponentColor && (o.color === 'w' || o.color === 'b')) this.opponentColor = o.color;
    this.opponentParams = {};
    for (const k of TRAINER_PASS_THROUGH) {
      const v = o.params?.[k];
      if (typeof v === 'string' && v) this.opponentParams[k] = v;
    }
  }

  /** Session aus PGN + SR-Zuständen aufbauen (frisch vom Server oder aus der Offline-Kopie). */
  private async initSession(pgn: string, states: LineStateDto[], positions: PackedPositions | null = null): Promise<void> {
    // Info-Linien (Erklärungen, siehe isInfoLineGame) werden nicht abgefragt — weder im Quiz noch im
    // Lern-Modus, und „Alle in den Pool" nimmt sie nicht auf. Ansehen kann man sie in der Linienliste.
    // Das GANZE Repertoire, in Portionen (0.712.0) — vorher fragte der Trainer nur die ersten 2 MB/500 Partien ab.
    // Große Repertoires lesen Worker, die geduldeten Züge daneben in einem eigenen.
    const [graph, parsed] = exceedsSyncLimits(pgn)
      ? await Promise.all([loadToleranceGraph(pgn), parsePgnTextParallel(pgn)])
      : [buildToleranceGraph(pgn), parsePgnTextWithSource(pgn)];
    if (this.destroyed) return;   // während des Zerlegens verlassen (F3-025)
    this.s.graph = graph;
    const { lines, notes } = splitNotes(parsed);
    this.ownNotes = notes;
    this.allLines = lines.filter(p => !isInfoLineGame(p.raw)).map(p => p.game);
    this.s.lines = lines.map(p => p.game);
    this.rawByLine = new WeakMap(parsed.map(p => [p.game, p.raw] as [ParsedGame, string]));
    // Trainingsfarbe je Kapitel automatisch erkennen + manuelle Overrides drüberlegen. Dadurch
    // wird jede Linie aus der RICHTIGEN Seite abgefragt, auch wenn das Repertoire Kapitel beider
    // Farben mischt.
    this.chapterColors = chapterColorsOf(this.repertoireId, this.allLines);
    this.sr.setStates(states);
    this.sr.setPositions(positions);
    this.sessionLoaded = true;
    if (this.opponent && !this.offlineSession) {
      // Gegen einen Gegner (2026-10-08): ?line= ist der EINSTIEG — die Linie sofort zeigen, die Reihung im Hintergrund nachholen.
      this.opponentStart = this.singleLineKey;
      this.singleLineKey = null;
      if (this.opponentStart) this.buildQueue();
      this.loadOpponentOrder(!this.opponentStart);
    }
    else if (this.wantsFrequencies) this.loadFrequencies();
    else this.buildQueue();
  }

  /** Chessable-Fehler nachladen — nur, wenn das Repertoire Chessable-Linien hat; ein Ausfall ändert nichts (Anzeige fehlt dann). */
  private loadChessableMisses(pgn: string): void {
    if (!pgn.includes('[ChessableOid ')) return;
    this.training.getChessableMisses?.(this.repertoireId)?.subscribe({
      next: m => { if (!this.destroyed) { this.chessableMisses = m; this.cdr.markForCheck(); } },
      error: () => {},
    });
  }

  ngOnDestroy(): void {
    document.body.classList.remove(LEARN_FRAME);
    this.destroyed = true;
    this.loadSub?.unsubscribe();
    this.s.clearTimers(); this.freq.dispose(); this.opponentSub?.unsubscribe(); this.positionFilter?.dispose();
    this.engine.sync(null);
  }

  /** Die Trainingslinien gegen den Gegner holen (alle, nicht nur die ersten 50). <paramref name="wait"/>: bis dahin „Lädt";
   *  sonst läuft schon die Einstiegslinie, und die Reihung hängt die weiteren Linien an. */
  private loadOpponentOrder(wait: boolean): void {
    const url = trainingLinesUrl(this.opponent);
    if (!url || !this.http) {
      this.opponent = null; this.opponentStored = false;
      this.lineOrder = effectiveLineOrder(this.lineOrder, false);   // ohne Gegner kein „Nach dem Gegner"
      if (wait) this.buildQueue();
      return;
    }
    this.opponentRankState = 'loading';
    if (wait) this.s.phase = 'LOADING';
    let params = new HttpParams().set('repertoire', this.repertoireId).set('take', TRAINING_LINES_ALL).set('positions', 'true')
      .set('chapterColors', JSON.stringify(Object.fromEntries(this.chapterColors)));
    if (this.opponentColor) params = params.set('color', this.opponentColor);
    for (const [k, v] of Object.entries(this.opponentParams)) params = params.set(k, v);
    this.opponentSub = this.http.get<TrainingLines>(url, { params }).subscribe({
      next: r => {
        this.opponentRank = new Map(r.lines.map((l, i) => [l.key, i]));
        this.opponentPositions = r.positions ?? null;
        this.opponentBand = r.lichessBand ?? null;
        if (r.color === 'w' || r.color === 'b') this.opponentColor = r.color;
        this.opponentRankState = 'loaded';
        if (wait) this.buildWhenOrderReady(); else this.opponentOrderArrived();
      },
      error: () => {
        // ohne die Reihenfolge weiter — aber nicht still
        this.opponentRank = null;
        this.opponentRankState = 'failed';
        if (wait) this.buildWhenOrderReady();
        // Gegen den gespeicherten Gegner kommen die weiteren Linien trotzdem (Gleichstand dann in Repertoire-Reihenfolge).
        else if (this.storedOpponentSession) this.opponentOrderArrived();
        else this.cdr.markForCheck();   // läuft schon die Einstiegslinie, zeichnet sonst nichts den Hinweis (OnPush)
      },
    });
  }

  /** Linien dieser Sitzung (Kapitel-Filter, Farbe je Kapitel). */
  private get lineSet(): TrainerLineSet {
    return { lines: this.allLines, chapter: this.chapterFilter, colorOf: l => this.colorOf(l) };
  }

  /** Sitzung gegen den GESPEICHERTEN Gegner eines „Prep: …"-Repertoires (online; offline gibt es keine Gegner-Sitzung). */
  get storedOpponentSession(): boolean { return this.opponentStored && !!this.opponent && !this.offlineSession; }

  /** Die ausdrückliche Gegner-Sitzung (`?opponent=` in der Adresse): alle Linien in seiner Reihenfolge, ohne Fälligkeit. */
  private get explicitOpponentSession(): boolean { return !!this.opponent && !this.opponentStored && !this.offlineSession; }

  /** Hinweis unter der Kopfleiste (i18n-Key) — passend zur GELTENDEN Reihenfolge: „Reihenfolge nach Gegner" nur, wenn
   *  wirklich nach ihm gereiht wird; gegen den gespeicherten Gegner sonst, was von ihm noch gilt (Farbe, Gleichstand). */
  get opponentNotice(): string | null {
    if (!this.opponent || this.offlineSession) return null;
    if (this.opponentRankState === 'failed') return 'repertoireTrainer.opponentFailed';
    if (this.opponentRankState !== 'loaded') return null;
    if (!this.opponentStored || (this.lineOrder === 'opponent' && this.orderApplies)) return 'repertoireTrainer.opponentOrder';
    const effective = !this.orderApplies ? 'repertoire' : this.lineOrder === 'frequency' && !this.freq.available ? DEFAULT_LINE_ORDER : this.lineOrder;
    return effective === 'leastTrained' || effective === 'mostTrained' ? 'repertoireTrainer.opponentPrepTies' : 'repertoireTrainer.opponentPrep';
  }

  /** Die Linien der ausdrücklichen Gegner-Sitzung (Farbe, Reihung, Einstieg). */
  private opponentLines(): ParsedGame[] {
    return opponentLines(this.lineSet, {
      color: this.opponentColor, rank: this.opponentRank, start: this.opponentStart, isPaused: k => this.isPausedKey(k),
    });
  }

  /**
   * Die Linien der Sitzung gegen den gespeicherten Gegner: Abfragen nur fällige oder noch nie trainierte (außer bei der
   * ausdrücklichen Wiederholung, `all`), Lernen alle — in der gewählten Reihenfolge, eine Einstiegslinie (`?line=`) vorn.
   * Solange seine Reihung noch lädt, steht der Rest schon da (Gleichstand in Repertoire-Reihenfolge) und wird neu
   * gereiht, sobald sie kommt — ohne die laufende Linie anzufassen ({@link extendOpponentQueue}).
   */
  private storedOpponentQueue(now: number, all = this.practiceAll): ParsedGame[] {
    const dueOnly = this.mode === 'quiz' && !all;
    return storedOpponentLines(this.lineSet, {
      color: this.opponentColor,
      start: this.opponentStart,
      isPaused: k => this.isPausedKey(k),
      keep: dueOnly ? l => isStateDueOrUntrained(this.sr.stateOf(lineKeyOf(l)), now) : null,
      order: lines => this.ordered(lines),
    });
  }

  /** Die Reihung (bzw. ihr Ausfall) kam, während die Einstiegslinie läuft: die weiteren Linien anhängen, die laufende bleibt. */
  private opponentOrderArrived(): void {
    this.extendOpponentQueue();
    // „Häufigste zuerst" gegen den gespeicherten Gegner: die Häufigkeiten im Hintergrund holen, ohne die laufende Linie
    // anzuhalten — danach wird nur der Rest neu gereiht ({@link frequenciesDone}).
    if (this.storedOpponentSession && this.orderApplies && this.lineOrder === 'frequency' && !this.freq.available) {
      this.freq.load(this.repertoireId, Object.fromEntries(this.chapterColors));
    }
  }

  /** Die Warteschlange fortschreiben, ohne die laufende Linie anzufassen. */
  private extendOpponentQueue(): void {
    const queue = this.storedOpponentSession
      ? continueQueue(this.s.queue, this.s.qIndex, this.storedOpponentQueue(Date.now()))
      : extendQueue(this.s.queue, this.s.qIndex, this.opponentLines());
    this.opponentTotal = queue.length;
    this.s.extend(queue);
  }

  /** Die Reihung des Gegners ist da (oder gescheitert) und noch läuft nichts: aufbauen — „Häufigste zuerst" holt gegen den
   *  gespeicherten Gegner erst noch die Häufigkeiten (Ladeansicht mit „Überspringen" wie sonst). */
  private buildWhenOrderReady(): void {
    if (this.storedOpponentSession && this.orderApplies && this.lineOrder === 'frequency' && !this.freq.available) this.loadFrequencies();
    else this.buildQueue();
  }

  /** Die Häufigkeiten sind da (oder der Abruf ist beendet): aufbauen — außer sie kamen im Hintergrund, während gegen den
   *  gespeicherten Gegner schon eine Linie läuft; dann nur den Rest neu reihen. */
  private frequenciesDone(): void {
    this.freqTried = true;
    if (this.s.phase !== 'LOADING' && this.storedOpponentSession && this.s.queue.length > 0) this.extendOpponentQueue();
    else this.buildQueue();
  }

  /** Reihenfolge der Warteschlange ({@link lineOrder}, `orderLines`) — `lines` in Repertoire-Reihenfolge. „Häufigste zuerst"
   *  ohne Häufigkeiten (offline, Abruf gescheitert) fällt auf die Vorgabe. Gegen den gespeicherten Gegner entscheidet bei
   *  Gleichstand seine Reihenfolge (solange sie fehlt: die des Repertoires). */
  private ordered(lines: ParsedGame[]): ParsedGame[] {
    if (!this.orderApplies) return [...lines];
    const levels = this.sr.effectiveSrLevels();   // einmal je Warteschlange (liest ggf. die Offline-Kopie)
    const rank = this.opponentRank;
    return orderLines(lines, {
      order: this.lineOrder,
      mode: this.mode,
      tiesInOrder: this.lineTies === 'repertoire',
      returnHours: l => hoursUntilReturnIfSolved(this.sr.stateOf(lineKeyOf(l)), levels),
      frequency: this.freq.available ? l => this.freq.freqOf(l) : null,
      ...(this.storedOpponentSession ? { opponent: { rank: rank ? (l: ParsedGame) => rank.get(lineKeyOf(l)) ?? UNRANKED : null } } : {}),
    });
  }

  /** Die Einstellung gilt; sonst kommen die Linien beim Lernen so, wie sie im Repertoire stehen ({@link learnOrder}). */
  get orderApplies(): boolean { return this.mode === 'quiz' || this.learnOrder === 'same'; }

  /** „Häufigste zuerst" gilt, und die Häufigkeiten sind noch nicht geholt. */
  private get wantsFrequencies(): boolean {
    return this.lineOrder === 'frequency' && this.orderApplies && !this.offlineSession && !this.freq.available && !this.freqTried;
  }

  /** Der Knopf „Reihenfolge" steht, sobald die Einstellung geladen ist — nicht im Leerzustand (nichts zu ordnen) und nicht
   *  in der AUSDRÜCKLICHEN Gegner-Sitzung (dort bestimmt der Gegner die Reihenfolge); gegen den gespeicherten Gegner gilt
   *  die Einstellung, also steht er. Offline blendet die Vorlage die ganze Gruppe aus. */
  get showOrderButton(): boolean { return this.sessionLoaded && this.phase !== 'EMPTY' && !this.explicitOpponentSession; }

  /** Ohne Reihenfolge-Knopf (Leerzustand, ausdrückliche Gegner-Sitzung) rückt das ⋮ am Handy in die Titelzeile, statt allein
   *  in einer eigenen Zeile zu stehen (DESIGN 5.5). Während des ersten Ladens bleibt es, wo es danach steht — kein Sprung. */
  get moreSolo(): boolean { return this.phase === 'EMPTY' || this.explicitOpponentSession; }

  /** Die gerade beendete bzw. laufende Sitzung gegen den gespeicherten Gegner war aufs Fällige beschränkt (Abfragen ohne
   *  ausdrückliche Wiederholung) — dann sagt der Abschluss das und bietet „Alle Linien üben" statt „Von vorn". */
  get opponentDueOnly(): boolean { return this.storedOpponentSession && this.mode === 'quiz' && !this.practiceAll; }

  /** i18n-Schlüssel der geltenden Reihenfolge — Beschriftung des Knopfs in der Kopfleiste. */
  get lineOrderLabelKey(): string { return lineOrderLabelKey(this.orderApplies ? this.lineOrder : 'repertoire'); }

  /** Knopf „Reihenfolge": der geteilte Dialog speichert die Wahl je Nutzer und Repertoire am Server (offline ausgeblendet,
   *  wie Intervalle und Zurücksetzen); danach wird die Sitzung in der neuen Reihenfolge aufgebaut. */
  openOrder(): void {
    if (this.offlineSession || !this.sessionLoaded) return;
    openTrainOrderDialog(this.dialog, {
      repertoireId: this.repertoireId, repertoireName: this.repertoireName, current: this.lineOrder,
      hasOpponent: this.storedOpponentSession,   // „Nach dem Gegner" gibt es nur mit gespeichertem Gegner
    })
      .subscribe(order => { if (order) this.useLineOrder(order); });
  }

  /** Reihenfolge wechseln — baut die Sitzung neu auf (wie ein Moduswechsel); „Häufigste zuerst" holt erst die Häufigkeiten. */
  private useLineOrder(order: LineOrder): void {
    const ties = readLineTies(), learn = readLearnOrder(), ask = readAskScope();
    if (this.destroyed || (order === this.lineOrder && ties === this.lineTies && learn === this.learnOrder && ask === this.askScope)) return;
    this.lineOrder = order;
    this.lineTies = ties;
    this.learnOrder = learn;
    // Ein noch laufender Häufigkeits-Abruf baute sonst später ein zweites Mal neu auf — mitten in der Sitzung.
    if (order !== 'frequency') this.freq.cancel();
    // Gegen den gespeicherten Gegner wartet der Aufbau noch auf dessen Reihung: die Wahl nur merken — aufgebaut wird EINMAL,
    // wenn sie da ist ({@link buildWhenOrderReady}); sonst spränge die eben begonnene Linie beim Eintreffen der Reihung.
    if (this.opponentRankState === 'loading' && this.s.phase === 'LOADING') { this.cdr.markForCheck(); return; }
    if (order === 'frequency' && this.orderApplies && !this.freq.available) this.loadFrequencies();
    else this.buildQueue();
    this.cdr.markForCheck();   // OnPush: die Antwort des Dialogs markiert diese Ansicht nicht
  }

  /** „Nur die Stellung“ gibt es beim Abfragen, auch offline und gegen einen Gegner. */
  get canAskPosition(): boolean { return this.sessionLoaded && this.mode === 'quiz' && this.phase !== 'EMPTY'; }
  get asksPosition(): boolean { return this.askScope === 'position'; }

  /** Dieselbe Einstellung wie im Dialog „Reihenfolge im Training“, hier in einem Griff. */
  toggleAskPosition(): void {
    saveAskScope(this.asksPosition ? 'line' : 'position');
    this.useLineOrder(this.lineOrder);
  }

  // ===== Kapitel zum Lernen (#88) =====

  /** Beim Lernen ausgelassene Kapitel; ein ausdrücklich gewähltes Kapitel, eine Linie, Stellung oder ein Gegner geht vor. */
  private skippedChapters: ReadonlySet<string> = new Set();
  private get chaptersApply(): boolean { return this.mode === 'learn' && this.wholeRepertoire; }
  private get wholeRepertoire(): boolean { return !this.chapterFilter && !this.singleLineKey && !this.positionFilter && !this.opponent; }

  // ===== Entscheidungen zwischen mehreren eigenen Zügen (#88) =====

  private decisions: RepertoireDecisions = NO_DECISIONS;
  /** Einmal je Warteschlange; `undefined` = noch nicht bestimmt. */
  private decidedScope: DecisionScope | null | undefined;

  /** Was die Entscheidungen für die Linien heißen, beim Lernen und beim Abfragen; `null` = nichts entschieden oder ausdrücklich
   *  etwas anderes gewählt (Kapitel, Linie, Stellung, Gegner). */
  private get decided(): DecisionScope | null {
    if (!this.wholeRepertoire || !(Object.keys(this.decisions.choices).length + Object.keys(this.decisions.lines).length)) return null;
    return this.decidedScope ??= new DecisionScope([...this.forks.values()], l => this.colorOf(l), this.decisions);
  }

  private forksOf: ReadonlyMap<string, Fork> | null = null;
  private get forks(): ReadonlyMap<string, Fork> {
    return this.forksOf ??= new Map(repertoireForks(this.allLines, l => this.colorOf(l)).map(f => [f.key, f]));
  }

  private notesOf: { line: ParsedGame; notes: ReadonlyMap<number, ForkNote> } | null = null;
  /** Beim Lernen im Text hinter dem eigenen Zug: die anderen, die das Repertoire hier hat, mit dem Weg zum Vergleich. */
  get forkNotes(): ReadonlyMap<number, ForkNote> | null {
    const line = this.shownLine;
    if (this.mode !== 'learn' || !line || this.offlineSession) return null;
    if (this.notesOf?.line !== line) this.notesOf = { line, notes: forkNotes(line, this.colorOf(line), this.forks, this.decisions, new Set(this.learnScope)) };
    return this.notesOf.notes;
  }

  private shared = false;
  private homeOf: { line: ParsedGame; home: TakeHome } | null = null;
  /** Wohin „Bis … übernehmen“ an den ausprobierten Zügen gehört; offline geht es nicht. */
  get takeHome(): TakeHome | null {
    const line = this.shownLine;
    if (!line || this.offlineSession) return null;
    if (this.homeOf?.line !== line) this.homeOf = { line, home: { repertoireId: this.repertoireId, color: this.colorOf(line),
      content: { lines: this.allLines, colorOf: l => this.colorOf(l), decisions: this.decisions } } };
    return this.homeOf.home;
  }

  /** Züge übernehmen und Kommentare schreiben, in der Leseansicht wie beim Spielen. */
  readonly taker = injectMoveTaker({
    home: () => this.takeHome,
    shared: () => this.shared,
    path: onLine => {
      if (this.reading.isOpen) return onLine ? mainPath(this.reading.cursor) : pathInReading(this.reading.cursor);
      const line = this.shownLine, ply = this.variants.ply + 1, move = this.peek.commentMove;
      if (!line) return null;
      return onLine || !move ? movesTo({ startFen: line.fens[0], moves: line.moves }, ply) : pathInLine(line, move.fen!, ply, move, this.peek.commentParts);
    },
    taken: result => this.onMovesTaken(result),
    noted: (moves, notes) => {
      this.ownNotes = withNotes(this.ownNotes, moves, notes);
      this.readings.clear();
      this.reading.refresh();
      this.text.reset();
      this.cdr.markForCheck();
    },
  });

  /** Der Text nennt die Alternative sofort; gelernt wird Neues ab dem nächsten Aufbau der Warteschlange. */
  onMovesTaken(result: TakeMovesResult): void {
    const line = this.shownLine;
    if (!line || result.repertoireId !== this.repertoireId) return;
    this.allLines = withTaken(this.allLines, line, result.moves);
    if (result.choices) this.decisions = { ...this.decisions, choices: { ...this.decisions.choices, ...result.choices } };
    updateRepertoireOfflineSettings(this.repertoireId, { decisions: this.decisions });
    this.forksOf = this.notesOf = this.homeOf = null;
    this.branches.reset();
    this.chaptersOf = null;
    this.decidedScope = undefined;
    this.cdr.markForCheck();
  }

  /** Beim Lernen: die Stellung der letzten Verzweigung, wenn dort eigene Züge zur Wahl stehen. */
  get forkHere(): string | null {
    const line = this.shownLine, ply = this.branchPath[this.branchPath.length - 1]?.ply;
    if (!line || ply === undefined || this.offlineSession || (line.fens[ply].split(' ')[1] === 'b') !== (this.colorOf(line) === 'b')) return null;
    return forkKey(line, ply, this.colorOf(line));
  }

  /** Die laufende Linie beginnt später, weil der Weg dorthin über einen abgewählten Zug ginge. */
  get startsLater(): boolean { const line = this.s.currentLine; return !!line && !this.peek.other && !!this.decided?.startOf(line); }

  /** Die Linien, um die es beim Lernen geht — aus ihnen kommen Warteschlange, Alternativen und deren Lernstand. */
  private get learnScope(): ParsedGame[] {
    const decided = this.decided;
    if (this.chaptersApply || decided) {
      const lines = this.chaptersApply ? withoutChapters(this.allLines, this.skippedChapters) : this.allLines;
      return decided ? lines.filter(l => !decided.rests(l)) : lines;
    }
    return this.chapterFilter && !this.singleLineKey ? linesInChapter(this.allLines, this.chapterFilter) : this.allLines;
  }

  private isOpenLine(line: ParsedGame): boolean { return this.isLearnable(line) && !this.decided?.rests(line); }

  private chaptersOf: LearnChapter[] | null = null;
  private get chapters(): LearnChapter[] {
    return this.chaptersOf ??= learnChapters(playableLines({ ...this.lineSet, chapter: null }), l => this.colorOf(l), l => this.isOpenLine(l));
  }

  /** Beschriftung des Knopfs „Kapitel zum Lernen“; `null` = kein Knopf (nur ein Kapitel, anderer Modus, Auswahl gilt nicht). */
  get learnChaptersLabel(): { key: string; n: number; total: number } | null {
    if (!this.sessionLoaded || this.offlineSession || !this.chaptersApply || this.chapters.length < 2) return null;
    const total = this.chapters.length, n = this.chapters.filter(c => !this.skippedChapters.has(c.key)).length;
    return { key: 'repertoireTrainer.learnChapters.' + (n === total || n === 0 ? 'allChapters' : 'some'), n: n || total, total };
  }

  /** In der Auswahl ist nichts mehr offen, in den ausgelassenen Kapiteln schon. */
  get openElsewhere(): boolean {
    return !!this.learnChaptersLabel && this.chapters.some(c => this.skippedChapters.has(c.key) && c.open > 0);
  }

  openLearnChapters(): void {
    openLearnChaptersDialog(this.dialog, {
      repertoireId: this.repertoireId, repertoireName: this.repertoireName, chapters: this.chapters, skipped: this.skippedChapters,
      colorOf: l => this.colorOf(l), isOpen: l => this.isOpenLine(l),
    }).subscribe(skipped => {
      if (!skipped || this.destroyed) return;
      this.skippedChapters = new Set(skipped);
      this.buildQueue();
      this.cdr.markForCheck();
    });
  }

  /** Häufigkeiten holen — Runde um Runde, bis alles ausgewertet ist; dann die Sitzung aufbauen. */
  private loadFrequencies(): void {
    this.s.clearTimers();
    this.s.phase = 'LOADING';
    this.freq.load(this.repertoireId, Object.fromEntries(this.chapterColors));
  }

  /** Abruf beendet ODER übersprungen: mit dem, was da ist, weiter. */
  finishFrequencies(): void { this.freq.finish(); }

  /** Häufigkeit der aktuellen Linie für die Anzeige, `null` = aus/unbekannt. */
  get currentLineFrequency(): number | null {
    if (this.lineOrder !== 'frequency' || !this.freq.lineFreq) return null;
    const line = this.s.currentLine;
    const f = line ? this.freq.freqOf(line) : -1;
    return f >= 0 ? f : null;
  }

  formatFrequency(f: number): string { return formatPercent(f); }

  /** Effektive Trainingsfarbe einer Linie (aus ihrem Kapitel). */
  private colorOf(line: ParsedGame): TrainColor {
    return this.chapterColors.get((line.headers['Black'] || '').trim()) ?? 'w';
  }

  setMode(m: TrainerMode): void {
    if (m === this.mode) return;
    this.s.clearTimers();
    this.s.mode = m;
    this.singleLineKey = null;   // Moduswechsel hebt die Einzellinien-Beschränkung auf
    this.practiceAll = false;    // … und die ausdrückliche Wiederholung gegen den gespeicherten Gegner
    // Repertoire, Reihung des Gegners oder Häufigkeiten laden noch: nur merken — aufgebaut wird EINMAL, wenn sie da sind.
    if (this.s.phase === 'LOADING') {
      // Nur auf Häufigkeiten gewartet, die das Lernen nicht braucht: sofort anfangen.
      if (this.freqRunning && !this.orderApplies) { this.freq.cancel(); this.buildQueue(); }
      this.cdr.markForCheck();
      return;
    }
    if (this.wantsFrequencies) this.loadFrequencies();
    else this.buildQueue();
  }

  /** Stabiler Linien-Schlüssel (identisch zur Linienliste) aus der SAN-Zugfolge. */
  lineKeyOf(line: ParsedGame): string { return lineKeyOf(line); }

  /** Die aktuelle Linie wurde noch nie trainiert — weder in RookHub (kein Durchlauf) noch auf Chessable (kein Stand im
   *  Kopf `[ChessableLastTrained]`/`[ChessableLevel]`, keine Chessable-Fehler zu ihrer oid). Anzeige „(neu)“ hinter dem
   *  Zähler (Wunsch 2026-11-07). Auf Chessable Trainiertes kommt über die Erweiterung auch als RookHub-Stand an. */
  get currentLineNew(): boolean {
    const line = this.s.currentLine;
    if (!line) return false;
    const st = this.sr.stateOf(lineKeyOf(line));
    if (st && (st.reps > 0 || st.level > 0 || !!st.lastReviewedAt)) return false;
    const h = line.headers;
    if ((h['ChessableLastTrained'] ?? '').trim() || (h['ChessableLevel'] ?? '').trim()) return false;
    const oid = chessableOid(line);
    if (oid && (this.chessableMisses?.[oid]?.length ?? 0) > 0) return false;
    return true;
  }

  /** Fällig = im Pool, nicht pausiert und DueAt ≤ jetzt. Noch nicht gelernte Linien (kein Zustand)
   * sind NICHT im Pool und werden nicht abgefragt. */
  private isDue(line: ParsedGame, now: number): boolean {
    return isStateDue(this.sr.stateOf(this.lineKeyOf(line)), now);
  }

  private isPausedKey(lineKey: string): boolean { return !!this.sr.stateOf(lineKey)?.paused; }

  /** Learn-Kandidat = noch NICHT im Pool und nicht pausiert. */
  private isLearnable(line: ParsedGame): boolean {
    return isStateLearnable(this.sr.stateOf(this.lineKeyOf(line)));
  }

  /** Baut die Session-Warteschlange: quiz = fällige Pool-Linien, learn = ungelernte Linien — beide in der gewählten
   * Reihenfolge ({@link ordered}; Vorgabe „Wenig trainierte zuerst", Gleichstand: Abfragen zufällig, Lernen wie im
   * Repertoire). Jeder Neuaufbau (Moduswechsel, „Erneut", „Alle fällig machen", Zurücksetzen) geht hier durch.
   * Chapter-/Einzellinien-Filter greifen in beiden Modi.
   *
   * <p>Gegen einen Gegner: mit `?opponent=` in der Adresse ALLE Linien in seiner Reihenfolge (unabhängig von Fälligkeit
   * und Modus); gegen den GESPEICHERTEN Gegner eines „Prep: …"-Repertoires (0.999.3) beim Abfragen nur fällige und noch
   * nie trainierte, beim Lernen alle — in der gewählten Reihenfolge ({@link storedOpponentQueue}).</p> */
  private buildQueue(): void {
    this.s.clearTimers();
    this.news.reset();
    this.branches.reset();
    this.chaptersOf = null;
    this.decidedScope = undefined;
    this.forksOf = null;
    this.notesOf = this.homeOf = null;
    this.peek.reset();
    this.reading.reset();
    const decided = this.decided;
    this.sr.setLines(this.allLines, l => this.colorOf(l), l => decided?.startOf(l) ?? 0);
    this.askScope = readAskScope();
    const now = Date.now();
    // Dieselbe Linie in zwei Kapiteln (Kurzfassung und ausführlich) hat EINEN Lernstand und kommt je Sitzung einmal.
    const unique = (lines: ParsedGame[]) => uniqueLines(lines, l => this.colorOf(l));
    const usable = unique(playableLines({ ...this.lineSet, lines: this.learnScope }, this.singleLineKey));
    const againstOpponent = !!this.opponent && !this.offlineSession;
    const stored = this.storedOpponentSession;
    // Eine ausdrücklich gewählte (`?line=`) PAUSIERTE Linie wird trotzdem gezeigt — mit Hinweis „pausiert" (0.889.0).
    // Ebenso beim Abfragen eine gelernte, die noch nicht fällig ist („Üben“ in der Linienliste): richtig ändert dann nichts am Plan.
    const only = usable.length === 1 ? this.singleLineKey : null;
    const explicit = !!only && (this.isPausedKey(only) || (this.mode === 'quiz' && !!this.sr.stateOf(only)?.inPool));
    const queue = explicit ? usable
      : this.positionFilter ? this.positionFilter.queue(this.lineSet, {
        isPaused: k => this.isPausedKey(k), isDue: l => this.isDue(l, now), order: ls => this.ordered(unique(ls)) })
      : stored ? this.storedOpponentQueue(now)
      : againstOpponent
      ? this.opponentLines()                                       // der Reihe nach, unabhängig von Fälligkeit und Modus
      : this.mode === 'learn'
        ? this.ordered(usable.filter(l => this.isLearnable(l)))
        : this.ordered(usable.filter(l => this.isDue(l, now)));
    this.opponentTotal = againstOpponent ? queue.length : 0;
    const dueOnly = this.mode === 'quiz' && this.sr.byPosition && (this.positionFilter ? this.positionFilter.dueOnly : stored ? !this.practiceAll : !againstOpponent);
    this.dueAtStart = new Set(dueOnly ? queue.filter(l => this.isDue(l, now)) : []);
    this.practiceAllCount = 0;
    if (queue.length === 0) {
      if (stored) {
        // Nichts fällig und nichts neu: die nächste Fälligkeit DIESER Sitzung (nur seine Farbe) — und ob „Alle Linien
        // üben" etwas zu tun hätte.
        const all = this.storedOpponentQueue(now, true);
        if (this.mode === 'quiz' && !this.practiceAll) this.practiceAllCount = all.length;
        this.nextDueAt = this.mode === 'quiz' ? this.computeNextDue(all) : null;
      } else {
        this.nextDueAt = this.mode === 'quiz' ? this.computeNextDue(usable) : null;
      }
    }
    this.s.start(queue);   // leer → EMPTY
  }

  /** Früheste künftige Fälligkeit einer Pool-Linie (für die EMPTY-Ansicht); null = nichts im Pool. */
  private computeNextDue(lines: ParsedGame[]): string | null {
    return earliestDueIso(lines.map(l => this.sr.stateOf(this.lineKeyOf(l))));
  }

  /** „Erneut trainieren" / „Von vorn" / „Alle Linien üben". Gegen den gespeicherten Gegner ist das eine AUSDRÜCKLICHE
   *  Wiederholung: diese Sitzung bringt einmal alle Linien, ohne Fälligkeit (sonst stünde nach dem Durchspielen der
   *  fälligen Linien nur der Leerzustand da). An den Fälligkeiten am Server ändert der Knopf nichts. */
  restart(): void {
    this.opponentStart = null;
    if (this.storedOpponentSession) this.practiceAll = true;
    this.buildQueue();
  }

  /** Stellungsfilter: „nur fällige", ✕ (derselbe Trainer ohne ihn) und „Weiter mit …". */
  toggleDueOnly(): void { this.positionFilter!.dueOnly = !this.positionFilter!.dueOnly; this.buildQueue(); }
  clearPosition(): void { void reopenTrainer(this.router!, this.repertoireId, { chapter: this.chapterFilter, mode: this.mode === 'learn' ? 'learn' : null }); }
  openNext(): void { this.positionFilter!.openNext(this.router!); }

  /** Zurück zur Spielerkarte, von der die Gegner-Sitzung kam (Spielervorbereitung oder LeagueHub). */
  backToCard(): void {
    history.back();
  }

  /** Alle (Chapter-gefilterten) übbaren Linien mit ≥1 eigenen Zug — deren stabile Schlüssel. */
  /** Gibt es überhaupt Linien, die sich aufnehmen ließen? */
  get hasPlayableLines(): boolean { return playableLines(this.lineSet).length > 0; }

  private usableLineKeys(): string[] {
    return playableLines(this.lineSet).map(l => this.lineKeyOf(l));
  }

  private reloadStatesAndRebuild(): void {
    forkJoin({ states: this.training.getLineStates(this.repertoireId), positions: this.loadPositions() }).subscribe({
      next: ({ states, positions }) => {
        this.sr.setStates(states);
        this.sr.setPositions(positions);
        this.poolBusy = false;
        this.buildQueue();
      },
      // Der Pool wurde serverseitig schon geändert — nur die Anzeige ist veraltet: das sagen.
      error: () => { this.poolBusy = false; this.cdr.markForCheck(); this.warn('repertoireTrainer.reloadFailed'); },
    });
  }

  /** Nutzer-Aktion gescheitert → Snackbar statt Schweigen (src/frontend/CLAUDE.md „Fehlerbehandlung"). */
  private warn(key: string): void {
    this.snackbar.warn(this.translate.instant(key));
  }

  /** „Alle in den Pool aufnehmen" (Kurs bzw. gefiltertes Kapitel) → sofort fällig. */
  promoteAllToPool(): void {
    const keys = this.usableLineKeys();
    if (keys.length === 0) return;
    this.poolBusy = true; this.cdr.markForCheck();
    this.training.promote(this.repertoireId, keys).subscribe({
      next: () => this.reloadStatesAndRebuild(),
      error: () => { this.poolBusy = false; this.cdr.markForCheck(); this.warn('repertoireTrainer.poolFailed'); },
    });
  }

  /** „Alle jetzt fällig machen" (nur Pool-Linien; Kurs bzw. gefiltertes Kapitel). */
  makeAllDue(): void {
    const keys = this.chapterFilter ? this.usableLineKeys() : [];   // leer = ganzer Kurs
    this.poolBusy = true; this.cdr.markForCheck();
    this.training.makeDue(this.repertoireId, keys).subscribe({
      next: () => this.reloadStatesAndRebuild(),
      error: () => { this.poolBusy = false; this.cdr.markForCheck(); this.warn('repertoireTrainer.poolFailed'); },
    });
  }

  /** „Lernen einstellen": Portionen und Wiederholungen; gilt für alle Repertoires. */
  openLearnSettings(): void {
    this.dialog.open<LearnSettingsDialogComponent, void, LearnSettings>(LearnSettingsDialogComponent,
      { width: '420px', maxWidth: '94vw', autoFocus: 'dialog' }).afterClosed().subscribe(s => {
      if (!s || this.destroyed) return;
      if (changesLearning(this.s.learnSettings, s)) {
        if (this.peek.isOpen) this.endPeek();   // dieselbe Linie beginnt neu: der Blick bliebe sonst offen
        this.reading.close();
        this.s.useLearnSettings(s);
      }
      else this.s.learnSettings = s;
      this.cdr.markForCheck();
    });
  }

  /** Intervall-Zyklen bearbeiten (global + pro-Repertoire-Override). */
  openConfig(): void {
    // Gespeicherte Intervalle gelten ab dem nächsten Aufbau der Warteschlange (Reihenfolge nach Wiederkehr) und fürs
    // lokale Fälligkeits-Rechnen; die laufende Sitzung bleibt, wie sie ist.
    this.dialog.open(SrConfigDialogComponent, { data: { repertoireId: this.repertoireId }, width: '420px' })
      .afterClosed().subscribe(saved => {
        if (!saved || this.destroyed) return;
        this.loadConfig().subscribe(config => {
          if (config && !this.destroyed) updateRepertoireOfflineSettings(this.repertoireId, this.useLevels(config));
        });
      });
  }

  /** Alle SM-2-Zustände dieses Repertoires löschen (Bestätigungs-Dialog vorher). */
  resetProgress(): void {
    this.confirm.ask('repertoireTrainer.resetConfirm', undefined, { confirm: this.translate.instant('common.reset') }).subscribe(ok => {
      if (!ok) return;
      this.resetting = true;
      this.cdr.markForCheck();   // OnPush: die Antwort des Dialogs markiert diese Ansicht nicht
      this.training.reset(this.repertoireId).subscribe({
        next: () => {
          this.sr.clear();
          this.resetting = false;
          this.buildQueue();
        },
        // OnPush: ohne markForCheck bliebe der Knopf grau stehen — und ohne Meldung hielte man den
        // Reset für erfolgt.
        error: () => { this.resetting = false; this.cdr.markForCheck(); this.warn('repertoireTrainer.resetFailed'); },
      });
    });
  }

  // ===== Bedienung (an die Session) =====
  onMove(ev: BoardMove): void {
    if (!this.tryOnBoard) { this.s.onMove(ev); return; }
    const fen = this.boardFen, san = sanAt(fen, ev);
    if (san) this.playVariation({ san, fen });
  }
  continueLine(): void { this.s.continueLine(); }
  continueFromComment(): void { this.s.continueFromComment(); }
  showSolution(): void { this.s.showSolution(); }
  mouseslip(): void { this.s.mouseslip(); }
  continueAfterWrong(): void { this.s.continueAfterWrong(); }
  retryWrong(): void { this.s.retryWrong(); }
  /** 💡 Tipp (Taste „h"): Figur → Pfeil → Zug ausspielen. */
  hint(): void { this.s.hint(); }
  /** Linie überspringen (Taste „s"): ohne SR-Bewertung zur nächsten (ein schon gemachter Fehler zählt). */
  skipLine(): void { this.s.skipLine(); }
  /** Anzeige zur Stellung aus Sicht seiner Partien (Gegner-Modus, 0.892.0); `null` = nichts zu sagen. */
  get opponentNote(): OpponentNoteView | null {
    const line = this.s.currentLine;
    if (!line || !this.opponentPositions) return null;
    const ply = this.s.phase === 'LINE_DONE' ? this.s.reviewPly : this.s.currentPly;
    return opponentNoteView(line.fens, line.moves.map(m => m.san), ply, this.opponentPositions, {
      who: this.opponentName, band: this.opponentBand, lang: cardLang(this.translate),
      t: (k, p) => this.translate.instant(k, p),
    });
  }

  /** Die laufende Linie ist pausiert (nur bei ausdrücklicher Wahl über `?line=` bzw. als Gegner-Einstieg) → Hinweis. */
  get currentLinePaused(): boolean {
    const line = this.s.currentLine;
    return !!line && this.isPausedKey(this.lineKeyOf(line));
  }

  /** „Linie pausieren" geht, wo „Überspringen" geht — außer die Linie ist schon pausiert. */
  get canPause(): boolean { return this.s.canSkip && !this.currentLinePaused; }

  /**
   * Linie pausieren (Taste „p", 0.889.0): am Server pausieren (offline über die Offline-Queue, wie die Bewertungen), aus der
   * Warteschlange nehmen und zur nächsten — keine SR-Bewertung, ein schon gemachter Fehler zählt. Fortsetzen in der Linienliste;
   * die Snackbar bietet „Rückgängig".
   */
  pauseLine(): void {
    if (!this.canPause) return;
    this.leaveViews();
    const line = this.s.pauseLine();
    if (!line) return;
    const key = this.lineKeyOf(line);
    this.sr.setPaused(key, true);
    if (this.opponentTotal > 0) this.opponentTotal--;
    this.snackbar.show(this.translate.instant('repertoireTrainer.linePaused'), { action: 'common.undo', duration: 6000 })
      .onAction().subscribe(() => this.undoPause(line));
  }

  /** „Rückgängig": Pause sofort aufheben und die Linie an der aktuellen Stelle wieder einreihen. */
  private undoPause(line: ParsedGame): void {
    if (this.destroyed) return;
    this.sr.setPaused(this.lineKeyOf(line), false);
    if (this.opponent && !this.offlineSession) this.opponentTotal++;
    this.leaveViews();
    this.s.reinsertLine(line);
  }

  /** Blick und Leseansicht hängen an der Linie: kommt sie wieder, stünden sie sonst noch offen. */
  private leaveViews(): void {
    this.peek.reset();
    this.reading.reset();
  }

  /** Klick/Tippen aufs Brett = „Weiter" (Linie fertig, Kommentar, Vorzeigen mit Kommentar, Feedback überspringen). */
  onPlayClick(): void {
    if (this.tryOnBoard) return;
    if (this.peek.isOpen) { this.endPeek(); return; }
    // Linie fertig: Klick ins Brett geht nur dann zur nächsten Linie, wenn nicht analysiert wird (Wunsch 2026-11-07) —
    // also weder die Engine zugeschaltet noch in der Zugliste von der Schlussstellung weggeblättert. Sonst bleibt der
    // Klick beim Brett; weiter geht es mit dem Knopf, Leertaste oder Enter.
    if (this.s.phase === 'LINE_DONE' && this.analysingLineEnd) return;
    this.s.tap();
  }

  /** Am Linienende wird analysiert: Engine an (und verfügbar) oder von der Schlussstellung weggeblättert. */
  get analysingLineEnd(): boolean {
    return this.s.reviewing || (this.reviewEngineOn && this.reviewEngineAvailable);
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent): void { handleTrainerKey(e, this.s, this); }
  shortcuts() { return trainerShortcuts(this.s, this); }
}
