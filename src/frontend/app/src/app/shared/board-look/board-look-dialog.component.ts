import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { PreferencesService } from '../../core/preferences.service';
import { MoveNotationSelectComponent } from '../chess/move-notation-select.component';
import { BoardLookFieldsComponent } from './board-look-fields.component';

/**
 * „Brett & Figuren“ — die Brett-Einstellung von /puzzles für jedes andere Brett (1.090.0): dieselbe Vorschau und
 * dieselben zwei Auswahlen (`BoardLookFieldsComponent`), dazu die Zugschreibweise, gespeichert in den Nutzer-Einstellungen
 * (`PreferencesService.setBoardTheme/setPieceSet/setMoveNotation`: Gerät + Konto). Alle Bretter folgen sofort (Signal `boardLook`).
 */
@Component({
  selector: 'app-board-look-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule, TranslatePipe, BoardLookFieldsComponent, MoveNotationSelectComponent],
  template: `
    <h2 mat-dialog-title>{{ 'boardLook.title' | translate }}</h2>
    <mat-dialog-content>
      <app-board-look-fields [(boardTheme)]="boardTheme" [(pieceSet)]="pieceSet" />
      <div class="bld-row">
        <span class="bld-label">{{ 'moveNotation.title' | translate }}</span>
        <app-move-notation-select class="bld-select" [(value)]="moveNotation" />
      </div>
      <p class="bld-hint">{{ 'boardLook.hint' | translate }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" [mat-dialog-close]="false">{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" type="button" data-testid="board-look-save" (click)="save()">
        {{ 'common.save' | translate }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    .bld-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; padding: 10px 0; }
    .bld-label { font-size: 14px; flex: 1; }
    .bld-select { width: min(230px, 100%); }
    .bld-hint { margin: 12px 0 0; font-size: 12px; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class BoardLookDialogComponent {
  private readonly prefs = inject(PreferencesService);
  private readonly ref = inject(MatDialogRef<BoardLookDialogComponent, boolean>);

  readonly boardTheme = signal(this.prefs.boardTheme);
  readonly pieceSet = signal(this.prefs.pieceSet);
  readonly moveNotation = signal(this.prefs.moveNotation);

  /** Nur Geändertes speichern — jedes `set…` schickt sonst eine Profil-Anfrage. */
  save(): void {
    if (this.boardTheme() !== this.prefs.boardTheme) this.prefs.setBoardTheme(this.boardTheme());
    if (this.pieceSet() !== this.prefs.pieceSet) this.prefs.setPieceSet(this.pieceSet());
    if (this.moveNotation() !== this.prefs.moveNotation) this.prefs.setMoveNotation(this.moveNotation());
    this.ref.close(true);
  }
}
