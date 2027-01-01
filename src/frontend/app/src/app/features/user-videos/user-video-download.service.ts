import { Injectable, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';
import { filter, switchMap } from 'rxjs';
import { apiErrorText } from '../../core/api-error';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { UserVideoListItem, UserVideosService } from './user-videos.service';
import { formatBytes } from './user-videos.util';

export type UserVideoDownloadKind = 'video' | 'subtitles' | 'transcript';

/**
 * Herunterladen gesicherter Videos (1.182.0): je Video mp4, Untertitel (.vtt) und Transkript (.txt) als Anhang mit
 * sprechendem Namen (der Server setzt Content-Disposition). „Alle herunterladen“ löst nacheinander EINZEL-Downloads aus
 * statt eines ZIPs: ein Kurs hat schnell viele GB, Einzeldateien lassen sich fortsetzen und brauchen auf dem Server weder
 * Platz noch Rechenzeit.
 */
@Injectable({ providedIn: 'root' })
export class UserVideoDownloadService {
  private readonly svc = inject(UserVideosService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly confirm = inject(ConfirmService);
  private readonly document = inject(DOCUMENT);

  /** Abstand zwischen zwei Downloads — Browser verwerfen sonst schnell hintereinander ausgelöste. */
  gapMs = 1500;

  download(v: UserVideoListItem, kind: UserVideoDownloadKind): void {
    this.svc.accessToken().subscribe({
      next: t => this.trigger(this.url(v.id, kind, t)),
      error: err => this.snackbar.warn(apiErrorText(err, this.translate, 'userVideos.download.failed')),
    });
  }

  /** Alle Videos (nach Rückfrage mit Anzahl und Größe) nacheinander als Einzel-Downloads. */
  downloadAll(videos: readonly UserVideoListItem[]): void {
    const list = [...videos];
    if (list.length === 0) return;
    const size = formatBytes(list.reduce((n, v) => n + (v.sizeBytes ?? 0), 0), this.translate.getCurrentLang?.() || null);
    this.confirm.ask('userVideos.download.allConfirm', { count: list.length, size },
      { confirm: this.translate.instant('userVideos.download.all'), harmless: true }).pipe(
      filter(ok => ok),
      switchMap(() => this.svc.accessToken()),
    ).subscribe({
      next: t => {
        list.forEach((v, i) => {
          if (i === 0) this.trigger(this.svc.downloadUrl(v.id, t));
          else setTimeout(() => this.trigger(this.svc.downloadUrl(v.id, t)), i * this.gapMs);
        });
        this.snackbar.quick(this.translate.instant('userVideos.download.allStarted', { count: list.length }));
      },
      error: err => this.snackbar.warn(apiErrorText(err, this.translate, 'userVideos.download.failed')),
    });
  }

  url(id: number, kind: UserVideoDownloadKind, token: string): string {
    switch (kind) {
      case 'subtitles': return this.svc.subtitlesDownloadUrl(id, token);
      case 'transcript': return this.svc.transcriptUrl(id, token);
      default: return this.svc.downloadUrl(id, token);
    }
  }

  /** Download über einen unsichtbaren Link (Anhang: die Seite bleibt stehen). */
  trigger(url: string): void {
    const a = this.document.createElement('a');
    a.href = url;
    a.download = '';
    a.rel = 'noopener';
    a.style.display = 'none';
    this.document.body.appendChild(a);
    a.click();
    a.remove();
  }
}
