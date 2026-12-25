import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { BoardLookDialogComponent } from './board-look-dialog.component';

/**
 * Knopf „Brett & Figuren“ (Symbol `palette`) in der schmalen Knopfzeile über dem Brett, links neben dem
 * Vollbild-Knopf — gleiche Größe und Blässe wie dieser (DESIGN 5.12). Öffnet `BoardLookDialogComponent`.
 * Eingebaut über `app-board-fullscreen-button [look]` — so hat jedes Brett mit Knopfzeile ihn an derselben Stelle.
 */
@Component({
  selector: 'app-board-look-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe],
  template: `
    <button type="button" class="board-look-btn" data-testid="board-look-btn" (click)="open($event)"
            [attr.title]="'boardLook.open' | translate" [attr.aria-label]="'boardLook.open' | translate">
      <mat-icon>palette</mat-icon>
    </button>
  `,
  styles: [`
    :host { display: inline-flex; line-height: 0; }
    .board-look-btn {
      width: 22px; height: 22px;
      display: grid; place-items: center;
      padding: 0;
      margin-bottom: 2px;
      border: 0;
      border-radius: 4px;
      cursor: pointer;
      background: transparent;
      color: currentColor;
      opacity: 0.45;
      transition: opacity 0.12s ease-in-out, background 0.12s ease-in-out;
    }
    .board-look-btn mat-icon { font-size: 18px; width: 18px; height: 18px; line-height: 18px; }
    .board-look-btn:hover, .board-look-btn:focus-visible {
      opacity: 1;
      background: color-mix(in srgb, currentColor 12%, transparent);
    }
    /* Grober Zeiger: Trefferfläche wie beim Vollbild-Knopf nach links und oben auf 44 × 35 px (UX-007); der Abstand
       zum Vollbild-Knopf (gap der Knopfzeile) hält beide Flächen getrennt. */
    @media (pointer: coarse) {
      .board-look-btn { position: relative; opacity: 0.7; }
      .board-look-btn::after { content: ''; position: absolute; top: -11px; bottom: -2px; left: -22px; right: 0; }
    }
  `],
})
export class BoardLookButtonComponent {
  private readonly dialog = inject(MatDialog);

  /** Klick nicht ans Brett durchreichen — sonst zieht chessground darunter eine Figur an. */
  open(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    openBoardLookDialog(this.dialog);
  }
}

export function openBoardLookDialog(dialog: MatDialog): void {
  dialog.open(BoardLookDialogComponent, { width: '360px', maxWidth: '95vw', autoFocus: false });
}
