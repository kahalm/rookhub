import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import type { RoomParticipant } from './analysis-room.models';
import { RoomSettings } from './room-rules';
import { RoomRulesFormComponent } from './room-rules-form.component';

export interface RoomRulesDialogData {
  settings: RoomSettings;
  /** Andere im Raum, die die Leitung bekommen können. */
  people: readonly RoomParticipant[];
  leader: string | null;
  maySetPassOn: boolean;
}

export interface RoomRulesResult { settings: RoomSettings; person: string | null; }

/** „Regeln ändern“ im offenen Raum — gilt sofort für alle. */
@Component({
  selector: 'app-room-rules-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatDialogModule, TranslatePipe, RoomRulesFormComponent],
  template: `
    <h2 mat-dialog-title>{{ 'analysisRoom.rules.change' | translate }}</h2>
    <mat-dialog-content>
      <p>{{ 'analysisRoom.rules.changeHint' | translate }}</p>
      <app-room-rules-form [(settings)]="settings" [(person)]="person" [people]="data.people" [maySetPassOn]="data.maySetPassOn" />
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button type="button" class="apply-btn" [disabled]="incomplete()" (click)="apply()">{{ 'analysis.setup.apply' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`p { margin: 0 0 16px; color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; }`],
})
export class RoomRulesDialogComponent {
  protected readonly data = inject<RoomRulesDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<RoomRulesDialogComponent, RoomRulesResult>>(MatDialogRef);
  readonly settings = signal(this.data.settings);
  readonly person = signal(this.data.people.some(p => p.id === this.data.leader) ? this.data.leader : null);
  protected readonly incomplete = computed(() => this.settings().lead === 'person' && !this.person());

  apply(): void {
    const settings = this.settings();
    this.ref.close({ settings, person: settings.lead === 'person' ? this.person() : null });
  }
}
