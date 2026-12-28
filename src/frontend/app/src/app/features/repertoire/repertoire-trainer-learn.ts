import { Chess } from 'chess.js';
import { Key } from 'chessground/types';
import { applyUci, tryLoadFen } from '../../shared/chess/puzzle-move.util';
import { ExpectedMove, judgeMove, resolveExpectedUci } from '../../shared/chess/line-solver';
import { whiteToMove } from '../../shared/chess/fen-side';
import { destsAt } from './repertoire-trainer.util';
import { BoardMove, LEARN_REWIND_MS, LEARN_SHOW_MS, TrainerSessionState } from './repertoire-trainer-state';
import { LearnSettings, learnPortions } from './repertoire-learn-settings';
import { ownPlies } from './repertoire-learned-moves';

/**
 * Lern-Modus der Trainer-Sitzung ({@link TrainerSession}): der erwartete Zug wird vorgezeigt (mit Kommentar bis zum
 * Weitertippen, sonst {@link LEARN_SHOW_MS}), dann zurückgenommen und vom Nutzer selbst gespielt; Kommentare von
 * Gegnerzügen halten an (`COMMENT`). Den Weitergang der Linie liefert die Unterklasse
 * ({@link advanceToUserMove}/{@link finishLine}).
 */
export abstract class TrainerLearnMode extends TrainerSessionState {
  /** Das Brett der laufenden Linie — die Sitzung weist es je Linie (und bei „Lösung zeigen") neu zu. */
  protected chess = new Chess();

  /** Spielt Gegnerzüge nacheinander, bis der User dran ist — oder die Linie zu Ende ist. */
  protected abstract advanceToUserMove(): void;
  /** Linie zu Ende gespielt (Lern-Wiederholung bzw. Bewertung). */
  protected abstract finishLine(): void;
  /** Die Linie der Warteschlange von vorn beginnen. */
  abstract startCurrentLine(): void;

  // ===== Portionen (#88) =====

  /** Portionen der frisch gestarteten Linie festlegen. */
  protected planPortions(): void {
    this.portion = 0;
    this.portionPass = 0;
    this.portionStage = 'show';
    this.portionEnds = [];
    const line = this.queue[this.qIndex];
    const { size, even } = this.learnSettings;
    if (!line || this.mode !== 'learn' || size <= 1) return;
    const own = ownPlies(line, this.color).filter(i => i >= this.learnStart);
    let taken = 0;
    this.portionEnds = learnPortions(own.length, size, even).map(n => own[(taken += n) - 1] + 1);
    // Eine letzte Antwort des Gegners gehört noch zur letzten Portion.
    if (this.portionEnds.length) this.portionEnds[this.portionEnds.length - 1] = line.moves.length;
  }

  /** Am Ende der Portion angekommen? Dann den nächsten Schritt einleiten (`true`). */
  protected portionStep(): boolean {
    const ends = this.portionEnds;
    if (!ends.length) return false;
    const last = ends[ends.length - 1];
    if (this.currentPly < (this.portionStage === 'whole' ? last : ends[this.portion])) return false;
    if (this.portionStage === 'whole') { this.finishLine(); return true; }
    if (this.portionStage === 'play') {
      if (this.portionPass + 1 >= this.learnSettings.passes) {
        if (this.portion + 1 < ends.length) {
          this.portion++;
          this.portionPass = 0;
          this.portionStage = 'show';
          return false;   // gleich weiter mit der nächsten Portion
        }
        if (ends.length > 1 && this.learnSettings.whole) this.rewind(this.learnStart, () => { this.portionStage = 'whole'; });
        else this.finishLine();
        return true;
      }
      this.rewind(this.portionStart, () => { this.portionPass++; });
      return true;
    }
    this.rewind(this.portionStart, () => { this.portionStage = 'play'; });
    return true;
  }

  /** Halbzug, bei dem die laufende Portion beginnt. */
  get portionStart(): number { return this.portion ? this.portionEnds[this.portion - 1] : this.learnStart; }

  /** Die laufende Portion wird erst gelesen. */
  protected get readsPortion(): boolean {
    return this.mode === 'learn' && this.learnSettings.read && !!this.portionEnds.length && this.portionStage === 'show';
  }

  /** So viele eigene Züge hat die laufende Portion. */
  get portionMoves(): number {
    const line = this.currentLine;
    return line ? ownPlies(line, this.color).filter(i => i >= this.portionStart && i < this.portionEnds[this.portion]).length : 0;
  }

  /** Lesen: es wartet, bis man selbst spielen will ({@link playPortion}). */
  protected enterRead(): void {
    this.clearTimers();
    this.placeAt(this.portionStart);
    this.oppMoving = false;
    this.dests = new Map();
    this.phase = 'READ';
    this.hooks.changed();
  }

