import { Component, Inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { copyText } from '../../shared/clipboard.util';

export interface ResetLinkDialogData {
  username: string;
  link: string;
  /** ISO-UTC; im Dialog lokal formatiert. */
  expiresAt: string;
  /** Hat das Konto eine E-Mail-Adresse? Dann ginge auch „Passwort vergessen“. */
  hasEmail: boolean;
}

/**
 * Zeigt den vom Admin erzeugten Reset-Link (UX-002 / P-2) zum Weitergeben: read-only Feld + Kopieren, Ablauf und
 * Einmaligkeit. Der Admin setzt und sieht kein Passwort. Kopier-Muster wie im Linien-Teilen-Dialog.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-reset-link-dialog',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule, MatDialogModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'admin.users.resetLink.title' | translate: { username: data.username } }}</h2>
    <mat-dialog-content>
      <div class="link-row">
        <input class="link-input" [value]="data.link" readonly (focus)="$any($event.target).select()"
               [attr.aria-label]="'admin.users.resetLink.title' | translate: { username: data.username }" />
        <button mat-stroked-button (click)="copyLink()">
          <mat-icon>content_copy</mat-icon>
          {{ 'common.copy' | translate }}
        </button>
      </div>
      <p class="hint">{{ 'admin.users.resetLink.validity' | translate: { date: (data.expiresAt | date:'mediumDate') + ', ' + (data.expiresAt | date:'shortTime') } }}</p>
      <p class="hint">{{ 'admin.users.resetLink.selfService' | translate }}</p>
      <p class="hint">{{ (data.hasEmail ? 'admin.users.resetLink.hasEmail' : 'admin.users.resetLink.noEmail') | translate }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.close' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    :host { display: block; max-width: 520px; }
    .link-row { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
    .link-input {
      flex: 1 1 16rem; min-width: 0; padding: 0.5rem; border-radius: 4px; font-size: 0.85rem; color: inherit;
      border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
      background: var(--mat-sys-surface-container); text-overflow: ellipsis;
    }
    .hint { font-size: 0.875rem; margin: 0.75rem 0 0; color: var(--mat-sys-on-surface-variant); }
  `]
})
export class ResetLinkDialogComponent {
  constructor(
    @Inject(MAT_DIALOG_DATA) public data: ResetLinkDialogData,
    private snackbar: SnackbarService,
    private translate: TranslateService,
  ) {}

  /** Synchron im Klick, reiner Text, kein execCommand-Ersatz (`shared/clipboard.util.ts`). */
  copyLink(): void {
    void copyText(this.data.link).then(ok => this.snackbar.copy(
      this.translate.instant(ok ? 'admin.users.resetLink.copied' : 'admin.users.resetLink.copyFailed')));
  }
}
