import { ChangeDetectionStrategy, Component, ViewChild, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';
import { PositionSetupComponent } from '../../analysis/position-setup.component';
import { isLegalStart } from './line-draft';

export interface LinePositionDialogData { fen: string; flipped: boolean; }

/** Startstellung einer Kurs-Linie: Figuren setzen oder eine FEN einfügen. Schließt mit der vollen FEN. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-line-position-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslatePipe, PositionSetupComponent],
  template: `
    <h2 mat-dialog-title>{{ 'courses.editor.position.title' | translate }}</h2>
    <mat-dialog-content class="pos-content">
      <mat-form-field appearance="outline" subscriptSizing="dynamic" class="fen">
        <mat-label>{{ 'courses.editor.position.fen' | translate }}</mat-label>
        <input matInput autocomplete="off" spellcheck="false" [value]="data.fen" (input)="onFen($any($event.target).value)">
        @if (bad()) { <mat-hint class="bad" role="alert">{{ 'courses.editor.position.badFen' | translate }}</mat-hint> }
      </mat-form-field>
      <app-position-setup [initialFen]="fen()" [orientation]="data.flipped ? 'black' : 'white'" [hideActions]="true"
                          (apply)="ref.close($event)" />
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" class="pos-apply" (click)="setup?.applyPosition()">
        <mat-icon>check</mat-icon> {{ 'analysis.setup.apply' | translate }}
      </button>
    </mat-dialog-actions>
  `,
  // Brettgröße wie „Stellung korrigieren“ (E-Books): Knöpfe und Werkzeugzeile bleiben sichtbar, nur das Brett schrumpft.
  styles: [`
    .pos-content { max-height: calc(100vh - 9rem); }
    .fen { width: 100%; margin: 8px 0 12px; }
    .bad { color: var(--rh-error); }
    app-position-setup { display: block; width: 100%;
      --ps-board-size: min(100%, 26rem, max(13rem, calc((95vh - 20rem) * .75))); }
  `],
})
export class LinePositionDialogComponent {
  readonly data = inject<LinePositionDialogData>(MAT_DIALOG_DATA);
  readonly ref = inject<MatDialogRef<LinePositionDialogComponent, string>>(MatDialogRef);
  readonly fen = signal(this.data.fen);
  readonly bad = signal(false);
  @ViewChild(PositionSetupComponent) setup?: PositionSetupComponent;

  constructor() { this.ref.afterOpened().subscribe(() => this.setup?.redraw()); }

  /** Eine lesbare FEN steht sofort auf dem Brett; die Zähler am Ende dürfen fehlen. */
  onFen(text: string): void {
    const f = text.trim().split(/\s+/);
    const full = f.length >= 2 && f.length < 6 ? [...f, ...['w', '-', '-', '0', '1'].slice(f.length - 1)].join(' ') : f.join(' ');
    const ok = isLegalStart(full);
    this.bad.set(!!text.trim() && !ok);
    if (ok) this.fen.set(full);
  }
}
