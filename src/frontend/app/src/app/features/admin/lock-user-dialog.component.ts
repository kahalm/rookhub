import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { IsoDateFieldComponent } from '../../shared/date-field/iso-date-field.component';
import { defaultLockDay, lockEndFromDate, todayIso } from './lock-user.util';

export interface LockUserDialogData {
  username: string;
}

/** Ergebnis „Sperren“: Ende (ISO-UTC; `null` = unbefristet) und optionaler Grund. Abbrechen = `undefined`. */
export interface LockUserDialogResult {
  until: string | null;
  reason: string;
}

/**
 * „Sperren …“ in der Admin-Nutzerliste (Codereview P-4): bis einschließlich eines Tages oder unbefristet, optional mit
 * Grund (nur fürs Server-Protokoll). Der Dialog ist zugleich die Rückfrage. Zustand in Signalen.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-lock-user-dialog',
  standalone: true,
  imports: [MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule, IsoDateFieldComponent, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'admin.users.lock.title' | translate: { username: data.username } }}</h2>
    <mat-dialog-content>
      <p class="hint">{{ 'admin.users.lock.hint' | translate }}</p>
      <fieldset class="mode">
        <legend class="sr-only">{{ 'admin.users.lock.title' | translate: { username: data.username } }}</legend>
        <label class="opt">
          <input type="radio" name="lock-mode" value="until" [checked]="mode() === 'until'" (change)="mode.set('until')">
          {{ 'admin.users.lock.modeUntil' | translate }}
        </label>
        @if (mode() === 'until') {
          <app-iso-date-field class="date" [label]="'admin.users.lock.dateLabel' | translate" [min]="min" [value]="day()" (valueChange)="day.set($event)" />
        }
        <label class="opt">
          <input type="radio" name="lock-mode" value="indefinite" [checked]="mode() === 'indefinite'" (change)="mode.set('indefinite')">
          {{ 'admin.users.lock.modeIndefinite' | translate }}
        </label>
      </fieldset>
      <mat-form-field appearance="outline" subscriptSizing="dynamic" class="reason">
        <mat-label>{{ 'admin.users.lock.reasonLabel' | translate }}</mat-label>
        <textarea matInput rows="2" maxlength="200" [value]="reason()" (input)="reason.set($any($event.target).value)"></textarea>
        <mat-hint>{{ 'admin.users.lock.reasonHint' | translate }}</mat-hint>
      </mat-form-field>
      @if (invalid()) { <p class="error" role="alert">{{ 'admin.users.lock.invalidDate' | translate }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="warn" class="confirm" (click)="submit()">{{ 'admin.users.lock.confirm' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    :host { display: block; max-width: 460px; }
    .hint { margin: 0 0 0.75rem; font-size: 0.875rem; }
    .mode { border: 0; padding: 0; margin: 0 0 0.75rem; display: flex; flex-direction: column; gap: 0.25rem; }
    .opt { display: flex; align-items: center; gap: 0.5rem; min-height: 40px; cursor: pointer; }
    .date { margin: 0 0 0.5rem 1.75rem; }
    .reason { width: 100%; }
    .error { color: var(--rh-error, var(--mat-sys-error)); margin: 0.25rem 0 0; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  `],
})
export class LockUserDialogComponent {
  readonly data = inject<LockUserDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<LockUserDialogComponent, LockUserDialogResult>>(MatDialogRef);

  readonly min = todayIso();
  readonly mode = signal<'until' | 'indefinite'>('until');
  readonly day = signal(defaultLockDay());
  readonly reason = signal('');
  readonly invalid = signal(false);

  submit(): void {
    let until: string | null = null;
    if (this.mode() === 'until') {
      until = this.day() >= this.min ? lockEndFromDate(this.day()) : null;
      if (!until) { this.invalid.set(true); return; }
    }
    this.ref.close({ until, reason: this.reason().trim() });
  }
}
