import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, linkedSignal, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { BoardTapComponent } from '../../../shared/move-nav/board-tap.component';
import { MoveNavComponent } from '../../../shared/move-nav/move-nav.component';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import type { ParsedGame } from '../../../shared/pgn-viewer/pgn-parser';
import { showCalmly } from '../../../shared/reading/calm-scroll';
import { CommentPartsComponent } from '../../../shared/reading/comment-parts.component';
import { ReadingCursor } from '../../../shared/reading/reading-cursor';
import { ReadingMovesComponent } from '../../../shared/reading/reading-moves.component';
import { splitLineComment } from '../reading-comment.util';
import { prettyMoveLabel } from '../repertoire-move-format.util';
import { lineLabel } from '../repertoire-trainer-line-view.util';
import { forkComments, forkFacts, forkReplies, readingFrom } from './fork-reading';
import type { DecisionScope, Fork, ForkOption } from './repertoire-decisions';

/** Ein Zug im Vergleich: Brett, was das Repertoire dazu sagt, Zahlen und seine Linien zum Durchklicken. */
@Component({
  selector: 'app-fork-option',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule, MatSlideToggleModule, MatTooltipModule, TranslatePipe, SanPipe,
    BoardTapComponent, MoveNavComponent, ChessBoardComponent, CommentPartsComponent, ReadingMovesComponent],
  host: { role: 'group', '[attr.aria-label]': 'label()', '[class.chosen]': 'state() === "chosen"' },
  templateUrl: './fork-option.component.html',
  styleUrl: './fork-option.component.scss',
})
export class ForkOptionComponent {
  /** Gehört der Seite: am Handy stehen beide Bretter in den Reitern. */
  readonly cursor = input.required<ReadingCursor>();
  readonly boardAbove = input(false);
  readonly fork = input.required<Fork>();
  readonly option = input.required<ForkOption>();
  readonly state = input.required<'chosen' | 'other' | 'open'>();
  readonly scope = input.required<DecisionScope>();
  /** Bewertung der Stellung nach dem Zug aus Sicht von Weiß; `null` = rechnet noch, leer = keine. */
  readonly evaluation = input<string | null>(null);
  readonly rawOf = input.required<(line: ParsedGame) => string | undefined>();
  readonly isLearned = input.required<(line: ParsedGame) => boolean>();
  readonly saving = input(false);
  readonly choose = output<void>();
  readonly keepLine = output<{ line: ParsedGame; learn: boolean }>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  readonly split = splitLineComment;
  readonly lineLabel = lineLabel;

  readonly first = computed(() => this.option().lines[0]);
  readonly label = computed(() => prettyMoveLabel(this.first().line.fens[0], this.option().san, this.first().ply));
  readonly white = computed(() => this.fork().color === 'w');
  readonly recommended = computed(() => (this.fork().recommended?.move === this.option().move ? this.fork().recommended : null));
  readonly comments = computed(() => forkComments(this.option()));
  readonly long = computed(() => this.comments().reduce((n, c) => n + c.reduce((m, p) => m + (p.text ?? p.move ?? '').length, 0), 0) > 330);
  readonly unfolded = linkedSignal({ source: () => this.option(), computation: () => false });
  readonly facts = computed(() => forkFacts(this.option(), this.white(), this.isLearned()));
  readonly replies = computed(() => forkReplies(this.option()));
  readonly reply = linkedSignal(() => this.replies()[0]);
  readonly at = linkedSignal(() => this.reply().lines[0]);
  /** Beginn der gewählten Linie beim Lernen; `null` = sie ruht. */
  readonly start = computed(() => this.scope().startOf(this.at().line));
  readonly startLabel = computed(() => {
    const start = this.start(), { line } = this.at();
    return start ? prettyMoveLabel(line.fens[0], line.moves[start - 1].san, start - 1) : '';
  });
  /** Vor dem ersten gelesenen Zug steht der Zug, um den es geht. */
  readonly lastMove = computed((): [string, string] | undefined => {
    const p = this.cursor().position(), { line, ply } = this.first(), m = line.moves[ply];
    return p.lastMove ?? (this.cursor().index() < 0 && !this.cursor().preview() ? [m.from, m.to] : undefined);
  });
  /** Die Antwort wurde angetippt: ihr Zug steht dann gleich auf dem Brett. */
  private readonly toReply = signal(false);

  constructor() {
    effect(() => {
      const { line, ply } = this.at();
      this.cursor().load(readingFrom(line, this.rawOf()(line), ply + 1), this.toReply() ? 0 : -1, this.comments());
    });
    // Mit den Tasten in eine Variante des Kommentars: sie steht ganz und sichtbar da.
    effect(() => {
      const c = this.cursor();
      if (!c.part() || !this.comments().includes(c.parts())) return;
      this.unfolded.set(true);
      afterNextRender(() => { const active = this.host.querySelector<HTMLElement>('.comments .cmt-move.active'); if (active) showCalmly(active); }, { injector: this.injector });
    });
  }

  pickReply(san: string): void {
    const reply = this.replies().find(r => r.san === san)!;
    this.toReply.set(true);
    if (reply === this.reply()) this.cursor().goTo(0, 0); else this.reply.set(reply);
  }
  rests(line: ParsedGame): boolean { return this.scope().rests(line); }
}
