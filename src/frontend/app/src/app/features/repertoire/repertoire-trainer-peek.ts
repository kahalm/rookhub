import type { Key } from 'chessground/types';
import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { CommentLine, commentLines } from '../../shared/reading/comment-lines';
import type { CommentPart } from '../../shared/reading/reading.util';
import type { LineNovelty } from './repertoire-learned-moves';
import { LineMoveToken, lineMoveTokens, plyPrettyLabel } from './repertoire-trainer-line-view.util';
import type { TrainerSession } from './repertoire-trainer-session';

interface Peeked {
  line: ParsedGame; ply: number; reach: number; novelty: LineNovelty | null; during: ParsedGame; fromReading: boolean;
  /** Zug aus einem Kommentar, der statt der Stellung der Linie auf dem Brett steht. */
  comment: { parts: readonly CommentPart[]; at: number } | null;
  inPlace: boolean;
}

/**
 * Kurz woanders hinsehen (#88): eine frühere Stellung der laufenden Linie, eine Alternative aus dem Repertoire oder ein Zug aus einem
 * Kommentar. Die Sitzung ruht so lange und geht danach genau dort weiter. In der laufenden Linie geht es nie über das hinaus, was schon in der Zugliste steht.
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
  /** Der angetippte Kommentarzug. */
  get commentMove(): CommentPart | null { const c = this.open?.comment; return c ? c.parts[c.at] : null; }
  get commentParts(): readonly CommentPart[] { return this.open?.comment?.parts ?? []; }
  /** Nur das Brett zeigt etwas anderes: der Kommentar, in dem man tippt, bleibt an seinem Platz. */
  get inPlace(): boolean { return !!this.open?.inPlace; }
  /** In der laufenden Linie so weit vorn, wie es geht. */
  get atEnd(): boolean { const p = this.open; return !!p && !this.other && !p.comment && p.ply >= p.reach; }
  /** Es kommt noch ein Zug, den {@link step} zeigen kann. */
  get canStepOn(): boolean {
    const p = this.open;
    if (!p) return false;
    if (p.comment) return this.commentLine!.at(-1) !== this.commentMove;
    return p.ply < (this.other ? p.line.moves.length : p.reach);
  }
  /** Die Zugfolge im Kommentar, in der man steht. */
  private get commentLine(): CommentLine | undefined { const m = this.commentMove; return m ? commentLines(this.commentParts).find(l => l.includes(m)) : undefined; }
  /** Vor dem gezeigten Kommentarzug steht noch einer derselben Variante. */
  get canStepBack(): boolean { return this.commentLine?.[0] !== this.commentMove; }
  /** Stellung auf dem großen Brett, wenn die Variante auf dem zweiten läuft. */
  get lineFen(): string | null { return this.inPlace ? null : this.open!.line.fens[this.ply]; }
  get fen(): string { return this.commentMove?.fen ?? this.open!.line.fens[this.ply]; }
  get lastMove(): [Key, Key] | undefined {
    const c = this.commentMove;
    if (c?.from && c.to) return [c.from as Key, c.to as Key];
    const m = this.ply > 0 ? this.open!.line.moves[this.ply - 1] : undefined;
    return m ? [m.from as Key, m.to as Key] : undefined;
  }
  get moves(): LineMoveToken[] { return lineMoveTokens(this.line, this.open?.reach ?? 0, false); }
  get label(): string { return plyPrettyLabel(this.line, this.ply - 1); }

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
    this.at = { line, ply: Math.min(ply, reach), reach, novelty, during, fromReading: from?.fromReading ?? fromReading, comment: null, inPlace: false };
  }

  /** Zug aus dem Kommentar zum Halbzug `ply` zeigen. Läuft die Linie noch, bleibt daneben alles, wie es ist. */
  showCommentMove(line: ParsedGame, ply: number, parts: readonly CommentPart[], part: CommentPart, novelty: LineNovelty | null): void {
    if (this.open?.line !== line) {
      this.show(line, ply + 1, novelty);
      if (this.open) this.open.inPlace = this.session().phase !== 'LINE_DONE';
    }
    const p = this.open, at = parts.indexOf(part);
    if (!p || at < 0) return;
    p.ply = Math.min(ply + 1, p.reach);
    p.comment = { parts, at };
  }

  /** Blättern; in einer Alternative auch weiter in die Linie hinein, in einem Kommentar durch dessen Züge und davor wieder hinaus. */
  step(delta: number): void {
    const p = this.open, c = p?.comment;
    if (!p || !c) { this.to(this.ply + delta); return; }
    const line = this.commentLine!, move = line[line.indexOf(this.commentMove!) + delta];
    if (move) c.at = c.parts.indexOf(move);
    else if (delta < 0) { if (p.inPlace) this.close(); else p.comment = null; }
  }

  /** An den Anfang oder ans Ende der Variante im Kommentar. */
  commentEnd(last: boolean): void {
    const c = this.open?.comment, line = this.commentLine;
    if (c && line) c.at = c.parts.indexOf(line.at(last ? -1 : 0)!);
  }

  to(ply: number): void {
    const p = this.open;
    if (!p) return;
    p.comment = null;
    p.inPlace = false;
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
