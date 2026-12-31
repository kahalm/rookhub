import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../../core/auth.service';
import { apiErrorText } from '../../../core/api-error';
import { toDto } from '../analysis-tree';
import { uciPath } from './analysis-room-state';
import { AnalysisRoomService } from './analysis-room.service';
import { RoomLaunch, seedFromLaunch } from './room-launch';
import { rememberRoomSettings, rulesRequest, storedRoomSettings } from './room-rules';
import { RoomRulesFormComponent } from './room-rules-form.component';

/** Höchstlänge des Raumnamens (wie der Server). */
export const ROOM_TITLE_MAX = 120;

/**
 * „Gemeinsam analysieren“ — Raum eröffnen (1.103.0): ein Feld „Name des Raums“, vom Einstieg vorbelegt („Weiß – Schwarz,
 * Datum“, Buch + Kapitel …) und änderbar, darunter die Regeln ({@link RoomRulesFormComponent}), dann „Raum eröffnen“. Legt den Raum an (ganzer Baum, Stelle
 * des Erstellers) und schließt mit der Raum-Kennung; der Aufrufer führt hinein. Fehler bleiben im Dialog stehen.
 */
@Component({
  selector: 'app-room-create-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule,
    TranslatePipe, RoomRulesFormComponent],
  template: `
    <h2 mat-dialog-title>{{ 'analysisRoom.title' | translate }}</h2>
    <form (ngSubmit)="create()">
      <mat-dialog-content class="body">
        <mat-form-field appearance="outline" class="title-field">
          <mat-label>{{ 'analysisRoom.titleLabel' | translate }}</mat-label>
          <input matInput name="roomTitle" [(ngModel)]="title" [maxlength]="max" autocomplete="off" cdkFocusInitial>
          <mat-hint align="end">{{ title.length }} / {{ max }}</mat-hint>
        </mat-form-field>
        <p class="hint">{{ 'analysisRoom.create.hint' | translate }}</p>
        <app-room-rules-form class="rules" [(settings)]="settings" />
        @if (error(); as e) { <p class="error" role="alert">{{ e }}</p> }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" [mat-dialog-close]="null">{{ 'common.cancel' | translate }}</button>
        <button mat-flat-button color="primary" type="submit" class="create-btn" [disabled]="busy()">
          @if (busy()) { <mat-spinner diameter="18" /> } @else { <mat-icon>groups</mat-icon> }
          {{ (busy() ? 'analysisRoom.creating' : 'analysisRoom.create.submit') | translate }}
        </button>
      </mat-dialog-actions>
    </form>
  `,
  styles: [`
    .body { display: flex; flex-direction: column; min-width: min(360px, 78vw); padding-top: 8px; }
    .title-field { width: 100%; }
    .rules { margin-top: 16px; }
    .hint { margin: 4px 0 0; color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; max-width: 46ch; }
    .error { margin: 8px 0 0; color: var(--rh-error); }
    .create-btn mat-spinner { display: inline-block; margin-right: 8px; vertical-align: middle; }
  `],
})
export class RoomCreateDialogComponent {
  readonly data = inject<RoomLaunch>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<RoomCreateDialogComponent, { token: string } | null>>(MatDialogRef);
  private readonly rooms = inject(AnalysisRoomService);
  private readonly auth = inject(AuthService);
  private readonly translate = inject(TranslateService);
  readonly max = ROOM_TITLE_MAX;
  title = (this.data.title ?? '').slice(0, ROOM_TITLE_MAX);
  readonly settings = signal(storedRoomSettings());
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  create(): void {
    if (this.busy()) return;
    const seed = seedFromLaunch(this.data);
    if (!seed) { this.error.set(this.translate.instant('analysisRoom.create.unreadable')); return; }
    this.busy.set(true);
    this.error.set(null);
    const name = this.auth.isLoggedIn ? null : (this.rooms.guestName() || null);
    this.rooms.create(seed.root.fen, toDto(seed.root).tree, uciPath(seed.current), name, this.title,
      { ...rulesRequest(this.settings()), study: !!this.data.study }).subscribe({
      next: room => {
        rememberRoomSettings(this.settings());
        if (room.editKey) this.rooms.rememberKey(room.token, room.editKey);
        this.ref.close({ token: room.token });
      },
      error: err => {
        this.busy.set(false);
        this.error.set(apiErrorText(err, this.translate, 'analysisRoom.createFailed'));
      },
    });
  }
}
