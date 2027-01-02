import { Chess } from 'chess.js';
import { Key } from 'chessground/types';
import { applyUci, tryFreeMove, tryLoadFen } from '../../shared/chess/puzzle-move.util';
import { ExpectedMove, judgeMove, resolveExpectedUci } from '../../shared/chess/line-solver';
import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { normFen } from './repertoire-tree.util';
import { ownPlies } from './repertoire-learned-moves';
import { destsAt } from './repertoire-trainer.util';
import { lineKeyOf } from './repertoire-trainer-queue.util';
import {
  ADVANCE_MS, BoardMove, HINT_PLAYED_MS, LEAD_IN_MS, LEARN_GAP_MS, OPP_MOVE_DELAY_MS,
} from './repertoire-trainer-state';
import type { MoveAnswer } from './repertoire-position-book';
import { TrainerLearnMode } from './repertoire-trainer-learn';

// Typen, Zeiten und Uhr stehen seit W7a in repertoire-trainer-state.ts — hier weiter erreichbar wie bisher.
export {
  ADVANCE_MS, HINT_PLAYED_MS, LEARN_GAP_MS, LEARN_REWIND_MS, LEARN_SHOW_MS, OPP_MOVE_DELAY_MS, TOLERATED_HOLD_MS, browserClock,
} from './repertoire-trainer-state';
export type {
  BoardMove, PlayedComment, TrainerClock, TrainerMode, TrainerOutcome, TrainerPhase, TrainerSessionHooks,
} from './repertoire-trainer-state';

/**
 * Die Zustandsmaschine des Repertoire-Trainers (Zerlegung Z21, Muster `LineSolver`): eine Warteschlange von Linien wird
 * Linie für Linie durchgespielt — Gegnerzüge automatisch, an jedem eigenen Zug wird der Nutzerzug gegen die Linie
 * geurteilt (erwarteter Zug + [%alt]-geduldete Alternativen über `shared/chess/line-solver`). Phasen:
 * `PLAYING` (am Zug bzw. Gegnerzug-Fenster `oppMoving`) → `FEEDBACK` (richtig/geduldet/falsch) → … → `LINE_DONE` →
 * nächste Linie bzw. `DONE`; im Lern-Modus zusätzlich `LEARN_SHOW` (Zug wird vorgezeigt) und `COMMENT` (Kommentar
 * eines Gegnerzugs hält an). `LOADING`/`EMPTY` setzt der Aufrufer. Ohne Angular; Timer laufen über die {@link TrainerClock}.
 *
 * <p>Das Brett (`chess`) führt die Sitzung selbst und WEIST es neu zu (jede Linie, „Lösung zeigen"); verglichen werden
 * FELDER statt Zug-TEXT. Bei der ANZEIGE (`expectedDisplay`, `movesInLine`, `currentMovePrettyLabel`) und beim
 * Eval-Vergleich bleibt es bei der SAN — dort ist sie Text für Menschen, kein Urteil.</p>
 *
 * <p>Zustand, Anzeige-Werte und Timer erbt sie von {@link TrainerSessionState}, den Lern-Modus von
 * {@link TrainerLearnMode}.</p>
 */
export class TrainerSession extends TrainerLearnMode {
  // ===== Warteschlange =====

  /** Neue Warteschlange von vorn (Zähler zurück). Leer → `EMPTY`. */
  start(queue: ParsedGame[]): void {
    this.queue = queue;
    this.qIndex = 0;
    this.learnPass = 0;
    this.correct = 0;
    this.wrong = 0;
    this.hints = 0;
    this.currentStreak = 0;
    this.bestStreak = 0;
    this.countMoves(queue);
    if (queue.length === 0) {
      this.phase = 'EMPTY';
      this.hooks.changed();
      return;
    }
    this.startCurrentLine();
  }

  /** Warteschlange ersetzen, ohne die laufende Linie anzufassen (Gegner-Reihung kam nach). */
  extend(queue: ParsedGame[]): void {
    this.queue = queue;
    this.countMoves(queue);
    this.hooks.changed();
  }

  /** Eigene Züge je Linie der Warteschlange, für den Fortschritt. */
  private moveCounts = new Map<ParsedGame, number>();

