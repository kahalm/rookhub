import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ReadingCursor } from './reading-cursor';
import { CommentSplitter, ucisTo } from './reading.util';

/** Ein Kommentar; Züge darin zeigen auf Antippen ihre Stellung ({@link ReadingCursor.show}). */
@Component({
  selector: 'app-comment-text',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (p of parts(); track $index) {@if (p.move) {<button type="button" class="cmt-move" (click)="cursor().show(p)">{{ p.move }}</button>} @else {<span [class.heading]="p.heading">{{ p.text }}</span>}}`,
  styles: [`
    :host { white-space: pre-line; }
    .heading { display: block; font-weight: 600; }
    .cmt-move { display: inline; padding: 0 4px; border: 0; border-radius: 4px; font: inherit; color: inherit; cursor: pointer;
      background: color-mix(in srgb, currentColor 12%, transparent); }
    .cmt-move:hover { background: color-mix(in srgb, currentColor 22%, transparent); }
    .cmt-move:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 1px; }
  `],
})
export class CommentTextComponent {
  readonly cursor = input.required<ReadingCursor>();
  readonly split = input.required<CommentSplitter>();
  readonly text = input.required<string>();
  /** Linie und Zug, hinter dem der Kommentar steht; -1 = vor dem ersten. */
  readonly line = input.required<number>();
  readonly index = input.required<number>();

  readonly parts = computed(() => {
    const lines = this.cursor().lines();
    const ucis = ucisTo(lines, this.line());
    return this.split()(this.text(), lines[0].startFen, ucis, ucis.length - lines[this.line()].moves.length + this.index() + 1);
  });
}
