import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import type { CommentPart } from './reading.util';

/** Übernimmt ausprobierte Züge ins Repertoire, kommt von der Seite. */
export interface MoveTaker {
  /** Wo die gezeigte Zugfolge schon steht (Name des Repertoires), sonst `null`. */
  taken(): string | null;
  can(): boolean;
  take(): void;
  /** Kommentar am gezeigten Zug, der erst mit dem Übernehmen gespeichert wird. */
  draft(): string | null;
  /** Kommentar schreiben, am gezeigten Zug oder (`line`) am Zug der Linie auf dem großen Brett. */
  canNote(line?: boolean): boolean;
  note(line?: boolean): void;
}

/** Die Züge, die man selbst ausprobiert hat (gezogen oder eine Engine-Linie angetippt); jeder führt zu seiner Stellung zurück. */
@Component({
  selector: 'app-own-moves',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, SanPipe],
  template: `
    <b>{{ 'reading.second.own' | translate }}</b>
    @for (m of moves(); track m) {
      <button type="button" [class.on]="m === active()" [attr.aria-current]="m === active() ? 'true' : null" (click)="pick.emit(m); $event.stopPropagation()">{{ m.move | san:'text' }}</button>
    }
    @if (taker(); as t) {
      @if (t.taken(); as name) { <p class="taken" role="status"><mat-icon aria-hidden="true">check</mat-icon>{{ 'reading.second.taken' | translate: { name } }}</p> }
      @else if (active() && t.can()) {
        <button mat-stroked-button type="button" class="take" (click)="t.take(); $event.stopPropagation()"><mat-icon>playlist_add</mat-icon>{{ 'reading.second.take' | translate: { move: (active()!.move | san:'text') } }}</button>
      }
      @if (t.draft(); as text) { <p class="taken draft"><mat-icon aria-hidden="true">edit_note</mat-icon><span>{{ text }}</span></p> }
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; font-size: 0.875rem; line-height: 1.3; }
    b { display: block; font-weight: 600; }
    button:not(.take) { min-height: 28px; padding: 0 5px; border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; cursor: pointer; }
    button:not(.take):hover { background: color-mix(in srgb, currentColor 12%, transparent); }
    button.on { background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); }
    button:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 1px; }
    .take { display: flex; width: 100%; max-width: 280px; min-height: 36px; margin: 4px 0; }
    .taken { display: flex; align-items: center; gap: 4px; margin: 4px 0; }
    .draft span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .draft mat-icon { flex: none; }
    @media (pointer: coarse) { button:not(.take) { min-height: 40px; padding: 0 8px; } .take { min-height: 44px; } }
  `],
})
export class OwnMovesComponent {
  readonly moves = input.required<readonly CommentPart[]>();
  readonly active = input<CommentPart | null>(null);
  readonly taker = input<MoveTaker | null>(null);
  readonly pick = output<CommentPart>();
}
