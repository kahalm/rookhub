import { Component, ChangeDetectionStrategy, Injectable, InjectionToken, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MatDialog, MatDialogModule, MatDialogRef, MAT_DIALOG_DATA,
} from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { OverlayContainer } from '@angular/cdk/overlay';
import { finalize, map, Observable } from 'rxjs';

/** Was die Rückfrage zeigt. `message` ist bereits übersetzter Text. */
export interface ConfirmData {
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Es geht nichts verloren (Sprung in der Partie): Bestätigen in der normalen statt der Gefahrfarbe. */
  harmless?: boolean;
}

/**
 * Feste Knopf-Beschriftungen für Oberflächen ohne Sprachwahl. LeagueHub und ClubHub sind deutsch und
 * stellen keine Sprache ein — ohne diese Vorgabe stünde unter der deutschen Frage „Cancel“/„OK“ aus der
 * englischen Rückfall-Übersetzung. RookHub selbst gibt nichts vor und übersetzt `common.cancel`/`common.ok`.
 */
export const CONFIRM_LABELS = new InjectionToken<{ confirm: string; cancel: string }>('CONFIRM_LABELS');

/**
 * Rückfrage als Material-Dialog statt `window.confirm`.
 *
 * <p><b>Warum nicht das eingebaute confirm:</b> im VOLLBILD rendert der Browser nur den Teilbaum des
 * Vollbild-Elements, und die native Rückfrage kam dahinter zu liegen — sichtbar war nichts, die
 * Seite reagierte aber nicht mehr (gemeldet 2026-09-20 an „Teil löschen"). Ein CDK-Overlay hängt
 * der <c>FullscreenOverlayService</c> ins Vollbild-Element um, es liegt also immer oben.</p>
 *
 * <p>Dazu (Codereview W5 F8-005): eine native Rückfrage lässt sich im Browser für die Seite
 * abschalten („keine weiteren Dialoge“) und liefert danach still `false` — Löschen tat dann nichts —,
 * und ihre Knöpfe stehen in der Browsersprache statt in der App-Sprache. Deshalb läuft JEDE Rückfrage
 * der Oberflächen hierüber; ein Quellscan-Test (<c>NativeConfirmGuardTests</c>) hält das fest.</p>
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-confirm-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, TranslatePipe],
  template: `
    <div mat-dialog-content class="confirm-text">{{ data.message }}</div>
    <div mat-dialog-actions align="end">
      <button mat-button [mat-dialog-close]="false">
        {{ data.cancelLabel || ('common.cancel' | translate) }}
      </button>
      <button mat-flat-button [color]="data.harmless ? 'primary' : 'warn'" [mat-dialog-close]="true" cdkFocusInitial>
        {{ data.confirmLabel || ('common.ok' | translate) }}
      </button>
    </div>
  `,
  styles: [`
    .confirm-text { white-space: pre-line; padding-top: 1rem; }
  `],
})
export class ConfirmDialogComponent {
  readonly data = inject<ConfirmData>(MAT_DIALOG_DATA);
  readonly ref = inject<MatDialogRef<ConfirmDialogComponent, boolean>>(MatDialogRef);
}

/**
 * Ist `key` der i18n-Schlüssel einer Lösch-Rückfrage? Letztes Segment beginnt mit `delete` und endet auf `Confirm`
 * (bzw. `ConfirmOne`): `games.deleteConfirm`, `courses.detail.deleteLineConfirm`, `admin.books.deleteConfirmOne`.
 * Bereits übersetzte Texte (Leerzeichen) und andere Rückfragen fallen nicht darunter.
 */
export function isDeleteConfirmKey(key: string): boolean {
  return /^[\w.]*(?:^|\.)delete\w*Confirm(?:One)?$/.test(key);
}

/** Der oberste offene MODALE `<dialog>` (mit `showModal()` geöffnet), sonst `null`. */
export function topModalDialog(doc: Document = document): HTMLDialogElement | null {
  const open = Array.from(doc.querySelectorAll('dialog[open]')) as HTMLDialogElement[];
  for (let i = open.length - 1; i >= 0; i--) {
    try { if (open[i].matches(':modal')) return open[i]; } catch { /* Browser ohne :modal */ }
  }
  return null;
}

/**
 * Eine Zeile Rückfrage: `ask('…')` liefert genau ein `true`/`false`.
 *
 * <p><b>Aus einem modalen `&lt;dialog&gt;` heraus</b> (0.659.1, gemeldet 2026-10-05: auf LeagueHubs Spielerkarte „Konto
 * entfernen" lag die Rückfrage unklickbar hinter der Karte): ein mit `showModal()` geöffneter Dialog macht ALLES außerhalb
 * inert — auch den Overlay-Container am `&lt;body&gt;`. Für die Dauer der Rückfrage hängt der Container deshalb IN den
 * obersten modalen Dialog und danach zurück; Esc schließt in der Zeit nur die Rückfrage, nicht den Dialog dahinter.</p>
 */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private dialog = inject(MatDialog);
  private translate = inject(TranslateService);
  private labels = inject(CONFIRM_LABELS, { optional: true });
  private overlays = inject(OverlayContainer);

  /** `messageKey` ist ein i18n-Schlüssel; ein bereits übersetzter Text geht genauso durch. `labels`: eigene Knopftexte
   *  (z. B. „Ersetzen"), sonst die der Oberfläche. Lösch-Rückfragen (Schlüssel `….delete…Confirm`) benennen die
   *  Handlung von selbst mit „Löschen“ statt „OK“ (b1-rk-games-loeschen-ok, DESIGN 5.6). */
  ask(messageKey: string, params?: Record<string, unknown>, labels?: { confirm?: string; cancel?: string; harmless?: boolean }): Observable<boolean> {
    const data: ConfirmData = {
      message: this.translate.instant(messageKey, params),
      confirmLabel: labels?.confirm
        ?? (isDeleteConfirmKey(messageKey) ? this.translate.instant('common.delete') : undefined)
        ?? this.labels?.confirm,
      cancelLabel: labels?.cancel ?? this.labels?.cancel,
      ...(labels?.harmless ? { harmless: true } : {}),
    };
    const restore = this.intoModalDialog();
    return this.dialog.open(ConfirmDialogComponent, { data, width: '440px', maxWidth: '94vw' })
      .afterClosed()
      .pipe(map(result => result === true), finalize(restore));
  }

  /** Overlay-Container in den obersten modalen Dialog hängen → Funktion, die ihn zurückholt (no-op ohne Dialog). */
  private intoModalDialog(): () => void {
    const host = topModalDialog();
    if (!host) return () => {};
    let container: HTMLElement;
    try { container = this.overlays.getContainerElement(); } catch { return () => {}; }
    const prev = container.parentElement;
    if (prev === host) return () => {};
    host.appendChild(container);
    const keepOpen = (e: Event) => e.preventDefault();   // Esc: native „cancel" des Dialogs dahinter unterdrücken
    host.addEventListener('cancel', keepOpen);
    return () => {
      host.removeEventListener('cancel', keepOpen);
      if (container.parentElement === host) (prev?.isConnected ? prev : document.body).appendChild(container);
    };
  }
}
