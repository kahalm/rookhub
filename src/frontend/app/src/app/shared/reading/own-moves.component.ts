import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import type { CommentPart } from './reading.util';

/** Die Züge, die man selbst ausprobiert hat (Engine-Linie angetippt); jeder führt zu seiner Stellung zurück. */
@Component({
  selector: 'app-own-moves',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, SanPipe],
  template: `
    <b>{{ 'reading.second.own' | translate }}</b>
    @for (m of moves(); track m) {
      <button type="button" [class.on]="m === active()" [attr.aria-current]="m === active() ? 'true' : null" (click)="pick.emit(m); $event.stopPropagation()">{{ m.move | san:'text' }}</button>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; font-size: 0.875rem; line-height: 1.3; }
    b { display: block; font-weight: 600; }
    button { min-height: 28px; padding: 0 5px; border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; cursor: pointer; }
    button:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
    button.on { background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); }
    button:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 1px; }
    @media (pointer: coarse) { button { min-height: 40px; padding: 0 8px; } }
  `],
})
export class OwnMovesComponent {
  readonly moves = input.required<readonly CommentPart[]>();
  readonly active = input<CommentPart | null>(null);
  readonly pick = output<CommentPart>();
}
