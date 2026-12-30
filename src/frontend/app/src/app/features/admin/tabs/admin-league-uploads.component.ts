import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { formatBytes } from '../../../shared/format/bytes';
import { leagueHubUrl } from '../../../core/partner-site';

/** Ein LeagueHub-Stapel-Upload (`GET /api/admin/league-uploads`). */
export interface LeagueUploadBatch {
  id: number; createdAt: string; finishedAt: string | null; user: string | null; viaShare: boolean; files: number; bytes: number;
  comment: string | null;
  /** Der Verein, für den hochgeladen wurde (LeagueHub mit mehreren Vereinen, 0.698.0). */
  clubId?: number; club?: string | null;
  /** Dateiname des ZIP ohne „.zip": Absender + Tag, bei mehreren am Tag mit Nummer (0.901.0). */
  downloadName?: string;
  /** Zuletzt direkt eingelesen (0.901.0) und die Einlesungen, die daraus entstanden sind. */
  readQueuedAt?: string | null; readScanIds?: number[] | null;
  /** Als erledigt markiert (Wunsch 2026-11-08), `null` = offen. */
  doneAt?: string | null;
}

/** Wie die Bilder eines Stapels zu Einlesungen werden: alle = eine Partie (Seiten in Reihenfolge) oder jedes einzeln. */
export type LeagueUploadReadMode = 'one' | 'each';

/** Höchstens so viele Seiten hat eine Einlesung (`ScoresheetScanService.MaxPages`). */
export const READ_MAX_PAGES = 3;

/** Adresse einer Einlesung in LeagueHub: rookhub.org und rookhub(-dev).… → leaguehub(-dev).…, sonst (lokal) dieselbe Herkunft. */
export function leagueHubScanUrl(scanId: number, origin: string = window.location.origin): string {
  const { hostname, protocol } = new URL(origin);
  return `${leagueHubUrl(hostname, protocol) ?? origin}/verein/formular/${scanId}`;
}

/**
 * Admin-Tab „Uploads" (0.651.0): Formular-Bilder, die über den LeagueHub-Stapel-Upload nur abgelegt wurden — als ZIP
 * holen (über HttpClient, damit die Anmeldung mitgeht) und danach löschen. Dorthin führen die Admin-Nachricht und die Glocke.
 */
