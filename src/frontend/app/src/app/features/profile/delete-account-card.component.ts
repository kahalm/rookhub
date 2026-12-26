import { Component, ChangeDetectionStrategy, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RouterModule } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { apiErrorCodeText } from '../../core/api-error';
import { SnackbarService } from '../../core/snackbar.service';
import { AuthService } from '../../core/auth.service';
import { PasswordToggleComponent } from '../../shared/password-toggle/password-toggle.component';

/**
 * Karte „Konto löschen" (DSGVO). Aus <c>ProfileComponent</c> ausgegliedert; self-contained —
 * ruft <see cref="AuthService.deleteAccount"/> (dessen logout() navigiert bereits zu /login).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-delete-account-card',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatFormFieldModule, MatInputModule,
    MatButtonModule, MatIconModule, RouterModule, TranslatePipe, PasswordToggleComponent,
  ],
  template: `
    <div class="danger-section">
      <h4>{{ 'profile.delete.title' | translate }}</h4>
      <p class="danger-hint">{{ 'profile.delete.hint' | translate }}</p>
      @if (!showDelete) {
        <button mat-flat-button color="warn" type="button" class="danger-start" (click)="showDelete = true">
          <mat-icon>delete_forever</mat-icon> {{ 'profile.delete.button' | translate }}
        </button>
      } @else {
        <div class="danger-confirm">
          <p class="danger-warn">{{ 'profile.delete.warn' | translate }}</p>
          <mat-form-field appearance="outline">
            <mat-label>{{ 'profile.delete.password' | translate }}</mat-label>
            <input matInput [type]="pwEye.type()" [(ngModel)]="deletePassword" name="delPwd" autocomplete="current-password">
            <app-password-toggle matSuffix #pwEye />
          </mat-form-field>
          <div class="danger-actions">
            <button mat-button type="button" (click)="cancelDelete()">{{ 'common.cancel' | translate }}</button>
            <button mat-raised-button color="warn" type="button" (click)="deleteAccount()" [disabled]="!deletePassword || deleting">
              {{ deleting ? ('profile.delete.deleting' | translate) : ('profile.delete.confirm' | translate) }}
            </button>
          </div>
        </div>
      }
      <p class="danger-link"><a routerLink="/account-deletion">{{ 'profile.delete.moreInfo' | translate }}</a></p>
    </div>
  `,
  styles: [`
    mat-form-field { width: 100%; }
    .danger-section h4 { margin: 0 0 0.25rem; color: var(--rh-error); }
    .danger-hint { color: color-mix(in srgb, var(--rh-ink) 70%, transparent); font-size: 0.85rem; margin: 0 0 0.5rem; }
    .danger-warn { color: var(--rh-error); font-size: 0.9rem; }
    /* d12-rk-profil-konto-loeschen-schmal: der Block nutzt die Kartenbreite (Text höchstens 75ch), nur das Feld bleibt
       so schmal wie sein Inhalt (DESIGN 5.8); die Knopfzeile fluchtet links wie die übrigen Profil-Aktionen. */
    .danger-confirm { display: flex; flex-direction: column; gap: 0.25rem; max-width: 75ch; }
    .danger-confirm mat-form-field { max-width: 360px; }
    .danger-actions { display: flex; gap: 8px; justify-content: flex-start; }
    .danger-link { margin: 0.75rem 0 0; font-size: 0.85rem; }
    .danger-link a { color: var(--rh-accent); }
  `]
})
export class DeleteAccountCardComponent {
  showDelete = false;
  /** Gleich aufgeklappt (Profil mit `?section=delete`, vom Knopf auf /account-deletion — Codereview UX-023). */
  @Input() set open(value: boolean) { if (value) this.showDelete = true; }
  deletePassword = '';
  deleting = false;

  constructor(
    private auth: AuthService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
  ) {}

  cancelDelete(): void {
    this.showDelete = false;
    this.deletePassword = '';
  }

  deleteAccount(): void {
    if (!this.deletePassword || this.deleting) return;
    this.deleting = true;
    this.auth.deleteAccount(this.deletePassword).subscribe({
      next: () => {
        // logout() in deleteAccount navigiert bereits zu /login
        this.snackbar.success(this.translate.instant('profile.delete.done'));
      },
      error: (err) => {
        this.deleting = false;
        // 409 (Haus-Konto) und 429 (Versuchssperre) nennen ihren Grund über den Fehlercode.
        this.snackbar.info(apiErrorCodeText(err, this.translate) ?? this.translate.instant(
          err?.status === 401 ? 'profile.delete.wrongPassword' : 'profile.delete.failed'));
      }
    });
  }
}
