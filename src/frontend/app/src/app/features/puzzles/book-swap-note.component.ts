import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

/** Zeile über dem Kommentar in einem Woodpecker-Zyklus mit vertauschten Farben: führt nach dem Lösen zur Originalstellung samt
 *  Kommentar und zurück. */
@Component({
  selector: 'app-book-swap-note',
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bsn" data-testid="swap-note">
      @if (original()) { <span class="bsn-text" role="status">{{ 'woodpecker.swap.original' | translate }}</span> }
      <button mat-stroked-button type="button" data-testid="swap-toggle" (click)="toggled.emit()">
        <mat-icon aria-hidden="true">{{ original() ? 'undo' : 'chat_bubble_outline' }}</mat-icon>
        {{ (original() ? 'woodpecker.swap.back' : 'woodpecker.swap.showComment') | translate }}
      </button>
    </div>
  `,
  styles: `
    .bsn { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-bottom: 8px; font-size: 0.85rem; }
    .bsn-text { overflow-wrap: anywhere; font-weight: 500; }
    .bsn button { height: auto; min-height: 36px; white-space: normal; }
    @media (pointer: coarse) { .bsn button { min-height: 44px; } }
  `,
})
export class BookSwapNoteComponent {
  /** Das Original steht auf dem Brett (sonst die gespiegelte Fassung). */
  readonly original = input(false);
  readonly toggled = output<void>();
}
