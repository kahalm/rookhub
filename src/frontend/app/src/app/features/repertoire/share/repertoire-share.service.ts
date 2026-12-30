import { Injectable, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { copyText, shareOrCopy } from '../../../shared/clipboard.util';
import { joinTitleParts } from '../../analysis/analysis-title.util';
import { RoomLauncherService } from '../../analysis/room/room-launcher.service';
import { ShareLineDialogComponent } from '../share-line-dialog.component';
import { RepertoireShareTarget, analysisShareUrl, shareMoveText, sharePgn, shareTitle } from './repertoire-share.util';
import { publicOrigin } from '../../../core/partner-site';

/**
 * Die drei Wege des Knopfs „Teilen“ in den Repertoire-Ansichten (Wunsch 05.12.2026):
 * - **Gemeinsam analysieren**: derselbe Einstieg wie an jedem anderen Brett ({@link RoomLauncherService}) — Raum mit dem
 *   Baum der Linie (Varianten, Kommentare), Leiter steht am aktuellen Zug, Name „Repertoire · Linie · Zug“;
 * - **Link kopieren**: als Besitzer der öffentliche Nur-Ansehen-Link `/l/…` (wie „Linie teilen“ in der Linienliste), sonst
 *   bzw. wenn der Server ablehnt ein Analysebrett-Link mit Ausgangsstellung + Zügen bis hierher;
 * - **PGN kopieren**: der Baum als PGN; passten nicht alle Linien hinein, je Linie eine Partie.
 * Kopieren läuft synchron im Klick (`shared/clipboard.util.ts`); ein Link, den erst der Server liefert, geht am Handy ins
 * Teilen-Blatt, am PC in den Link-Dialog (QR-Code + Kopieren) bzw. als Snackbar mit Knopf „Kopieren“.
 */
@Injectable({ providedIn: 'root' })
export class RepertoireShareService {
  private readonly rooms = inject(RoomLauncherService);
  private readonly repertoires = inject(RepertoireService);
  private readonly dialog = inject(MatDialog);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  openRoom(t: RepertoireShareTarget): void {
    this.rooms.open({ title: shareTitle(t), root: t.root, current: t.current });
    if (t.missingLines) this.snackbar.info(this.translate.instant('repertoire.shareMenu.missingInRoom', { n: t.missingLines }), { duration: 8000 });
  }

  copyPgn(t: RepertoireShareTarget): void {
    const pgn = (t.missingLines && t.chapterPgn) || sharePgn(t);
    void copyText(pgn).then(ok => ok
      ? this.snackbar.copy(this.translate.instant('repertoire.shareMenu.pgnCopied'))
      : this.snackbar.warn(this.translate.instant('puzzles.share.copyFailed')));
  }

  /** `offline`: kein Server — gleich der Analysebrett-Link (der braucht keinen). */
  shareLink(t: RepertoireShareTarget, offline = false): void {
    const origin = typeof location !== 'undefined' ? publicOrigin() : '';
    if (t.canPublish === false || offline) {
      this.shareNow(analysisShareUrl(origin, t), shareTitle(t));
      return;
    }
    const title = joinTitleParts(t.lineName, t.chapterPgn ? shareMoveText(t.current) : null)
      || this.translate.instant('repertoire.shareLine.defaultTitle');
    const chapter = !!t.chapterPgn;
    this.repertoires.shareLine(t.repertoireId, { pgn: t.chapterPgn || sharePgn(t), title, chapter }).subscribe({
      next: res => {
        const url = `${origin}/l/${res.shareToken}`;
        if (this.mobileShare()) this.shareCreated(url, title);
        else this.dialog.open(ShareLineDialogComponent, { data: { url, lineTitle: title, expiresAt: res.expiresAt, chapter }, autoFocus: 'dialog' });
      },
      error: (err: unknown) => {
        // 404 = nicht der Besitzer (geteiltes Repertoire), 400 = zu groß: dann das Analysebrett.
        const status = err instanceof HttpErrorResponse ? err.status : (err as { status?: number } | null)?.status;
        if (status === 404) this.shareCreated(analysisShareUrl(origin, t), shareTitle(t));
        else if (status === 400) {
          this.shareCreated(analysisShareUrl(origin, t), shareTitle(t), this.translate.instant('repertoire.shareMenu.linkTooLarge'));
        }
        else this.snackbar.info(this.translate.instant('repertoire.shareLine.error'));
      },
    });
  }

  /** Teilen-Blatt des Geräts nutzbar (grobes Zeigegerät UND Web-Share)? Wie `GameActionsService`. */
  mobileShare(): boolean {
    try { return typeof navigator.share === 'function' && !!window.matchMedia?.('(pointer: coarse)').matches; } catch { return false; }
  }

  /** Link steht schon fest (im Klick): Handy Teilen-Blatt, sonst Zwischenablage + Snackbar. */
  private shareNow(url: string, title: string | null): void {
    void shareOrCopy(url, title ? { title } : {}).then(r => this.report(r, url));
  }

  /** Link kam vom Server (nach dem Klick): am PC NICHT ungefragt schreiben, sondern Knopf „Kopieren“ anbieten. */
  private shareCreated(url: string, title: string | null, note?: string): void {
    const copied = this.translate.instant('puzzles.share.copied');
    if (!this.mobileShare()) {
      if (note) this.snackbar.offerCopy(url, copied, note); else this.snackbar.offerCopy(url, copied);
      return;
    }
    if (note) this.snackbar.info(note, { duration: 8000 });
    this.shareNow(url, title);
  }

  private report(r: string, url: string): void {
    if (r === 'copied') this.snackbar.copy(this.translate.instant('puzzles.share.copied'));
    else if (r === 'failed') this.snackbar.warn(url, { duration: 0 });
  }
}
