import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { BoardArrow, ChessBoardComponent, UserBoardMove } from '../pgn-viewer/chess-board.component';
import { ShortcutKeyPipe } from '../shortcuts/shortcut-key.pipe';

/** Was das zweite Brett zeigt: die laufende Variante oder eine festgehaltene Stellung. */
export type SecondBoardMode = 'line' | 'pin';

/** Zweites Brett neben dem ersten, mit eigener Kopfzeile: was es zeigt, Auswahl und „Stellung festhalten“. */
@Component({
  selector: 'app-second-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective, ShortcutKeyPipe, SanPipe, ChessBoardComponent],
  template: `
    <div class="head">
      <span class="name">{{ title() | san:'text' }}</span>
      <select [attr.aria-label]="'boardView.second.what' | translate" (change)="mode.set($any($event.target).value)">
        <option value="line" [selected]="mode() === 'line'">{{ 'boardView.second.line' | translate }}</option>
        <option value="pin" [selected]="mode() === 'pin'">{{ 'boardView.second.pin' | translate }}</option>
      </select>
      <button mat-icon-button type="button" class="pin" (click)="pin.emit()" [attr.aria-keyshortcuts]="'pin' | shortcutKey: true"
              [appIconLabel]="'boardView.pin' | translate"><mat-icon>push_pin</mat-icon></button>
    </div>
    <app-chess-board [(turned)]="turned" [fenTool]="false" [fen]="fen()" [lastMove]="lastMove()" [flipped]="flipped()" [playable]="mode() === 'line'"
                     [clickToMove]="clickToMove()" [arrows]="arrows()" (userMove)="userMove.emit($event)" />
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .head { display: flex; align-items: center; gap: 4px; height: 36px; font-size: 0.8125rem; color: var(--mat-sys-on-surface-variant); }
    .name { flex: 1 1 0; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    select { flex: 0 1 auto; min-width: 0; height: 30px; padding: 0 4px; font: inherit; color: var(--mat-sys-on-surface); background: var(--mat-sys-surface-container-high);
      border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 6px; }
    .pin { --mat-icon-button-state-layer-size: 32px; flex: none; width: 32px; height: 32px; padding: 6px; }
    .pin mat-icon { font-size: 20px; width: 20px; height: 20px; }
    /* Am Handy ist jedes Brett halb so breit: die Auswahl sagt schon, was es zeigt. */
    @media (max-width: 768px) { .head { height: 44px; } .name { display: none; } select { flex: 1 1 auto; height: 44px; } .pin { width: 40px; height: 44px; padding: 10px; } }
  `],
})
export class SecondBoardComponent {
  readonly title = input('');
  readonly fen = input.required<string>();
  readonly lastMove = input<[string, string] | undefined>(undefined);
  readonly flipped = input(false);
  readonly turned = model(false);
  readonly arrows = input<readonly BoardArrow[]>([]);
  readonly clickToMove = input(true);
  readonly mode = model<SecondBoardMode>('line');
  readonly pin = output<void>();
  readonly userMove = output<UserBoardMove>();
}