  /** Genug gelesen: die Portion aus dem Gedächtnis spielen. */
  playPortion(): void {
    if (this.phase !== 'READ') return;
    this.portionStage = 'play';
    this.advanceToUserMove();
  }

  /** Brett der Linie vor den Halbzug `ply` stellen. */
  private placeAt(ply: number): void {
    const line = this.queue[this.qIndex], m = ply > 0 ? line.moves[ply - 1] : undefined;
    this.chess = new Chess(line.fens[ply]);
    this.fen = this.startFen = this.chess.fen();
    this.lastMove = m ? [m.from as Key, m.to as Key] : undefined;
    this.currentPly = ply;
  }

  /** Lernen aus dem Gedächtnis: der gesuchte Zug lässt sich noch einmal zeigen. */
  get canShowMove(): boolean { return this.fromMemory && this.phase === 'PLAYING' && !this.oppMoving; }
  showMove(): void { if (this.canShowMove) this.enterLearnShow(true); }

  /** Die erreichte Stellung kurz stehen lassen, dann zum Halbzug `ply` zurück und von dort weiter. */
  private rewind(ply: number, then: () => void): void {
    this.clearLearn();
    this.dests = new Map();
    this.oppMoving = true;
    this.phase = 'PLAYING';
    this.hooks.changed();
    this.learnTimer = this.clock.setTimeout(() => {
      this.learnTimer = null;
      const line = this.queue[this.qIndex];
      if (!line?.fens[ply]) { this.finishLine(); return; }
      then();
      this.placeAt(ply);
      this.advanceToUserMove();
    }, LEARN_REWIND_MS);
  }

  /** Beim Ansehen einer Portion bleibt der gezeigte Zug stehen, und es geht mit dem nächsten weiter. */
  private keepShown(): void {
    this.clearLearn();
    const san = this.queue[this.qIndex]?.moves[this.currentPly]?.san;
    try { if (!san || !this.chess.move(san)) { this.finishLine(); return; } } catch { this.finishLine(); return; }
    this.fen = this.chess.fen();
    this.learnComment = '';
    this.currentPly++;
    this.advanceToUserMove();
  }

  /** Neue Lern-Einstellungen: die laufende Linie beginnt damit von vorn; eine schon gelernte bleibt gelernt. */
  useLearnSettings(s: LearnSettings): void {
    this.learnSettings = s;
    const running = ['PLAYING', 'LEARN_SHOW', 'COMMENT', 'READ'].includes(this.phase) || (this.phase === 'LINE_DONE' && this.pendingRepeat);
    if (this.mode !== 'learn' || !running) return;
    this.learnPass = 0;
    this.pendingRepeat = false;
    this.startCurrentLine();
  }

  // ===== Zug zurück =====

  /** Kommentar des Gegnerzugs vor Halbzug `ply`, an dem das Lernen anhält; '' = kein Halt. Portionen halten beim Spielen aus dem
   *  Gedächtnis nicht noch einmal an. */
  protected holdCommentAt(ply: number): string {
    const line = this.queue[this.qIndex];
    if (!line || ply < 1 || whiteToMove(line.fens[ply - 1]) === (this.color === 'w')) return '';   // eigener Zug: kein Halt
    return this.portionEnds.length && this.fromMemory ? '' : (line.comments?.[ply - 1] || '').trim();
  }

  /** Letzter Halt vor dem, bei dem man gerade ist: ein eigener Zug oder ein Gegnerzug mit Kommentar. */
  private get previousStop(): { ply: number; comment: string; show?: boolean } | null {
    const line = this.queue[this.qIndex];
    if (this.mode !== 'learn' || !line || !['PLAYING', 'LEARN_SHOW', 'COMMENT'].includes(this.phase)) return null;
    const from = this.portionEnds.length && this.portionStage === 'play' ? this.portionStart : this.learnStart;
    const own = ownPlies(line, this.color);
    for (let ply = this.currentPly; ply >= from; ply--) {
      const here = ply === this.currentPly;
      if (!here && own.includes(ply)) return { ply, comment: '' };
      const comment = ply > from && !(here && this.phase === 'COMMENT') ? this.holdCommentAt(ply) : '';
      if (comment) return { ply, comment };
    }
    // Am Anfang des ersten Spielens führt der Weg noch einmal zum zuletzt angesehenen Zug der Portion.
    if (this.portionEnds.length && this.portionStage === 'play' && this.portionPass === 0) {
      const last = own.filter(ply => ply >= from && ply < this.portionEnds[this.portion]).pop();
      if (last !== undefined) return { ply: last, comment: '', show: true };
    }
    return null;
  }

  get canStepBack(): boolean { return !!this.previousStop; }