  private countMoves(queue: ParsedGame[]): void {
    this.moveCounts = new Map(queue.map(l => [l, this.askedMoves(l)]));
    this.sessionUserMoves = queue.reduce((sum, l) => sum + this.moveCounts.get(l)!, 0);
  }

  private askedMoves(line: ParsedGame): number {
    const start = this.hooks.enterAt?.(line) ?? 0, only = this.mode === 'quiz' ? this.hooks.askOnly?.(line) : null;
    return ownPlies(line, this.hooks.colorOf(line)).filter(ply => ply >= start && (!only || only.has(ply))).length;
  }

  private recount(line: ParsedGame, moves: number): void {
    this.sessionUserMoves += moves - (this.moveCounts.get(line) ?? moves);
    this.moveCounts.set(line, moves);
  }

  /** @param chosen Die Linie ist ausdrücklich gewählt und kommt, auch wenn an ihr nichts mehr zu tun ist. */
  override startCurrentLine(chosen = false): void {
    while (!chosen && this.mode === 'quiz' && this.queue[this.qIndex] && this.hooks.settled?.(this.queue[this.qIndex])) {
      this.recount(this.queue[this.qIndex], 0);
      this.queue = this.queue.filter((_, i) => i !== this.qIndex);
    }
    const line = this.queue[this.qIndex];
    if (!line) { this.phase = 'DONE'; this.hooks.changed(); return; }
    // Timer der VORHERIGEN Linie unbedingt wegräumen — sonst kann ein spät feuernder
    // advance/opp/learn-Timer die neue Linie desynchronisieren (currentPly-Overshoot).
    this.clearTimers();
    // Brett-Orientierung / „am Zug"-Text / Eval-Vorzeichen richten sich nach der Farbe DIESER Linie.
    this.color = this.hooks.colorOf(line);
    this.learnStart = Math.max(this.hooks.enterAt?.(line) ?? 0, this.mode === 'learn' && this.learnSettings.onlyNew ? this.hooks.learnFrom?.(line) ?? 0 : 0);
    this.chess = new Chess(line.fens[this.learnStart]);
    this.currentPly = this.learnStart;
    this.lineHadWrong = false;
    this.lineHadHint = false;
    this.answers = new Map();
    this.elsewhere = null;
    this.askOnly = this.mode === 'quiz' ? this.hooks.askOnly?.(line) ?? null : null;
    if (this.askOnly) this.recount(line, this.askedMoves(line));
    this.pendingWrong = false;
    this.wrongShown = false;
    this.hintLevel = 0;
    this.hintUci = null;
    this.oppMoving = false;
    this.nextRepeatAt = null;
    this.holdComment = '';
    this.learnHold = false;
    this.reviewPly = 0;
    this.fen = this.chess.fen();
    const before = this.learnStart ? line.moves[this.learnStart - 1] : undefined;
    this.lastMove = before ? [before.from as Key, before.to as Key] : undefined;
    this.planPortions();
    this.advanceToUserMove();
  }

