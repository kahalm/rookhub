import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import { figurineNotation } from '../chess/san-notation';
import type { CommentPart } from './reading.util';

/** Ein zerlegter Kommentar; die Züge darin sind Knöpfe. Der Tipp darauf gilt nur dem Zug, nicht der Fläche darunter. */
@Component({
  selector: 'app-comment-parts',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, MatIconModule, TranslatePipe, SanPipe],
  template: `<ng-container [ngTemplateOutlet]="text" [ngTemplateOutletContext]="{ $implicit: split().course }" />@if (split().own; as own) {<span class="rh-own-comment"><mat-icon class="own" role="img" [attr.aria-label]="'reading.ownComment' | translate">edit_note</mat-icon><ng-container [ngTemplateOutlet]="text" [ngTemplateOutletContext]="{ $implicit: own }" /></span>}<ng-template #text let-list>@for (p of list; track $index) {@if (p.move) {<button type="button" class="cmt-move" [class.active]="p === active()" [attr.aria-current]="p === active() ? 'true' : null" [attr.aria-label]="figurine() ? (p.move | san:'spokenText') : null" (click)="pick.emit(p); $event.stopPropagation()">{{ p.move | san:'text' }}</button>} @else {<span [class.heading]="p.heading">{{ p.text }}</span>}}</ng-template>`,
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
  /** Ab dem Stück mit `own` spricht der Nutzer: das steht in einem eigenen Feld. */
  readonly split = computed((): { course: readonly CommentPart[]; own: readonly CommentPart[] | null } => {
    const parts = this.parts(), at = parts.findIndex(p => p.own);
    return at < 0 ? { course: parts, own: null } : { course: parts.slice(0, at), own: parts.slice(at + 1) };
  });
  /** Der Zug, dessen Stellung gerade auf dem Brett steht. */
  readonly active = input<CommentPart | null>(null);
  readonly pick = output<CommentPart>();
  /** Figurensymbole brauchen einen vorgelesenen Text am Zugknopf. */
  readonly figurine = figurineNotation;
}
