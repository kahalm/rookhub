import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { EndgameGuideData, EndgameGuideDialogComponent } from './endgame-guide-dialog.component';

/** „So geht’s“ im Kopf jeder Übung. */
@Component({
  selector: 'app-endgame-guide-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    <button mat-stroked-button type="button" aria-haspopup="dialog" (click)="open()">
      <mat-icon>menu_book</mat-icon>{{ 'endgames.guide.open' | translate }}
    </button>
  `,
  styles: [`
    :host { flex: none; }
    button { white-space: nowrap; }
    @media (max-width: 599.98px) { button { --mat-button-outlined-container-horizontal-padding: 14px; --mat-button-outlined-icon-offset: 0; } }
    @media (pointer: coarse) { button { min-height: 44px; } }
  `],
})
export class EndgameGuideButtonComponent {
  readonly guide = input.required<EndgameGuideData>();
  private readonly dialog = inject(MatDialog);

  open(): void { EndgameGuideDialogComponent.open(this.dialog, this.guide()); }
}