  /** Spielt Gegnerzüge nacheinander, bis der User dran ist — oder die Linie zu Ende ist. */
  protected override advanceToUserMove(): void {
    const line = this.queue[this.qIndex];
    if (!line) { this.phase = 'DONE'; this.hooks.changed(); return; }
    if (this.portionStep()) return;
    if (this.readsPortion) { this.enterRead(); return; }
    if (this.currentPly >= line.moves.length || this.askOnly && ![...this.askOnly].some(ply => ply >= this.currentPly)) { this.finishLine(); return; }

    if (this.chess.turn() === this.color && (!this.askOnly || this.askOnly.has(this.currentPly))) {
      // User ist am Zug.
      this.oppMoving = false;
      this.startFen = this.fen;
      this.hintLevel = 0;
      this.hintUci = null;
      if (this.mode === 'learn') {
        // Nur der ERSTE Durchlauf (bzw. das Ansehen einer Portion) zeigt den erwarteten Zug vor;
        // danach wird er aus dem Gedächtnis verlangt.
        if (!this.fromMemory) { this.enterLearnShow(); }
        else { this.enterLearnPlay(); }
        return;
      }
      this.dests = destsAt(this.fen);
      this.phase = 'PLAYING';
      this.hooks.changed();
      return;
    }

    // Gegnerzug (und beim Vorspielen bis zur gefragten Stellung auch den eigenen) automatisch spielen (mit kleiner Verzögerung, damit man ihn wahrnimmt).
    // oppMoving=true erlaubt dem User in diesem Fenster einen Premove.
    this.oppMoving = true;
    this.phase = 'PLAYING';   // Zwischenzustand: view-only, kein Feedback-Kasten
    this.dests = new Map();
    this.hooks.changed();
    this.oppTimer = this.clock.setTimeout(() => {
      this.oppTimer = null;
      const m = line.moves[this.currentPly];
      try {
        const mv = this.chess.move(m.san);
        if (!mv) { this.finishLine(); return; }
        this.fen = this.chess.fen();
        this.lastMove = [mv.from as Key, mv.to as Key];
      } catch { this.finishLine(); return; }
      this.currentPly++;
      this.hooks.changed();
      // Learn: hat der gerade gespielte Gegnerzug einen Kommentar, halten wir an und zeigen ihn
      // dauerhaft (bis der User „Weiter" bestätigt) — sonst nur die kurze Pause bis zum nächsten Zug.
      if (this.mode === 'learn') {
        const comment = this.holdCommentAt(this.currentPly);
        if (comment) { this.enterCommentHold(comment); return; }
        this.oppTimer = this.clock.setTimeout(() => { this.oppTimer = null; this.advanceToUserMove(); }, LEARN_GAP_MS);
      } else {
        this.advanceToUserMove();
      }
    }, this.askOnly && !this.askOnly.has(this.currentPly + 1) ? LEAD_IN_MS : OPP_MOVE_DELAY_MS);
  }

  protected override finishLine(): void {
    const line = this.queue[this.qIndex];
    this.oppMoving = false;
    this.nextRepeatAt = null;
    this.reviewPly = this.currentPly;   // Nachbetrachtung beginnt in der Schlussstellung

    // Learn-Modus: eine Linie muss so oft wie eingestellt durchgespielt werden, bevor sie in den Pool wandert
    // (Portionen haben ihre Durchgänge schon hinter sich).
    if (this.mode === 'learn' && line) {
      this.learnPass++;
      if (!this.portionEnds.length && this.learnPass < this.learnSettings.passes) {
        // Noch nicht oft genug → beim „Weiter" dieselbe Linie erneut (noch nicht in den Pool).
        this.pendingRepeat = true;
        this.phase = 'LINE_DONE';
        this.hooks.changed();
        return;
      }
      this.hooks.lineLearned(lineKeyOf(line));
    } else if (line) {
      // Quiz: SR-Bewertung PRO LINIE. Erst in den „Linie fertig"-Zustand wechseln, DANN bewerten — eine
      // synchron eintreffende (oder lokal gerechnete) Fälligkeit darf sofort in den offenen Kasten.
      this.pendingRepeat = false;
      this.phase = 'LINE_DONE';
      const label = (line.headers['White'] || '').trim().slice(0, 120);
      // Mit Tipp, aber ohne Fehler: die Karte rückt nicht vor (`hinted`), zählt aber nicht als Fehler.
      this.hooks.lineReviewed({ lineKey: lineKeyOf(line), label, correct: !this.lineHadWrong,
        ...(this.lineHadHint && !this.lineHadWrong ? { hinted: true } : {}) }, line, this.answers);
    }
    // Nicht mehr automatisch weiter — der User rückt per „Weiter" vor. Timer werden BEWUSST hier NICHT
    // geräumt: `startCurrentLine` räumt sie beim Übergang zur nächsten Linie.
    this.pendingRepeat = false;
    this.phase = 'LINE_DONE';
    this.hooks.changed();
  }

  /** Fälligkeit der eben beendeten Linie anzeigen — nur solange ihr „Linie fertig"-Kasten offen ist. */
  showNextRepeat(dueAt: string): void {
    if (this.phase === 'LINE_DONE') { this.nextRepeatAt = dueAt; this.hooks.changed(); }
  }

