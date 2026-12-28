import type { Key } from 'chessground/types';
import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import type { LineNovelty } from './repertoire-learned-moves';
import { LineMoveToken, commentParagraphs, lineMoveTokens, plyComment, plyPrettyLabel } from './repertoire-trainer-line-view.util';
import type { TrainerSession } from './repertoire-trainer-session';

interface Peeked { line: ParsedGame; ply: number; reach: number; novelty: LineNovelty | null; during: ParsedGame; fromReading: boolean }

/**
 * Kurz woanders hinsehen (#88): eine frühere Stellung der laufenden Linie oder eine Alternative aus dem Repertoire. Die Sitzung ruht so
 * lange und geht danach genau dort weiter. In der laufenden Linie geht es nie über das hinaus, was schon in der Zugliste steht.
 */
export class TrainerPeek {
  private at: Peeked | null = null;

  constructor(private readonly session: () => TrainerSession) {}

  private get open(): Peeked | null { return this.at && this.at.during === this.session().currentLine ? this.at : null; }

  get isOpen(): boolean { return !!this.open; }
  /** Eine andere Linie als die laufende. */
  get other(): boolean { return !!this.open && this.open.line !== this.open.during; }
  get line(): ParsedGame | undefined { return this.open?.line; }
  /** Gezeigte Stellung als Halbzug-Zahl. */
  get ply(): number { return this.open?.ply ?? 0; }
  get novelty(): LineNovelty | null { return this.open?.novelty ?? null; }
  get fromReading(): boolean { return !!this.open?.fromReading; }
  get fen(): string { return this.open!.line.fens[this.ply]; }
  get lastMove(): [Key, Key] | undefined {
    const m = this.ply > 0 ? this.open!.line.moves[this.ply - 1] : undefined;
    return m ? [m.from as Key, m.to as Key] : undefined;
  }
  get moves(): LineMoveToken[] { return lineMoveTokens(this.line, this.open?.reach ?? 0, false); }
  get label(): string { return plyPrettyLabel(this.line, this.ply - 1); }
  get comment(): string[] { return commentParagraphs(this.ply > 0 ? plyComment(this.line, this.ply - 1).replace(/\[%[^\]]*\]/g, '').trim() : ''); }

  /** Während „richtig“ oder „auch spielbar“ kurz stehen bleibt, geht es nicht: die Sitzung zieht gleich selbst weiter. */
  get available(): boolean {
    const s = this.session();
    return s.canSkip && !(s.phase === 'FEEDBACK' && s.outcome !== 'wrong');
  }

  show(line: ParsedGame, ply: number, novelty: LineNovelty | null, fromReading = false): void {
    const s = this.session(), during = s.currentLine;
    if (!during || !this.available) return;
    const from = this.open;
    const reach = line === during ? s.movesInLine.length : Math.max(ply, from?.line === line ? from.reach : 0);
    if (!from) s.clearTimers();
    this.at = { line, ply: Math.min(ply, reach), reach, novelty, during, fromReading: from?.fromReading ?? fromReading };
  }

  /** Blättern; in einer Alternative auch weiter in die Linie hinein. */
  step(delta: number): void { this.to(this.ply + delta); }

  to(ply: number): void {
    const p = this.open;
    if (!p) return;
    p.ply = Math.max(0, Math.min(ply, this.other ? p.line.moves.length : p.reach));
    p.reach = Math.max(p.reach, p.ply);
  }

  /** Zurück zum Lernen bzw. Abfragen. */
  close(): void {
    if (!this.isOpen) { this.at = null; return; }
    this.at = null;
    this.session().resume();
  }

  reset(): void { this.at = null; }
}