@Component({
  selector: 'app-admin-league-uploads',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, MatButtonModule, MatIconModule, MatMenuModule, TranslatePipe, LoadErrorComponent, HelpHintComponent],
  template: `
    <div class="uploads">
      <!-- d12-rk-admin-uploads-ohne-titel: Kopf + EIN Satz wie Menü/Nachrichten/Rollen (DESIGN 5.1/2.9), der Rest hinter dem ?. -->
      <h2>{{ 'admin.uploads.title' | translate }}</h2>
      <p class="intro">{{ 'admin.uploads.intro' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'admin.uploads.introHelp' | translate" /></span></p>
      @if (error()) {
        <app-load-error (retry)="load()" />
      } @else if (rows(); as list) {
        @if (!list.length) {
          <p class="empty-state">{{ 'admin.uploads.empty' | translate }}</p>
        } @else {
          <table class="tbl">
            <thead><tr>
              <th>#</th><th>{{ 'admin.uploads.when' | translate }}</th><th>{{ 'admin.uploads.who' | translate }}</th>
              <th class="num">{{ 'admin.uploads.files' | translate }}</th><th class="num">{{ 'admin.uploads.size' | translate }}</th>
              <th>{{ 'admin.uploads.comment' | translate }}</th><th></th>
            </tr></thead>
            <tbody>
              @for (b of list; track b.id) {
                <tr [class.done]="!!b.doneAt">
                  <td>{{ b.id }}</td>
                  <td>{{ b.createdAt | date:'mediumDate' }}, {{ b.createdAt | date:'shortTime' }}@if (!b.finishedAt) { <span class="muted"> · {{ 'admin.uploads.open' | translate }}</span> }
                    @if (b.readQueuedAt) {
                      <div class="read-mark">{{ 'admin.uploads.readMark' | translate:{ when: (b.readQueuedAt | date:'short') } }}
                        @for (sid of b.readScanIds ?? []; track sid; let last = $last) {
                          <a [href]="scanUrl(sid)" target="_blank" rel="noopener">#{{ sid }}</a>@if (!last) {, }
                        }
                      </div>
                    }
                    @if (b.doneAt) { <div class="done-mark">✓ {{ 'admin.uploads.doneMark' | translate:{ when: (b.doneAt | date:'short') } }}</div> }
                  </td>
                  <td>{{ b.viaShare ? ('admin.uploads.viaShare' | translate) : b.user }}@if (b.club) { <span class="muted club"> · {{ b.club }}</span> }</td>
                  <td class="num">{{ b.files }}</td>
                  <td class="num">{{ mb(b.bytes) }}</td>
                  <td class="comment">{{ b.comment }}</td>
                  <td class="acts">
                    <button mat-stroked-button type="button" [disabled]="busy() === b.id || !b.files || !b.finishedAt"
                      [matMenuTriggerFor]="readMenu" [matMenuTriggerData]="{ b: b }">
                      <mat-icon>document_scanner</mat-icon> {{ 'admin.uploads.read' | translate }}</button>
                    <button mat-stroked-button type="button" [disabled]="busy() === b.id || !b.files" (click)="download(b)">
                      <mat-icon>download</mat-icon> {{ 'admin.uploads.download' | translate }}</button>
                    <button mat-stroked-button type="button" class="done-btn" [disabled]="busy() === b.id" (click)="toggleDone(b)">
                      <mat-icon>{{ b.doneAt ? 'undo' : 'task_alt' }}</mat-icon> {{ (b.doneAt ? 'admin.uploads.reopen' : 'admin.uploads.done') | translate }}</button>
                    <button mat-button type="button" color="warn" [disabled]="busy() === b.id" (click)="remove(b)">
                      {{ 'common.delete' | translate }}</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
          <mat-menu #readMenu="matMenu">
            <ng-template matMenuContent let-b="b">
              <button mat-menu-item type="button" [disabled]="b.files > maxPages" (click)="read(b, 'one')">
                <span class="mode">{{ 'admin.uploads.readOne' | translate }}</span>
                @if (b.files > maxPages) { <span class="why">{{ 'admin.uploads.readOneTooMany' | translate:{ max: maxPages } }}</span> }
              </button>
              <button mat-menu-item type="button" (click)="read(b, 'each')">
                <span class="mode">{{ 'admin.uploads.readEach' | translate:{ count: b.files } }}</span>
              </button>
            </ng-template>
          </mat-menu>
        }
      }
    </div>
  `,
  styles: [`
    .uploads { padding: 16px 0; }
    .intro { color: var(--mat-sys-on-surface-variant, #666); }
    .tbl { width: 100%; border-collapse: collapse; }
    .tbl th, .tbl td { text-align: left; padding: 6px 8px; border-bottom: 1px solid rgba(128,128,128,.25); vertical-align: middle; }
    .tbl .num { text-align: right; white-space: nowrap; }
    .comment { max-width: 32ch; overflow-wrap: anywhere; }
    .acts { white-space: nowrap; }
    .muted { opacity: .7; }
    .acts button + button { margin-left: 4px; }
    .read-mark, .done-mark { font-size: .85em; color: var(--mat-sys-on-surface-variant); }
    /* Erledigt: gedämpft, aber lesbar und wieder zu öffnen */
    tr.done td:not(.acts) { opacity: .55; }
    .why { display: block; font-size: .8em; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class AdminLeagueUploadsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly translate = inject(TranslateService);
  private readonly snack = inject(SnackbarService);
  private readonly confirm = inject(ConfirmService);

  readonly rows = signal<LeagueUploadBatch[] | null>(null);
  readonly error = signal(false);
  readonly busy = signal<number | null>(null);
  readonly maxPages = READ_MAX_PAGES;

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.error.set(false);
    try {
      this.rows.set(await firstValueFrom(this.http.get<LeagueUploadBatch[]>('/api/admin/league-uploads')));
    } catch {
      this.error.set(true);
    }
  }

  mb(bytes: number): string {
    return formatBytes(bytes, this.translate.getCurrentLang());
  }

  async download(b: LeagueUploadBatch): Promise<void> {
    this.busy.set(b.id);
    try {
      const blob = await firstValueFrom(this.http.get(`/api/admin/league-uploads/${b.id}/zip`, { responseType: 'blob' }));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${b.downloadName || b.id}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      this.snack.warn(this.translate.instant('admin.uploads.downloadError'));
    } finally {
      this.busy.set(null);
    }
  }

  scanUrl(scanId: number): string {
    return leagueHubScanUrl(scanId);
  }

  /**
   * Stapel direkt einlesen (0.901.0): der Server legt aus den Bildern wartende Liga-Einlesungen an, die der Leser von
   * selbst abholt — kein Herunterladen und neu Hochladen. Schon eingereiht (409) → eigene Rückfrage, dann mit `force`.
   */
  async read(b: LeagueUploadBatch, mode: LeagueUploadReadMode): Promise<void> {
    const key = mode === 'one' ? 'admin.uploads.readConfirmOne' : 'admin.uploads.readConfirmEach';
    const label = { confirm: this.translate.instant('admin.uploads.read') };
    if (!await firstValueFrom(this.confirm.ask(key, { id: b.id, count: b.files }, label))) return;
    this.busy.set(b.id);
    try {
      let res: { scanIds: number[]; skipped: number; queuedAt: string };
      try {
        res = await firstValueFrom(this.http.post<typeof res>(`/api/admin/league-uploads/${b.id}/read`, { mode }));
      } catch (e) {
        if (!(e instanceof HttpErrorResponse) || e.status !== 409) throw e;
        const prev: number[] = e.error?.scanIds ?? [];
        const when = e.error?.queuedAt ? new Date(e.error.queuedAt).toLocaleString(this.translate.currentLang() || undefined) : '';
        if (!await firstValueFrom(this.confirm.ask('admin.uploads.readAgain',
          { id: b.id, when, ids: prev.map(i => '#' + i).join(', ') }, label))) return;
        res = await firstValueFrom(this.http.post<typeof res>(`/api/admin/league-uploads/${b.id}/read`, { mode, force: true }));
      }
      this.rows.update(r => (r ?? []).map(x => x.id !== b.id ? x
        : { ...x, readQueuedAt: res.queuedAt, readScanIds: [...(x.readScanIds ?? []), ...res.scanIds] }));
      const ids = res.scanIds.map(i => '#' + i).join(', ');
      let msg = this.translate.instant(
        res.scanIds.length === 1 ? 'admin.uploads.readQueuedOne' : 'admin.uploads.readQueued', { count: res.scanIds.length, ids });
      if (res.skipped) msg += ' ' + this.translate.instant(
        res.skipped === 1 ? 'admin.uploads.readSkippedOne' : 'admin.uploads.readSkipped', { count: res.skipped });
      this.snack.success(msg, { duration: 8000 });
    } catch (e) {
      const reason = e instanceof HttpErrorResponse ? e.error?.reason : null;
      const known = ['tooManyPages', 'unsupportedImage', 'notFinished'];
      this.snack.warn(this.translate.instant(known.includes(reason) ? `admin.uploads.readErrors.${reason}` : 'admin.uploads.readErrors.failed'));
    } finally {
      this.busy.set(null);
    }
  }

  /** Als erledigt markieren bzw. wieder öffnen (Wunsch 2026-11-08) — ohne Rückfrage, es lässt sich ja zurücknehmen. */
  async toggleDone(b: LeagueUploadBatch): Promise<void> {
    this.busy.set(b.id);
    try {
      const res = await firstValueFrom(this.http.put<{ doneAt: string | null }>(`/api/admin/league-uploads/${b.id}/done`, { done: !b.doneAt }));
      this.rows.update(r => (r ?? []).map(x => x.id === b.id ? { ...x, doneAt: res.doneAt } : x));
    } catch {
      this.snack.warn(this.translate.instant('common.error'));
    } finally {
      this.busy.set(null);
    }
  }

  async remove(b: LeagueUploadBatch): Promise<void> {
    if (!await firstValueFrom(this.confirm.ask('admin.uploads.deleteConfirm', { id: b.id, count: b.files }))) return;
    this.busy.set(b.id);
    try {
      await firstValueFrom(this.http.delete(`/api/admin/league-uploads/${b.id}`));
      this.rows.update(r => (r ?? []).filter(x => x.id !== b.id));
      this.snack.success(this.translate.instant('admin.uploads.deleted'));
    } catch {
      this.snack.warn(this.translate.instant('admin.uploads.downloadError'));
    } finally {
      this.busy.set(null);
    }
  }
}
