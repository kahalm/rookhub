import { DestroyRef, Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { Observable, map } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { downloadBlob } from '../../shared/download.util';
import { pgnFileName } from '../../shared/pgn-export.util';
import { GameAnalysisService } from '../analysis/game-analysis.service';
import { pgnWithTree } from '../analysis/analysis-game-pgn';
import { fromDto, mainline, parsePgnTree } from '../analysis/analysis-tree';
import { LineStudyService, lineStudyKey } from '../analysis/line-study.service';
import { GamesService, SavedGameDetail } from './games.service';
import { GameRoastData, GameRoastDialogComponent, GameRoastResult } from './game-roast-dialog.component';
import { ScoresheetPhotoDialogComponent } from './scoresheet-photo-dialog.component';
import { ScoresheetService, openPhotoBlob, photoFileName } from './scoresheet.service';
import { copyText, shareOrCopy } from '../../shared/clipboard.util';

/** Was „PGN herunterladen" von einer Partie braucht. */
export interface PgnFileSource {
  pgn: string | null | undefined;
  white?: string | null;
  black?: string | null;
  playedAt?: string | null;
  createdAt?: string | null;
}

/**
 * Die Aktionen an EINER Partie (Vereinheitlichungs-Karte V33, Zerlegung Z26): PGN kopieren/herunterladen,
 * Teilen-Links kopieren, löschen, im Analysebrett öffnen, Formular-Foto, Roast, Lc0-Analyse anstoßen.
 * Eine Fassung je Aktion samt Rückmeldung; die Seite entscheidet nur, ob die Aktion angeboten wird. Die Partienliste
 * hat das PGN nicht und nutzt die Varianten `…Of(id)`: sie laden die Partie erst nach (Fehlschlag → „games.loadError");
 * das Löschen liefert `true`, damit die Liste die Zeile selbst herausnimmt.
 *
 * <p>Je SEITE bereitgestellt (`providers` der Komponente), nicht in der Wurzel: so öffnen die Dialoge über denselben
 * `MatDialog` (samt Injektor der Seite) wie vorher aus der Komponente heraus.</p>
 */
@Injectable()
export class GameActionsService {
  private games = inject(GamesService);
  private gameAnalyses = inject(GameAnalysisService);
  private lineStudies = inject(LineStudyService);
  private scoresheets = inject(ScoresheetService);
  private router = inject(Router);
  private dialog = inject(MatDialog);
  private confirm = inject(ConfirmService);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  /** Das PGN in die Zwischenablage (so, wie es gespeichert ist — samt Kopfdaten und Kommentaren; ohne zusätzliche
   *  Zeit je Zug `[%emt]`, die 1.082.0 dazuschrieb — seit 1.132.1 wieder entfernt). */
  copyPgn(pgn: string | null | undefined): void {
    if (!pgn) return;
    this.writePgn(pgn);
  }

  /** Listen-Variante von {@link copyPgn}: PGN der Partie erst nachladen. */
  copyPgnOf(gameId: number): void {
    // Das PGN kommt erst vom Server: nicht ungefragt schreiben, sondern mit Knopf „Kopieren“ anbieten (clipboard.util).
    this.withDetail(gameId, detail => {
      if (detail.pgn) this.snackbar.offerCopy(detail.pgn, this.translate.instant('games.pgnCopied'),
        this.translate.instant('common.readyToCopy'));
    });
  }

  /** Das PGN als Datei „Weiß_Schwarz_Datum.pgn". */
  downloadPgn(g: PgnFileSource | null | undefined): void {
    if (!g?.pgn) return;
    this.savePgnFile(g.pgn, g);
  }

  /** Listen-Variante von {@link downloadPgn}: PGN der Partie erst nachladen. */
  downloadPgnOf(gameId: number): void {
    this.withDetail(gameId, detail => this.savePgnFile(detail.pgn ?? '', detail));
  }

  /** Die Partie samt eigener Analyse (Varianten, Symbole, Kommentare) als Datei. Nur für die eigene Partie: Teilen-Links tragen sie nicht. */
  downloadAnalysisPgnOf(gameId: number): void {
    this.withDetail(gameId, detail => {
      const game = parsePgnTree(detail.pgn);
      if (!game) { this.snackbar.warn(this.translate.instant('games.loadError')); return; }
      this.lineStudies.get(lineStudyKey(game.root.fen, mainline(game.root).map(n => n.uci)), { analyze: false }).subscribe({
        next: study => this.savePgnFile(pgnWithTree(detail.pgn, fromDto(study.startFen, study.tree).root), detail),
        error: () => this.snackbar.warn(this.translate.instant('games.loadError')),
      });
    });
  }

  /** Teilen-Link einer Partie in die Zwischenablage; scheitert das, steht der Link in der Meldung. */
  copyShareLink(shareToken: string | null | undefined): void {
    if (!shareToken) return;
    this.copyLink(this.games.shareUrl(shareToken));
  }

  /** Link der Vereinspartie (`/cg/:token`) in die Zwischenablage. */
  copyClubGameLink(token: string): void { this.copyLink(this.games.clubGameShareUrl(token)); }

  /**
   * Einen Link teilen: am Handy (Zeigegerät grob UND Teilen-Blatt vorhanden) über das Teilen-Blatt des Geräts, sonst in die
   * Zwischenablage mit Rückmeldung `copiedKey`. Bricht der Nutzer das Blatt ab, geschieht nichts; scheitert es anders,
   * wird kopiert. `note` (optional) ist ein Hinweis, der in JEDEM Fall gezeigt wird (z. B. „der Link zeigt keinen Text“).
   */
  shareLink(url: string, copiedKey = 'games.shareCopied', note?: string): void {
    if (note && this.mobileShare()) this.snackbar.warn(note);
    void shareOrCopy(url).then(r => {
      if (r === 'copied') { if (note) this.snackbar.warn(note); else this.snackbar.copy(this.translate.instant(copiedKey)); }
      else if (r === 'failed') this.snackbar.warn(url);
    });
  }

  /**
   * Wie {@link shareLink}, aber für einen Link, den der Server eben erst angelegt hat (Aufruf aus `subscribe`): am Handy
   * das Teilen-Blatt, am PC KEIN ungefragtes Schreiben nach der Antwort, sondern die Meldung mit Knopf „Kopieren“
   * (`SnackbarService.offerCopy`) — ein Klick, dann „Kopiert“.
   */
  shareCreatedLink(url: string, copiedKey = 'games.shareCopied', note?: string): void {
    if (this.mobileShare()) { this.shareLink(url, copiedKey, note); return; }
    this.snackbar.offerCopy(url, this.translate.instant(copiedKey), note ? `${note} ${url}` : url);
  }

  /** Teilen-Blatt des Geräts nutzbar (grobes Zeigegerät UND Web-Share)? */
  private mobileShare(): boolean {
    try { return typeof navigator.share === 'function' && !!window.matchMedia?.('(pointer: coarse)').matches; } catch { return false; }
  }

  private copyLink(url: string): void {
    void copyText(url).then(ok => ok ? this.snackbar.copy(this.translate.instant('games.shareCopied')) : this.snackbar.warn(url));
  }

  /** Link „Fehler nachspielen" einer Seite (0.740.0): der Teilen-Link mit `?train=`; ohne Teilen-Link `null`. */
  trainingShareUrl(shareToken: string | null | undefined, side: 'white' | 'black'): string | null {
    return shareToken ? `${this.games.shareUrl(shareToken)}?train=${side}` : null;
  }

  /** Dasselbe für die Vereinspartie: ihr Link `/cg/:token` mit `?train=`. */
  clubTrainingShareUrl(token: string, side: 'white' | 'black'): string {
    return `${this.games.clubGameShareUrl(token)}?train=${side}`;
  }

  copyTrainingLink(url: string | null): void {
    if (!url) return;
    void copyText(url).then(ok => ok ? this.snackbar.copy(this.translate.instant('games.shareTrainingCopied')) : this.snackbar.warn(url));
  }

  /** Link, der eben erst vom Server kam (Aufruf aus `subscribe`): mit Knopf „Kopieren“ anbieten statt ungefragt schreiben. */
  offerLink(url: string, copiedKey = 'games.shareCopied'): void {
    this.snackbar.offerCopy(url, this.translate.instant(copiedKey));
  }

  /**
   * Eigene Partie löschen — mit Rückfrage. Liefert `true`, sobald sie gelöscht ist (die Seite entscheidet, wohin
   * es danach geht); ein Fehlschlag wird gemeldet und liefert nichts.
   */
  deleteGame({ id, white, black }: { id: number; white?: string | null; black?: string | null }): Observable<true> {
    return new Observable<true>(sub => {
      const ask = this.confirm.ask('games.deleteConfirm', { name: `${white || '?'} – ${black || '?'}` }).subscribe(ok => {
        if (!ok) { sub.complete(); return; }
        this.games.delete(id).subscribe({
          next: () => { sub.next(true); sub.complete(); },
          error: () => { this.snackbar.warn(this.translate.instant('games.deleteError')); sub.complete(); },
        });
      });
      return () => ask.unsubscribe();
    });
  }

  /** Teilen-Link widerrufen (nach Rückfrage, A2-006) → das neue, unveröffentlichte Token; nichts bei Abbruch/Fehler. */
  revokeShareLink(id: number): Observable<string> {
    return this.confirmRevoke(this.games.revokeShare(id).pipe(map(r => r.shareToken)));
  }

  /** Teilen-Link einer Vereinspartie widerrufen; `next` nach Erfolg. */
  revokeClubGameLink(id: number): Observable<void> {
    return this.confirmRevoke(this.games.revokeClubGameShare(id));
  }

  private confirmRevoke<T>(call: Observable<T>): Observable<T> {
    return new Observable<T>(sub => {
      const ask = this.confirm.ask('games.revokeShareConfirm', undefined, { confirm: this.translate.instant('games.revokeShare') }).subscribe(ok => {
        if (!ok) { sub.complete(); return; }
        call.subscribe({
          next: r => {
            this.snackbar.success(this.translate.instant('games.revokeShareDone'));
            sub.next(r);
            sub.complete();
          },
          error: () => { this.snackbar.warn(this.translate.instant('games.revokeShareError')); sub.complete(); },
        });
      });
      return () => ask.unsubscribe();
    });
  }

  /** Im Analysebrett öffnen — mit dem GANZEN PGN (Kopfdaten, Kommentare); „Zurück" führt nach `from`. `ply` = Stellung nach so vielen
   *  Halbzügen; ohne steht das Brett an der zuletzt gemerkten Stellung. */
  openInAnalysis(pgn: string | null | undefined, from: string, ply?: number): void {
    if (!pgn) return;
    void this.router.navigate(['/analysis'], { state: ply ? { pgn, ply } : { pgn }, queryParams: { from } });
  }

  /** Listen-Variante von {@link openInAnalysis}: PGN der Partie erst nachladen (Übergabe via Router-State). */
  openInAnalysisOf(gameId: number, from: string): void {
    this.withDetail(gameId, detail => void this.router.navigate(['/analysis'], { state: { pgn: detail.pgn }, queryParams: { from } }));
  }

  /** Das Formular-Foto einer eingelesenen Partie anzeigen (Dialog) oder herunterladen. */
  photo(gameId: number, download: boolean): void {
    if (!download) { ScoresheetPhotoDialogComponent.open(this.dialog, gameId); return; }
    this.scoresheets.photo(gameId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: blob => openPhotoBlob(blob, photoFileName(gameId, blob)),
      error: () => this.snackbar.warn(this.translate.instant('games.photo.loadError')),
    });
  }

  /** „Roast my game" (0.535.0) — nur die eigene Partie. `analyze`: startet die Analyse, wenn der Dialog mangels
   *  Analyse „Partie analysieren“ anbietet und der Nutzer das wählt (d9-rk-roast-dialog-sackgasse). */
  roast(gameId: number, shareToken: string | null, analyze?: () => void): void {
    const ref = this.dialog.open<GameRoastDialogComponent, GameRoastData, GameRoastResult>(GameRoastDialogComponent, {
      data: { gameId, shareUrl: shareToken ? this.games.shareUrl(shareToken) : null, shareToken: shareToken ?? null,
        canAnalyze: !!analyze } satisfies GameRoastData,
      maxWidth: '94vw',
    });
    if (analyze) ref.afterClosed().subscribe(r => { if (r === 'analyze') analyze(); });
  }

  /** „Mit Lc0 analysieren": den Auftrag anlegen; `started` läuft nur nach Erfolg. */
  startLc0(pgn: string | null | undefined, started: () => void): void {
    if (!pgn) return;
    this.gameAnalyses.startLc0(pgn).subscribe({
      next: () => {
        this.snackbar.success(this.translate.instant('games.lc0.started'));
        started();
      },
      error: () => this.snackbar.warn(this.translate.instant('games.lc0.failed')),
    });
  }

  /** Wartende/hängende Lc0-Analyse abbrechen (0.833.0) — danach bietet das ⋮ „Mit Lc0 analysieren" wieder an. */
  cancelLc0(id: number, done: () => void): void {
    this.gameAnalyses.delete(id).subscribe({
      next: () => { this.snackbar.success(this.translate.instant('games.lc0.cancelled')); done(); },
      error: () => this.snackbar.warn(this.translate.instant('games.lc0.cancelFailed')),
    });
  }

  /** Hängende Lc0-Analyse neu einreihen (0.833.0). */
  restartLc0(id: number, done: () => void): void {
    this.gameAnalyses.restart(id).subscribe({
      next: () => { this.snackbar.success(this.translate.instant('games.lc0.restarted')); done(); },
      error: () => this.snackbar.warn(this.translate.instant('games.lc0.restartFailed')),
    });
  }

  private writePgn(pgn: string | null | undefined): void {
    void copyText(pgn ?? '').then(ok => ok
      ? this.snackbar.copy(this.translate.instant('games.pgnCopied'))
      : this.snackbar.warn(this.translate.instant('games.pgnCopyFailed')));
  }

  private savePgnFile(pgn: string, g: Omit<PgnFileSource, 'pgn'>): void {
    const players = [g.white, g.black].filter(n => !!n).join(' ');
    downloadBlob(new Blob([pgn.endsWith('\n') ? pgn : pgn + '\n'], { type: 'application/x-chess-pgn' }),
      pgnFileName(players || 'game', (g.playedAt ?? g.createdAt ?? '').slice(0, 10)));
  }

  /** Partie nachladen (Liste: dort fehlt das PGN); scheitert das, „games.loadError". */
  private withDetail(gameId: number, then: (detail: SavedGameDetail) => void): void {
    this.games.get(gameId).subscribe({
      next: then,
      error: () => this.snackbar.warn(this.translate.instant('games.loadError')),
    });
  }
}
