import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { RoomAddition } from './room-additions';

export interface RoomEndDialogData {
  additions: readonly RoomAddition[];
  /** Ziel: die eigene Analyse der Partie, sonst ein neuer Eintrag im Analyse-Verlauf. */
  study: boolean;
}

/** „Raum beenden“: auswählen, was übernommen wird. Schließt mit der Auswahl, ohne = weiter im Raum. */
@Component({
  selector: 'app-room-end-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatCheckboxModule, MatDialogModule, TranslatePipe, SanPipe],
  template: `
    <h2 mat-dialog-title>{{ 'analysisRoom.end.title' | translate }}</h2>
    <mat-dialog-content>
      <p>{{ (!data.additions.length ? 'analysisRoom.end.nothing' : data.study ? 'analysisRoom.end.study' : 'analysisRoom.end.history') | translate }}
        {{ 'analysisRoom.end.stays' | translate }}</p>
      @for (a of data.additions; track a.id) {
        <mat-checkbox [checked]="!dropped().has(a.id)" (change)="toggle(a.id)">
          <b>{{ a.label ? (a.label | san:'text') : ('gameAnalysis.startPosition' | translate) }}</b>
          @if (a.by || a.text) {
            <small class="rh-dots">@if (a.by) { <span>{{ a.by }}</span> }@if (a.text) { <span>{{ a.text }}</span> }</small>
          }
        </mat-checkbox>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>{{ 'analysisRoom.end.stay' | translate }}</button>
      <button mat-flat-button type="button" class="end-confirm" (click)="finish()">
        {{ (picked().length ? 'analysisRoom.end.takeOver' : 'analysisRoom.end.button') | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    p { margin: 0 0 12px; color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; }
    mat-checkbox { display: block; padding: 4px 0; border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    b { display: block; }
    b, small { overflow-wrap: anywhere; }
    small { font-size: 0.8125rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class RoomEndDialogComponent {
  readonly data = inject<RoomEndDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<RoomEndDialogComponent, readonly RoomAddition[]>>(MatDialogRef);
  protected readonly dropped = signal<ReadonlySet<string>>(new Set());

  picked(): RoomAddition[] { return this.data.additions.filter(a => !this.dropped().has(a.id)); }

  toggle(id: string): void {
    this.dropped.update(s => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  }

  finish(): void { this.ref.close(this.picked()); }
}
