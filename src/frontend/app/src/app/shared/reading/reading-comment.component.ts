import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import { CommentTextComponent } from './comment-text.component';
import { ReadingCursor } from './reading-cursor';
import { CommentSplitter, firstComment, lineStart, moveLabel } from './reading.util';

/** Kommentar zum Zug auf dem Brett und darunter, was statt dieses Zugs möglich ist. */
@Component({
  selector: 'app-reading-comment',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe, SanPipe, CommentTextComponent],
  template: `
    <div aria-live="polite">
      @if (move(); as m) { <div class="move">{{ label(m) | san:'text' }}</div> }
      @if (text()) {
        <p class="text"><app-comment-text [cursor]="cursor()" [split]="split()" [text]="text()" [line]="cursor().lineId()" [index]="cursor().index()" /></p>
      } @else {
        <p class="none">{{ (cursor().atStart() ? 'pgnViewer.commentStart' : 'pgnViewer.commentNone') | translate }}</p>
      }
    </div>
    @if (others().length) {
      @if (move(); as m) { <div class="instead">{{ 'reading.insteadOf' | translate:{ move: (label(m) | san:'text') } }}</div> }
      @for (o of others(); track o.id) {
        <button type="button" class="other" (click)="cursor().open(o.id)">
          <span><b>{{ o.start | san:'text' }}</b><small>{{ o.comment }}</small></span>
          <mat-icon>chevron_right</mat-icon>
        </button>
      }
    }
  `,
  styles: [`
    :host { display: block; overflow-wrap: anywhere; }
    .move { font-weight: 600; font-variant-numeric: tabular-nums; margin-bottom: 4px; }
    p { margin: 0; line-height: 1.5; }
    .none, .instead { color: var(--mat-sys-on-surface-variant); }
    .instead { margin-top: 12px; font-size: 0.875rem; }
    .other { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 52px; padding: 6px 0; border: 0; cursor: pointer;
      border-top: 1px solid var(--mat-sys-outline-variant); background: none; color: inherit; font: inherit; text-align: left; }
    .instead + .other { border-top: 0; }
    .other > span { flex: 1; min-width: 0; }
    .other b, .other small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .other b { font-weight: 600; }
    .other small { font-size: 0.8125rem; color: var(--mat-sys-on-surface-variant); }
    .other mat-icon { flex: none; color: var(--mat-sys-on-surface-variant); }
    .other:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    button:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
  `],
})
export class ReadingCommentComponent {
  readonly cursor = input.required<ReadingCursor>();
  readonly split = input<CommentSplitter>(text => [{ text }]);

  readonly label = moveLabel;
  readonly move = computed(() => this.cursor().move());
  readonly text = computed(() => this.move()?.comment ?? this.cursor().line().intro);
  readonly others = computed(() => {
    const c = this.cursor();
    return (this.move()?.alternatives ?? c.line().loose).map(id => ({ id, start: lineStart(c.lines()[id]), comment: firstComment(c.lines()[id]) }));
  });
}
