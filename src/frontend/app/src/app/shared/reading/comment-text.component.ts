import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input } from '@angular/core';
import { CommentPartsComponent } from './comment-parts.component';
import { ReadingCursor } from './reading-cursor';
import { CommentSplitter } from './reading.util';
import { showCalmly } from './calm-scroll';

/** Ein Kommentar; Züge darin zeigen auf Antippen ihre Stellung ({@link ReadingCursor.show}). */
@Component({
  selector: 'app-comment-text',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommentPartsComponent],
  template: `<app-comment-parts [parts]="parts()" [active]="cursor().part()" (pick)="cursor().show($event, { parts: parts(), index: index(), line: line() })" />`,
})
export class CommentTextComponent {
  readonly cursor = input.required<ReadingCursor>();
  readonly split = input.required<CommentSplitter>();
  readonly text = input.required<string>();
  /** Linie und Zug, hinter dem der Kommentar steht; -1 = vor dem ersten. */
  readonly line = input.required<number>();
  readonly index = input.required<number>();

  readonly parts = computed(() => this.text() ? this.cursor().partsAt(this.split(), this.line(), this.index()) : []);

  constructor() {
    // Im Lesetext rückt `app-reading-moves` selbst nach.
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement, injector = inject(Injector);
    effect(() => {
      const part = this.cursor().part();
      if (part && this.parts().includes(part)) afterNextRender(() => { const active = host.querySelector<HTMLElement>('.active'); if (active && !host.closest('app-reading-moves.flow')) showCalmly(active); }, { injector });
    });
  }
}
