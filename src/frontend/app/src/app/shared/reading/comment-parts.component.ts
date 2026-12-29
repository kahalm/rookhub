import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import type { CommentPart } from './reading.util';

/** Ein zerlegter Kommentar; die Züge darin sind Knöpfe. Der Tipp darauf gilt nur dem Zug, nicht der Fläche darunter. */
@Component({
  selector: 'app-comment-parts',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe],
  template: `@for (p of parts(); track $index) {@if (p.move) {<button type="button" class="cmt-move" [class.active]="p === active()" [attr.aria-current]="p === active() ? 'true' : null" (click)="pick.emit(p); $event.stopPropagation()">{{ p.move }}</button>} @else if (p.own) {<span>{{ p.text }}</span><mat-icon class="own" role="img" [attr.aria-label]="'reading.ownComment' | translate">edit_note</mat-icon>} @else {<span [class.heading]="p.heading">{{ p.text }}</span>}}`,
  styles: [`
    :host { white-space: pre-line; }
    .own { width: 1.2em; height: 1.2em; margin-right: 4px; font-size: 1.2em; line-height: 1; vertical-align: text-bottom; }
    .heading { display: block; font-weight: 600; }
    .cmt-move { display: inline; padding: 0 4px; border: 0; border-radius: 4px; font: inherit; color: inherit; cursor: pointer;
      background: color-mix(in srgb, currentColor 12%, transparent); }
    .cmt-move:hover { background: color-mix(in srgb, currentColor 22%, transparent); }
    .cmt-move:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 1px; }
    .cmt-move.active { background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); }
  `],
})
export class CommentPartsComponent {
  readonly parts = input.required<readonly CommentPart[]>();
  /** Der Zug, dessen Stellung gerade auf dem Brett steht. */
  readonly active = input<CommentPart | null>(null);
  readonly pick = output<CommentPart>();
}