  /** „Weiter" nach einer fertig gespielten Linie: dieselbe Linie erneut (Learn-Wiederholung) oder die nächste. */
  continueLine(): void {
    if (this.phase !== 'LINE_DONE') return;
    this.clearOppTimer();
    if (this.pendingRepeat) {
      this.pendingRepeat = false;
      this.startCurrentLine();          // dieselbe Linie (qIndex unverändert), learnPass bleibt
    } else {
      this.qIndex++;
      this.learnPass = 0;
      this.startCurrentLine();
    }
  }

  /** Tippen/Klick/Leertaste = „Weiter": true, wenn es in dieser Phase etwas bewirkt hat. */
  tap(): boolean {
    if (this.phase === 'LINE_DONE') this.continueLine();
    else if (this.phase === 'COMMENT') this.continueFromComment();
    else if (this.phase === 'READ') this.playPortion();
    else if (this.learnWaits) this.learnRetract();
    else if (this.phase === 'FEEDBACK' && this.outcome !== 'wrong' && this.advanceTimer !== null) this.runAdvance();
    else if (this.phase === 'FEEDBACK' && this.outcome === 'wrong' && this.wrongShown) this.retryWrong();
    else return false;
    return true;
  }

  // ===== Abfragen =====

  private bumpStreak(): void {
    this.currentStreak++;
    if (this.currentStreak > this.bestStreak) this.bestStreak = this.currentStreak;
  }

