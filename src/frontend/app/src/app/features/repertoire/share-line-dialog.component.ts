import { Component, Inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { QrCodeComponent } from '../../shared/qr-code/qr-code.component';
import { SnackbarService } from '../../core/snackbar.service';
import { copyText } from '../../shared/clipboard.util';
import { SanPipe } from '../../shared/chess/san.pipe';

/**
 * Zeigt den öffentlichen Nur-Ansehen-Link (<c>/l/{token}</c>) einer geteilten Repertoire-Linie:
 * QR-Code + kopierbare URL. Analog zum Puzzle-Teilen-Dialog.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-share-line-dialog',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule, MatDialogModule, TranslatePipe, SanPipe, QrCodeComponent],
  template: `
    <h2 class="dialog-title">{{ (data.chapter ? 'repertoire.shareLine.chapterTitle' : 'repertoire.shareLine.title') | translate }}</h2>
    @if (data.lineTitle) { <div class="line-name">{{ data.lineTitle | san:'text' }}</div> }
    <div class="qr-container">
      <app-qr-code [data]="data.url" [width]="220" />
    </div>
    <div class="link-row">
      <input class="link-input" [value]="data.url" readonly />
      <button mat-icon-button (click)="copyLink()" [attr.aria-label]="'common.copy' | translate">
        <mat-icon>content_copy</mat-icon>
      </button>
    </div>
    <p class="hint">{{ (data.chapter ? 'repertoire.shareLine.chapterHint' : 'repertoire.shareLine.hint') | translate }}</p>
    @if (data.expiresAt) {
      <p class="hint expires">{{ 'repertoire.shareLine.validUntil' | translate: { date: (data.expiresAt | date:'mediumDate') } }}</p>
    }
    <div class="dialog-actions">
      <span class="spacer"></span>
      <button mat-button mat-dialog-close>{{ 'common.close' | translate }}</button>
    </div>
  `,
  styles: [`
    :host { display: block; padding: 1.25rem; max-width: 340px; }
    .dialog-title { margin: 0 0 0.5rem; font-size: 1.2rem; }
    .line-name { text-align: center; margin-bottom: 0.75rem; font-weight: 500; opacity: 0.85; }
    .qr-container { display: flex; justify-content: center; margin-bottom: 1rem; }
    .link-row { display: flex; align-items: center; gap: 0.5rem; }
    .link-input {
      flex: 1; min-width: 0; padding: 0.5rem; border: 1px solid color-mix(in srgb, currentColor 20%, transparent); border-radius: 4px;
      font-size: 0.85rem; background: var(--mat-sys-surface-container); color: inherit; text-overflow: ellipsis;
    }
    .hint { font-size: 0.8rem; color: var(--mat-sys-on-surface-variant); margin: 0.75rem 0 0; }
    .hint.expires { margin-top: 0.25rem; }
    .dialog-actions { display: flex; align-items: center; margin-top: 1rem; }
    .dialog-actions .spacer { flex: 1; }
  `]
})
export class ShareLineDialogComponent {
  constructor(
    @Inject(MAT_DIALOG_DATA) public data: { url: string; lineTitle?: string; expiresAt?: string | null; chapter?: boolean },
    private snackbar: SnackbarService,
    private translate: TranslateService,
  ) {}

  /** Synchron im Klick, reiner Text, kein execCommand-Ersatz (`shared/clipboard.util.ts`). */
  copyLink(): void {
    void copyText(this.data.url).then(ok => this.snackbar.copy(
      this.translate.instant(ok ? 'puzzles.share.copied' : 'puzzles.share.copyFailed')));
  }
}
