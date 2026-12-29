import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { CommentLine, commentLines, startOf } from '../../shared/reading/comment-lines';
import type { CommentPart } from '../../shared/reading/reading.util';
import type { VariationStep, VariationView } from '../../shared/reading/variation-board.component';
import { plyPrettyLabel } from './repertoire-trainer-line-view.util';
import type { TrainerPeek } from './repertoire-trainer-peek';

/** Was die Seite dazu beiträgt. */
export interface TrainerVariantsPage {
  line(): ParsedGame | undefined;
  /** Halbzug, dessen Kommentar gerade dran ist; -1 = keiner. */
  ply(): number;
  parts(ply: number): readonly CommentPart[];
  show(ply: number, parts: readonly CommentPart[], part: CommentPart): void;
  endPeek(): void;
}

/** Varianten aus dem Kommentar beim Spielen (#88): ↓ hinein und zur nächsten, ↑ zurück; dazu das zweite Brett. */
export class TrainerVariants {
  private shown: { key: readonly unknown[]; view: VariationView } | null = null;

  constructor(private readonly peek: TrainerPeek, private readonly page: TrainerVariantsPage) {}

  private get ply(): number { return this.peek.commentMove ? this.peek.ply - 1 : this.page.ply(); }
  private at(lines: readonly CommentLine[]): number { const m = this.peek.commentMove; return m ? lines.findIndex(l => l.includes(m)) : -1; }

  /** Jeder Schritt meldet, ob er etwas bewirkt hat. */
  down(): boolean {
    const parts = this.page.parts(this.ply), lines = commentLines(parts), next = lines[this.at(lines) + 1];
    if (next) this.page.show(this.ply, parts, next[0]);
    return !!next && !!this.peek.commentMove;
  }

  get canDown(): boolean { const lines = commentLines(this.page.parts(this.ply)); return !!lines[this.at(lines) + 1]; }
  get canUp(): boolean { return !!this.peek.commentMove; }

  up(): boolean {
    if (!this.canUp) return false;
    const parts = this.page.parts(this.ply), lines = commentLines(parts), at = this.at(lines);
    if (at > 0) this.page.show(this.ply, parts, lines[at - 1][0]); else this.out();
    return true;
  }

  /** Zurück in die Linie. */
  out(): void { if (this.peek.inPlace) this.page.endPeek(); else this.peek.to(this.peek.ply); }

  step(step: VariationStep): void {
    if (step === 'down') this.down();
    else if (step === 'out') this.out();
    else if (step === 'previous' && !this.peek.canStepBack) this.out();
    else if (step === 'previous' || step === 'next') this.peek.step(step === 'next' ? 1 : -1);
    else this.peek.commentEnd(step === 'last');
  }

  /** Für das zweite Brett; dieselbe Lage liefert dasselbe Objekt. */
  get view(): VariationView {
    const line = this.page.line(), ply = this.ply, move = this.peek.commentMove, parts = this.page.parts(ply);
    const key = [line, ply, move, parts];
    if (!this.shown || this.shown.key.some((k, i) => k !== key[i])) {
      const lines = commentLines(parts), at = this.at(lines);
      this.shown = { key, view: {
        position: move?.fen ? { fen: move.fen, lastMove: [move.from!, move.to!], arrows: move.arrows ?? [] } : null,
        idle: lines.length && line ? startOf(lines[0], line.fens) ?? line.fens[ply + 1] : null,
        count: lines.length, n: at + 1, move: move?.move ?? (line && ply >= 0 ? plyPrettyLabel(line, ply) : ''), atEnd: at >= 0 && lines[at].at(-1) === move,
      } };
    }
    return this.shown.view;
  }
}
