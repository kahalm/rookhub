import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { CommentPartsComponent } from './comment-parts.component';
import { ReadingCursor } from './reading-cursor';
import { CommentSplitter, ucisTo } from './reading.util';

/** Ein Kommentar; Züge darin zeigen auf Antippen ihre Stellung ({@link ReadingCursor.show}). */
@Component({
  selector: 'app-comment-text',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommentPartsComponent],
  template: `<app-comment-parts [parts]="parts()" [active]="cursor().part()" (pick)="cursor().show($event, { parts: parts(), index: index() })" />`,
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
