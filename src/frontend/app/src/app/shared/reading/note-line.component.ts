import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import { ShortcutKeyPipe } from '../shortcuts/shortcut-key.pipe';
import type { MoveTaker } from './own-moves.component';

/** Zeile unter dem Brett wie in der Brettansicht: schreibt den eigenen Kommentar zum gezeigten Zug (im Fenster mit den Zugzeichen). */
@Component({
  selector: 'app-note-line',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe, SanPipe, ShortcutKeyPipe],
  host: { '(click)': '$event.stopPropagation()' },
  template: `
    <button type="button" [disabled]="!can()" (click)="taker().note(line())" [attr.aria-keyshortcuts]="'note' | shortcutKey: true">
      <mat-icon aria-hidden="true">add_comment</mat-icon>
      <span>{{ (move() ? ('reading.writeComment' | translate: { move: move() }) : ('reading.comment' | translate)) | san:'text' }}</span>
      <kbd>{{ 'note' | shortcutKey }}</kbd>
    </button>
  `,
  styles: [`
    :host { display: block; }
    button { box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100%; height: 44px; padding: 0 12px; border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
      border-radius: 10px; background: none; color: var(--mat-sys-on-surface-variant); font: inherit; font-size: 0.875rem; text-align: left; cursor: text; }
    button:disabled { opacity: 0.5; cursor: default; }
    button:enabled:hover { border-color: var(--mat-sys-primary); }
    button:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 1px; }
    span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    mat-icon { flex: none; width: 20px; height: 20px; font-size: 20px; }
    kbd { flex: none; padding: 0 5px; border: 1px solid currentColor; border-radius: 4px; font: inherit; font-size: 0.75rem; }
    @media (hover: none) { kbd { display: none; } }
  `],
})
export class NoteLineComponent {
  readonly taker = input.required<MoveTaker>();
  /** Der Zug der Linie ist gemeint, nicht der auf dem zweiten Brett. */
  readonly line = input(false);
  readonly can = input(true);
  /** Name des Zugs, zu dem der Kommentar gehört. */
  readonly move = input('');
}
