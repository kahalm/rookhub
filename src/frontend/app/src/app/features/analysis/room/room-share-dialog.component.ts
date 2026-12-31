import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { QrCodeComponent } from '../../../shared/qr-code/qr-code.component';
import { SnackbarService } from '../../../core/snackbar.service';
import { copyText } from '../../../shared/clipboard.util';
import { publicOrigin } from '../../../core/partner-site';

/** Daten des Dialogs: Raum-Kennung und — nur für Bearbeiter — der Schlüssel. */
export interface RoomShareData {
  token: string;
  editKey: string | null;
  /** Darf der Nutzer den Raum bearbeiten? Ohne `editKey` (anderes Gerät) erklärt der Dialog, warum der Link zum Mitmachen fehlt. */
  canEdit?: boolean;
  /** Gerade angelegt (vom Analysebrett): „Raum öffnen“ als Hauptknopf. */
  created?: boolean;
  /** Name des Raums (1.103.0), steht unter dem Titel. */
  title?: string | null;
}

/** Link zum Raum: mit Schlüssel (im Adress-Anker, geht nie an den Server) = mitmachen, ohne = zusehen. */
export function roomLink(origin: string, token: string, editKey: string | null): string {
  return `${origin}/analysis/room/${encodeURIComponent(token)}` + (editKey ? `#key=${encodeURIComponent(editKey)}` : '');
}

/**
 * „Gemeinsam analysieren“ — Link teilen: Wahl „Mitmachen“ (mit Bearbeitungsschlüssel) oder „Nur zusehen“, QR-Code, Feld mit
 * dem Link und Kopieren-Knopf. Zuschauer sehen nur den Link zum Zusehen.
 */
@Component({
  selector: 'app-room-share-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, MatDialogModule, TranslatePipe, QrCodeComponent],
  template: `
    <h2 mat-dialog-title>{{ 'analysisRoom.share.title' | translate }}</h2>
    <mat-dialog-content>
      @if (data.title) { <p class="room-name">{{ data.title }}</p> }
      @if (data.editKey) {
        <mat-button-toggle-group class="kind" [value]="edit() ? 'edit' : 'view'" (change)="edit.set($event.value === 'edit')"
                                 [attr.aria-label]="'analysisRoom.share.kind' | translate">
          <mat-button-toggle value="edit">{{ 'analysisRoom.share.edit' | translate }}</mat-button-toggle>
          <mat-button-toggle value="view">{{ 'analysisRoom.share.view' | translate }}</mat-button-toggle>
        </mat-button-toggle-group>
      }
      <p class="hint">{{ (edit() ? 'analysisRoom.share.editHint' : 'analysisRoom.share.viewHint') | translate }}</p>
      @if (data.canEdit && !data.editKey) { <p class="hint key-elsewhere">{{ 'analysisRoom.share.keyElsewhere' | translate }}</p> }
      <div class="qr"><app-qr-code [data]="url()" [width]="200" /></div>
      <div class="link-row">
        <input class="link-input" [value]="url()" readonly [attr.aria-label]="'analysisRoom.share.link' | translate" />
        @if (data.created) {
          <button mat-stroked-button type="button" class="copy-btn" (click)="copy()">
            <mat-icon>content_copy</mat-icon> {{ 'common.copy' | translate }}
          </button>
        } @else {
          <button mat-flat-button color="primary" type="button" class="copy-btn" (click)="copy()">
            <mat-icon>content_copy</mat-icon> {{ 'common.copy' | translate }}
          </button>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.close' | translate }}</button>
      @if (data.created) {
        <button mat-flat-button color="primary" type="button" class="open-btn" [mat-dialog-close]="'open'">
          <mat-icon>login</mat-icon> {{ 'analysisRoom.share.open' | translate }}
        </button>
      }
    </mat-dialog-actions>
  `,
  styles: [`
    .room-name { margin: 0 0 12px; font-weight: 600; overflow-wrap: anywhere; max-width: 40ch; }
    .kind { margin-bottom: 8px; }
    .hint { margin: 0 0 12px; color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; max-width: 40ch; }
    .qr { display: flex; justify-content: center; margin-bottom: 12px; }
    .link-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .link-input { flex: 1 1 200px; min-width: 0; padding: 8px; border: 1px solid var(--mat-sys-outline); border-radius: 4px;
      font-size: 0.85rem; background: var(--mat-sys-surface-container); color: inherit; text-overflow: ellipsis; }
  `],
})
export class RoomShareDialogComponent {
  readonly data = inject<RoomShareData>(MAT_DIALOG_DATA);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  readonly edit = signal(!!this.data.editKey);

  url(): string { return roomLink(publicOrigin(), this.data.token, this.edit() ? this.data.editKey : null); }

  /** Synchron im Klick, reiner Text, kein execCommand-Ersatz (`shared/clipboard.util.ts`). */
  copy(): void {
    void copyText(this.url()).then(ok => this.snackbar.copy(
      this.translate.instant(ok ? 'analysisRoom.share.copied' : 'puzzles.share.copyFailed')));
  }
}
