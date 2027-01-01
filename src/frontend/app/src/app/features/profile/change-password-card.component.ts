import { Component, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { apiErrorCodeText } from '../../core/api-error';
import { SnackbarService } from '../../core/snackbar.service';
import { AuthService } from '../../core/auth.service';
import { PasswordToggleComponent } from '../../shared/password-toggle/password-toggle.component';
import { PASSWORD_MIN_LENGTH } from '../auth/register.component';

/**
 * Karte „Passwort ändern". Aus <c>ProfileComponent</c> ausgegliedert; self-contained —
 * ruft <see cref="AuthService.changePassword"/> und behandelt Validierung/Snackbars selbst.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-change-password-card',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatFormFieldModule, MatInputModule,
    MatButtonModule, MatIconModule, PasswordToggleComponent, TranslatePipe,
  ],
  template: `
    <div class="changepwd-section">
      <h4>{{ 'profile.changePwd.title' | translate }}</h4>
      @if (!showChangePwd) {
        <button mat-stroked-button type="button" (click)="showChangePwd = true">
          <mat-icon>lock</mat-icon> {{ 'profile.changePwd.button' | translate }}
        </button>
      } @else {
        <div class="changepwd-form">
          <mat-form-field appearance="outline">
            <mat-label>{{ 'profile.changePwd.current' | translate }}</mat-label>
            <input matInput [type]="currentEye.type()" [(ngModel)]="changePwdCurrent" name="cpwdCurrent" autocomplete="current-password">
            <app-password-toggle matSuffix #currentEye />
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="new-pwd">
            <mat-label>{{ 'profile.changePwd.new' | translate }}</mat-label>
            <input matInput [type]="newEye.type()" [(ngModel)]="changePwdNew" name="cpwdNew" autocomplete="new-password">
            <app-password-toggle matSuffix #newEye />
            <mat-hint>{{ 'auth.reset.passwordHint' | translate:{ min: passwordMin } }}</mat-hint>
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>{{ 'profile.changePwd.confirm' | translate }}</mat-label>
            <input matInput [type]="confirmEye.type()" [(ngModel)]="changePwdConfirm" name="cpwdConfirm" autocomplete="new-password">
            <app-password-toggle matSuffix #confirmEye />
          </mat-form-field>
          <div class="changepwd-actions">
            <button mat-button type="button" (click)="cancelChangePwd()">{{ 'common.cancel' | translate }}</button>
            <button mat-flat-button color="primary" type="button" (click)="changePassword()"
              [disabled]="!!blockedReason || changingPwd">
              {{ changingPwd ? ('profile.changePwd.saving' | translate) : ('profile.changePwd.save' | translate) }}
            </button>
          </div>
          @if (blockedReason; as why) {
            <p class="changepwd-why">{{ why | translate:{ min: passwordMin } }}</p>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    mat-form-field { width: 100%; }
    .changepwd-section h4 { margin: 0 0 0.5rem; color: var(--rh-accent); }
    .changepwd-form { display: flex; flex-direction: column; gap: 0.25rem; max-width: 360px; }
    .changepwd-actions { display: flex; gap: 8px; justify-content: flex-start; }
    .new-pwd { margin-bottom: 1rem; }
    .changepwd-why { margin: 0; text-align: start; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
  `]
})
export class ChangePasswordCardComponent {
  showChangePwd = false;
  changePwdCurrent = '';
  changePwdNew = '';
  changePwdConfirm = '';
  changingPwd = false;
  readonly passwordMin = PASSWORD_MIN_LENGTH;

  /** Warum „Passwort ändern“ gesperrt ist (Schlüssel, Platzhalter `min`) — steht sichtbar unter dem Knopf (DESIGN 5.4). */
  get blockedReason(): string | null {
    if (!this.changePwdCurrent || !this.changePwdNew || !this.changePwdConfirm) return 'profile.changePwd.needsAll';
    if (this.changePwdNew.length < this.passwordMin) return 'auth.reset.passwordHint';
    return this.changePwdNew !== this.changePwdConfirm ? 'profile.changePwd.mismatch' : null;
  }

  constructor(
    private auth: AuthService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
  ) {}

  cancelChangePwd(): void {
    this.showChangePwd = false;
    this.changePwdCurrent = '';
    this.changePwdNew = '';
    this.changePwdConfirm = '';
  }

  changePassword(): void {
    if (this.changingPwd) return;
    const reason = this.blockedReason;
    if (reason) {
      this.snackbar.info(this.translate.instant(reason, { min: this.passwordMin }));
      return;
    }
    this.changingPwd = true;
    this.auth.changePassword(this.changePwdCurrent, this.changePwdNew).subscribe({
      next: () => {
        this.changingPwd = false;
        this.cancelChangePwd();
        this.snackbar.success(this.translate.instant('profile.changePwd.done'));
      },
      error: (err) => {
        this.changingPwd = false;
        this.snackbar.info((err?.status === 429 && apiErrorCodeText(err, this.translate)) || this.translate.instant(
          err?.status === 401 ? 'profile.changePwd.wrongPassword' : 'profile.changePwd.failed'));
      }
    });
  }
}
