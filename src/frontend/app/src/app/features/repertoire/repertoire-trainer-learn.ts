import { Chess } from 'chess.js';
import { Key } from 'chessground/types';
import { applyUci, tryLoadFen } from '../../shared/chess/puzzle-move.util';
import { ExpectedMove, judgeMove, resolveExpectedUci } from '../../shared/chess/line-solver';
import { destsAt } from './repertoire-trainer.util';
import { BoardMove, LEARN_REWIND_MS, LEARN_SHOW_MS, TrainerSessionState } from './repertoire-trainer-state';
import { LearnSettings, learnPortions } from './repertoire-learn-settings';
import { whiteToMove } from '../../shared/chess/fen-side';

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
    const own = line.moves.map((_, i) => i).filter(i => whiteToMove(line.fens[i]) === (this.color === 'w'));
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
        if (ends.length > 1 && this.learnSettings.whole) this.rewind(0, () => { this.portionStage = 'whole'; });
        else this.finishLine();
        return true;
      }
      this.rewind(this.portionStart, () => { this.portionPass++; });
      return true;
    }
    this.rewind(this.portionStart, () => { this.portionStage = 'play'; });
    return true;
  }

  private get portionStart(): number { return this.portion ? this.portionEnds[this.portion - 1] : 0; }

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
      const fen = line?.fens[ply];
      if (!fen) { this.finishLine(); return; }
      then();
      this.chess = new Chess(fen);
      this.fen = this.chess.fen();
      const m = ply > 0 ? line.moves[ply - 1] : undefined;
      this.lastMove = m ? [m.from as Key, m.to as Key] : undefined;
      this.currentPly = ply;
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
    const running = ['PLAYING', 'LEARN_SHOW', 'COMMENT'].includes(this.phase) || (this.phase === 'LINE_DONE' && this.pendingRepeat);
    if (this.mode !== 'learn' || !running) return;
    this.learnPass = 0;
    this.pendingRepeat = false;
    this.startCurrentLine();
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
  protected enterLearnShow(): void {
    this.clearLearn();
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
    if (!this.learnComment) {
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