  /** „Zug zurück“: zum vorigen Halt. Beim Ansehen bleibt der Zug dann stehen, bis man weitertippt. */
  stepBack(): void {
    const stop = this.previousStop;
    if (!stop) return;
    this.clearTimers();
    this.oppMoving = false;
    this.holdComment = '';
    if (stop.show) this.portionStage = 'show';
    if (this.readsPortion) { this.enterRead(); return; }
    this.placeAt(stop.ply);
    if (stop.comment) this.enterCommentHold(stop.comment);
    else if (this.fromMemory) this.enterLearnPlay();
    else this.enterLearnShow(true);
  }

  /** Nach einer Unterbrechung (`clearTimers`) dort weiter, wo man war; ein gezeigter Zug bleibt bis zum Weitertippen stehen. */
  resume(): void {
    if (this.phase === 'LEARN_SHOW') this.learnHold = true;
    else if (this.phase === 'PLAYING' && this.oppMoving) { this.advanceToUserMove(); return; }
    this.hooks.changed();
  }

  // ===== Lern-Modus =====

  /** Kommentar eines gerade gespielten Gegnerzugs dauerhaft anzeigen (COMMENT), bis der User „Weiter" bestätigt. */
  protected enterCommentHold(comment: string): void {
    this.clearLearn();
    this.clearOppTimer();
    this.holdComment = comment;
    this.dests = new Map();
    this.phase = 'COMMENT';
    this.hooks.changed();
  }

  /** „Weiter" aus der COMMENT-Phase. */
  continueFromComment(): void {
    if (this.phase !== 'COMMENT') return;
    this.holdComment = '';
    this.advanceToUserMove();
  }

  /** Wiederholungs-Durchläufe: den erwarteten Zug NICHT vorzeigen, das Brett ist sofort spielbar. */
  protected enterLearnPlay(): void {
    this.clearLearn();
    this.fen = this.startFen;
    this.lastMove = undefined;
    this.dests = destsAt(this.startFen);
    this.learnComment = '';
    this.phase = 'PLAYING';
    this.hooks.changed();
  }

  /** Zeigt den erwarteten Zug (view-only). Ohne Kommentar nach {@link LEARN_SHOW_MS} zurücknehmen; MIT Kommentar
   *  stehen lassen, bis der User weitertippt. */
  protected enterLearnShow(hold = false): void {
    this.clearLearn();
    this.learnHold = hold || this.learnSettings.read;
    const line = this.queue[this.qIndex];
    const expected = line?.moves[this.currentPly];
    if (!expected) { this.finishLine(); return; }
    let fenAfter = this.startFen;
    try {
      const c = new Chess(this.startFen);
      const mv = c.move(expected.san);
      if (mv) { fenAfter = c.fen(); this.lastMove = [mv.from as Key, mv.to as Key]; }
    } catch { /* nicht spielbar → nur Text */ }
    this.fen = fenAfter;
    this.dests = new Map();
    this.expectedDisplay = expected.san;
    // Kommentar nur beim ERSTEN Durchlauf zeigen; die Wiederholungen laufen ohne Kommentar-Halt durch.
    this.learnComment = !this.fromMemory ? (line.comments?.[this.currentPly] || '').trim() : '';
    this.phase = 'LEARN_SHOW';
    this.hooks.changed();
    if (!this.learnWaits) {
      this.learnTimer = this.clock.setTimeout(() => { this.learnTimer = null; this.learnRetract(); }, LEARN_SHOW_MS);
    }
  }

  /** Gezeigten Zug zurücknehmen → der User spielt ihn selbst. */
  protected learnRetract(): void {
    if (this.portionEnds.length && this.portionStage === 'show') { this.keepShown(); return; }
    this.clearLearn();
    this.fen = this.startFen;
    this.lastMove = undefined;
    this.dests = destsAt(this.startFen);
    this.learnComment = '';
    this.phase = 'PLAYING';
    this.hooks.changed();
  }

  /** Learn-Zug: nur der gezeigte (erwartete) Zug führt weiter; falsch → Zug erneut zeigen. Keine Alternativen. */
  protected onLearnMove(ev: BoardMove): void {
    const line = this.queue[this.qIndex];
    if (!line || this.phase !== 'PLAYING' || this.currentPly >= line.moves.length) return;
    const board = tryLoadFen(this.startFen);
    if (!board) return;
    const expected: ExpectedMove = { san: line.moves[this.currentPly].san };
    const verdict = judgeMove(board, expected, [], ev.orig, ev.dest, ev.promotion);
    if (verdict === 'illegal' || verdict === 'not-your-turn') return;
    if (verdict !== 'correct') { this.enterLearnShow(); return; }   // nicht der Zug → nochmal vormachen
    const uci = resolveExpectedUci(board, expected);
    if (uci) { try { applyUci(this.chess, uci); } catch { /* Brett steht woanders */ } }
    this.fen = this.chess.fen();
    this.lastMove = [ev.orig, ev.dest];
    this.currentPly++;
    this.advanceToUserMove();
  }
}