  /** Steht der Zug an dieser Stellung in irgendeiner Linie? (Der Graph kennt nur Stellungen mit geduldeten Zügen.) */
  private inRepertoire(cardKey: string, san: string | undefined): boolean {
    const bare = (s: string) => s.replace(/[+#]+$/, '');
    return !!san && this.lines.some(l => l.moves.some((m, i) => bare(m.san) === bare(san) && normFen(l.fens[i]) === cardKey));
  }

  /** Die geduldeten Alternativen ([%alt]) DIESER Stellung in der Form des gemeinsamen Kerns. Der Hauptzug wird
   *  bewusst NICHT ausgesiebt: {@link judgeMove} prüft den ERWARTETEN Zug zuerst und antwortet dann `correct`. */
  altsAt(cardKey: string): ExpectedMove[] {
    const list = this.graph?.moves.get(cardKey);
    if (!list) return [];
    const out: ExpectedMove[] = [];
    const seen = new Set<string>();
    for (const m of list) {
      for (const a of m.alts) {
        if (seen.has(a)) continue;
        seen.add(a);
        out.push({ san: a });
      }
    }
    return out;
  }

  onMove(ev: BoardMove): void {
    const line = this.queue[this.qIndex];
    if (!line || this.currentPly >= line.moves.length) return;
    this.otherLine = false;
    if (this.mode === 'learn') { this.onLearnMove(ev); return; }
    const wrongRetry = this.phase === 'FEEDBACK' && this.outcome === 'wrong' && !this.wrongRevealed && !this.wrongShown;
    if (this.phase !== 'PLAYING' && !wrongRetry) return;
    if (wrongRetry) this.hooks.retryAfterWrong();

    // Geurteilt wird gegen GENAU diese Stellung — `this.fen`, nicht `this.chess`: im Wiederhol-Fall
    // nach einem Fehlzug ist `this.fen` bereits auf die Ausgangsstellung des Halbzugs zurückgesetzt.
    this.startFen = this.fen;
    const board = tryLoadFen(this.fen);
    if (!board) return;

    const expectedMove = line.moves[this.currentPly];
    const expected: ExpectedMove = { san: expectedMove.san };
    // EIN Urteil aus dem gemeinsamen Kern: erwarteter Zug UND geduldete Alternativen; `illegal`/`not-your-turn`:
    // kein Feedback, nichts passiert (über das Brett kommen ohnehin nur legale Züge herein).
    const verdict = judgeMove(board, expected, this.altsAt(normFen(this.fen)), ev.orig, ev.dest, ev.promotion);
    if (verdict === 'illegal' || verdict === 'not-your-turn') return;
    const expectedUci = resolveExpectedUci(board, expected);

    // Den Nutzerzug auf der KOPIE anwenden: seine Folgestellung braucht der Eval-Vergleich.
    if (!tryFreeMove(board, ev.orig, ev.dest, ev.promotion)) return;
    const fenAfterPlayer = board.fen();
    this.lastMove = [ev.orig, ev.dest];
    this.elsewhere = null;

    // SR wird PRO LINIE bewertet (finishLine); hier nur Feedback + ob die Linie schon einen Fehler hatte.
    if (verdict === 'correct') {
      this.outcome = 'correct'; this.correct++;
      this.countPendingWrong();
      this.answer('correct');
      this.bumpStreak();
      // Nachgeführt wird der ERWARTETE Zug, nicht der rohe Nutzerzug (Umwandlungsfigur der LINIE).
      if (expectedUci) { try { applyUci(this.chess, expectedUci); } catch { /* Brett steht woanders */ } }
      this.fen = this.chess.fen();
    } else if (verdict === 'alternative') {
      this.outcome = 'tolerated';
      this.countPendingWrong();
      this.bumpStreak();
      this.fen = fenAfterPlayer;
    } else {
      // Falscher Zug: NOCH nicht als Fehler zählen — der User kann „Mausrutscher" sagen. Der Zug BLEIBT stehen (0.886.0,
      // Wunsch: „lass die stellung stehen"), Brett gesperrt; zurück erst mit „Nochmal"/Tippen/Leertaste/Enter.
      this.outcome = 'wrong'; this.pendingWrong = true;
      this.otherLine = this.inRepertoire(normFen(this.startFen), board.history().at(-1));
      this.fen = fenAfterPlayer;
      this.wrongShown = true;
      this.lastMove = [ev.orig, ev.dest];
    }

    this.expectedDisplay = expectedMove.san;
    this.wrongRevealed = false;
    this.phase = 'FEEDBACK';

    if (this.outcome === 'wrong') {
      this.hooks.wrongMove(this.startFen, fenAfterPlayer, expectedMove.san, this.color);
      this.dests = new Map();
    } else {
      this.scheduleAdvance(ADVANCE_MS[this.outcome]);
    }
    this.hooks.changed();
  }

  /** Ein an dieser Stellung offener Fehler, den der User NICHT als Mausrutscher deklariert hat, zählt jetzt;
   *  die Serie bricht — der laufende Zug startet eine neue. */
  private countPendingWrong(): void {
    if (!this.pendingWrong) return;
    this.answers.set(this.currentPly, 'wrong');
    this.lineHadWrong = true; this.wrong++; this.pendingWrong = false;
    this.currentStreak = 0;
  }

  /** Das erste Urteil über einen Zug zählt; nur ein Fehler ersetzt es. */
  private answer(result: MoveAnswer): void { if (!this.answers.has(this.currentPly)) this.answers.set(this.currentPly, result); }

  /** Der Fehlzug aus dieser Stellung steht im Repertoire `name`: er zählt nicht, gefragt wird weiter nach dem Zug dieses Repertoires. */
  excuse(startFen: string, name: string): void {
    if (!this.pendingWrong || this.startFen !== startFen || this.phase !== 'FEEDBACK' || this.outcome !== 'wrong' || this.wrongRevealed) return;
    const shown = this.wrongShown;
    this.pendingWrong = false;
    this.wrongShown = false;
    this.outcome = 'tolerated';
    this.elsewhere = name;
    if (shown) { this.scheduleAdvance(ADVANCE_MS.tolerated); this.hooks.changed(); }
    else this.retryCurrentPly();   // schon zurückgenommen: gleich wieder spielbar
  }

  /** „Lösung zeigen": zählt als falsch, spielt den erwarteten Zug (über die Felder aufgelöst) aufs Brett. */
  showSolution(): void {
    if (this.wrongRevealed) return;
    this.wrongRevealed = true;
    this.wrongShown = false;
    this.wrong++;
    this.currentStreak = 0;   // „Lösung zeigen" bricht die Serie (Mausrutscher tut das NICHT).
    this.lineHadWrong = true;
    this.answers.set(this.currentPly, 'wrong');
    this.pendingWrong = false;
    const expected = this.queue[this.qIndex]?.moves[this.currentPly];
    const board = expected ? tryLoadFen(this.startFen) : null;
    // `null` = in dieser Stellung nicht auflösbar (mehrdeutige SAN, kaputte Linie) → nur Text-Reveal.
    const uci = board && expected ? resolveExpectedUci(board, { san: expected.san }) : null;
    // der stehende Fehlzug verschwindet in jedem Fall (0.886.0)
    this.fen = this.startFen;
    this.lastMove = undefined;
    this.dests = new Map();
    if (uci) {
      try {
        this.chess.load(this.startFen);
        const mv = applyUci(this.chess, uci);
        this.fen = this.chess.fen();
        this.lastMove = [mv.from as Key, mv.to as Key];
        this.dests = new Map();
      } catch { /* Stellung nicht ladbar → nur Text-Reveal */ }
    }
    this.hooks.changed();
  }

  /** „Mausrutscher": den offenen Fehler NICHT zählen und dieselbe Stellung wieder spielbar machen. */
  mouseslip(): void {
    if (this.phase !== 'FEEDBACK' || this.outcome !== 'wrong' || this.wrongRevealed) return;
    this.pendingWrong = false;
    this.outcome = 'correct';   // Feedback-Kasten schließen
    this.wrongRevealed = false;
    this.wrongShown = false;
    this.fen = this.startFen;
    this.lastMove = undefined;
    this.dests = destsAt(this.startFen);
    this.phase = 'PLAYING';
    this.hooks.changed();
  }

  /** „Nochmal" nach einem Fehlzug: den stehenden falschen Zug zurücknehmen, die Stellung wieder spielbar (der Fehler bleibt
   *  offen wie bisher — Mausrutscher oder Lösung zeigen gehen weiter). */
  retryWrong(): void {
    if (this.phase !== 'FEEDBACK' || this.outcome !== 'wrong' || !this.wrongShown || this.wrongRevealed) return;
    this.wrongShown = false;
    this.fen = this.startFen;
    this.lastMove = undefined;
    this.dests = destsAt(this.startFen);
    this.hooks.changed();
  }

  /**
   * Gestufter Tipp (0.886.0, Taste „h"): Stufe 1 markiert das Startfeld, Stufe 2 zeigt den Pfeil, Stufe 3 spielt den Zug aus und
   * rückt weiter. Ein Tipp ist KEIN Fehler (Zähler `hints`), aber die Linie rückt im SR nicht vor (`lineHadHint` → `hinted`).
   * Steht noch ein Fehlzug, wird er zuerst zurückgenommen; ein offener Fehler zählt beim Ausspielen weiter.
   */
  hint(): void {
    if (!this.canHint) return;
    if (this.wrongShown) this.retryWrong();
    const expected = this.queue[this.qIndex]?.moves[this.currentPly];
    const board = expected ? tryLoadFen(this.startFen || this.fen) : null;
    const uci = board && expected ? resolveExpectedUci(board, { san: expected.san }) : null;
    if (!uci || !expected) return;
    if (this.hintLevel === 0) { this.hints++; this.lineHadHint = true; this.answer('hinted'); }
    this.hintUci = uci;
    this.hintLevel++;
    if (this.hintLevel < 3) { this.hooks.changed(); return; }
    // Stufe 3: den Zug ausspielen (wie ein richtiger Zug, aber ohne „richtig"-Zähler und Serie)
    this.countPendingWrong();
    try {
      this.chess.load(this.startFen);
      const mv = applyUci(this.chess, uci);
      this.fen = this.chess.fen();
      this.lastMove = [mv.from as Key, mv.to as Key];
    } catch { return; }
    this.dests = new Map();
    this.expectedDisplay = expected.san;
    this.outcome = 'correct';
    this.wrongRevealed = false;
    this.phase = 'FEEDBACK';
    this.scheduleAdvance(HINT_PLAYED_MS);
    this.hooks.changed();
  }

  /**
   * „Linie überspringen" (0.886.0, Taste „s"): die laufende Linie abbrechen und zur nächsten der Warteschlange (im Gegner-Modus
   * die nächste in Gegner-Reihenfolge — die Warteschlange IST diese Reihenfolge). Keine SR-Bewertung — außer die Linie hatte
   * schon einen Fehler: der zählt weiter (Überspringen macht keinen Fehler ungeschehen). Im „Linie fertig"-Kasten = „Weiter".
   */
  skipLine(): void {
    if (!this.canSkip) return;
    if (this.phase === 'LINE_DONE') { this.continueLine(); return; }
    const line = this.queue[this.qIndex];
    this.clearTimers();
    this.countPendingWrong();
    if (this.mode === 'quiz' && this.lineHadWrong && line) {
      const label = (line.headers['White'] || '').trim().slice(0, 120);
      this.hooks.lineReviewed({ lineKey: lineKeyOf(line), label, correct: false }, line, this.answers);
    }
    this.qIndex++;
    this.learnPass = 0;
    this.pendingRepeat = false;
    this.startCurrentLine();
  }

  /**
   * „Linie pausieren" (0.889.0, Taste „p"): wie Überspringen (keine SR-Bewertung, ein schon gemachter Fehler zählt), aber die Linie
   * verlässt die Warteschlange dieser Sitzung; danach die nächste (im Gegner-Modus die nächste in Gegner-Reihenfolge). Das Pausieren am
   * Server macht der Aufrufer. Liefert die entfernte Linie (für „Rückgängig") oder `null`, wenn gerade keine Linie läuft.
   */
  pauseLine(): ParsedGame | null {
    if (!this.canSkip) return null;
    const line = this.queue[this.qIndex];
    if (!line) return null;
    this.clearTimers();
    if (this.phase !== 'LINE_DONE') {   // im „Linie fertig"-Kasten ist die Linie schon bewertet
      this.countPendingWrong();
      if (this.mode === 'quiz' && this.lineHadWrong) {
        const label = (line.headers['White'] || '').trim().slice(0, 120);
        this.hooks.lineReviewed({ lineKey: lineKeyOf(line), label, correct: false }, line, this.answers);
      }
    }
    this.queue = [...this.queue.slice(0, this.qIndex), ...this.queue.slice(this.qIndex + 1)];
    this.learnPass = 0;
    this.pendingRepeat = false;
    this.startCurrentLine();          // qIndex zeigt jetzt auf die nächste Linie (oder hinter das Ende → DONE)
    return line;
  }

  /** „Rückgängig" nach dem Pausieren: die Linie an der aktuellen Stelle wieder einreihen und sofort mit ihr weitermachen. */
  reinsertLine(line: ParsedGame): void {
    this.clearTimers();
    const at = Math.min(this.qIndex, this.queue.length);
    this.queue = [...this.queue.slice(0, at), line, ...this.queue.slice(at)];
    this.qIndex = at;
    this.learnPass = 0;
    this.pendingRepeat = false;
    this.startCurrentLine(true);
  }

  /** Jetzt diese Linie; die laufende kommt danach wieder dran, von vorn, außer sie ist fertig. */
  jumpTo(line: ParsedGame): void {
    const at = this.queue.indexOf(line);
    if (at === this.qIndex) return;
    if (this.phase === 'LINE_DONE' && !this.pendingRepeat) this.qIndex++;
    if (at >= 0) {
      this.queue = this.queue.filter(l => l !== line);
      if (at < this.qIndex) this.qIndex--;
    }
    this.reinsertLine(line);
  }

  /** Nach „Lösung zeigen": der erwartete Zug ist gespielt → mit der Linie fortfahren. */
  continueAfterWrong(): void {
    this.currentPly++;
    this.wrongRevealed = false;
    this.advanceToUserMove();
  }

  scheduleAdvance(ms: number): void {
    this.clearAdvance();
    this.advanceTimer = this.clock.setTimeout(() => { this.advanceTimer = null; this.runAdvance(); }, ms);
  }

  /** Nach richtigem/geduldetem Zug → im PGN weiterrücken und Gegnerzug spielen. Den Timer zuerst wegräumen, sonst
   *  rückt er nach einem manuellen „Weiter" ein zweites Mal vor (currentPly doppelt). */
  runAdvance(): void {
    this.clearAdvance();
    if (this.outcome === 'tolerated') {
      // Geduldeten Zug NICHT zu Ende spielen: zurücknehmen, der User zieht den Hauptzug SELBST.
      this.retryCurrentPly();
      return;
    }
    this.currentPly++;
    this.advanceToUserMove();
  }

  /** Geduldeten Zug zurücknehmen und die aktuelle Stellung erneut spielbar machen (`chess` steht noch auf startFen). */
  private retryCurrentPly(): void {
    this.fen = this.startFen;
    this.lastMove = undefined;
    this.dests = destsAt(this.startFen);
    this.phase = 'PLAYING';
    this.hooks.changed();
  }
}
