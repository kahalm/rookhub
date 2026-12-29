import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { CommentLine, already, commentLines, continued, startOf } from '../../shared/reading/comment-lines';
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
  /** Selbst gezogene Züge. */
  private own: readonly CommentPart[] | null = null;
  private shown: { key: readonly unknown[]; view: VariationView } | null = null;

  constructor(private readonly peek: TrainerPeek, private readonly page: TrainerVariantsPage) {}

  /** Halbzug, zu dem die Varianten gehören. */
  get ply(): number { return this.peek.commentMove ? this.peek.ply - 1 : this.page.ply(); }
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

  /** Selbst ziehen, aus der Stellung `fen` auf dem zweiten Brett; schließt an die Variante an, in der man steht. */
  play(san: string, fen: string): void {
    const ply = this.ply, move = this.peek.commentMove, line = move ? commentLines(this.peek.commentParts).find(l => l.includes(move)) ?? [] : [];
    const parts = continued(line.slice(0, line.indexOf(move!) + 1), fen, [san]);
    if (!parts) return;
    const known = already(line, parts);
    if (known) { this.page.show(ply, this.peek.commentParts, known); return; }
    this.page.show(ply, this.own = parts, parts.at(-1)!);
  }
  pick(part: CommentPart): void { this.page.show(this.ply, this.peek.commentParts, part); }

  /** Für das zweite Brett; dieselbe Lage liefert dasselbe Objekt. */
  get view(): VariationView {
    const line = this.page.line(), ply = this.ply, move = this.peek.commentMove, parts = this.page.parts(ply);
    const key = [line, ply, move, parts];
    if (!this.shown || this.shown.key.some((k, i) => k !== key[i])) {
      const lines = commentLines(parts), at = this.at(lines), own = move && this.peek.commentParts === this.own ? this.own : null;
      this.shown = { key, view: {
        position: move?.fen ? { fen: move.fen, lastMove: [move.from!, move.to!], arrows: move.arrows ?? [] } : null,
        idle: line ? (lines.length ? startOf(lines[0], line.fens) : null) ?? line.fens[ply + 1] : null,
        count: lines.length, n: at + 1, move: move?.move ?? (line && ply >= 0 ? plyPrettyLabel(line, ply) : ''), atEnd: own ? own.at(-1) === move : at >= 0 && lines[at].at(-1) === move, own, part: move,
      } };
    }
    return this.shown.view;
  }
}
