import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { map, switchMap } from 'rxjs';
import { RepertoireDetail } from '../../core/models';
import { publicOrigin } from '../../core/partner-site';
import { RepertoireService } from '../../core/repertoire.service';
import { SnackbarService } from '../../core/snackbar.service';
import { downloadBlob } from '../../shared/download.util';
import { pgnFileName, repertoireDownloadPgn } from '../../shared/pgn-export.util';
import { readChapterColorOverrides, setChapterColorOverride } from '../../shared/repertoire/repertoire-color.util';
import { CreateSubsetDialogComponent, CreateSubsetDialogData, CreateSubsetDialogResult } from './create-subset-dialog.component';
import { parsedGameToPgn } from './repertoire-line-pgn.util';
import { chaptersOf, subsetPgn } from './repertoire-subset.util';
import { RepertoireLine, RepertoireViewerService } from './repertoire-viewer.service';
import { ShareLineDialogComponent } from './share-line-dialog.component';

/**
 * Linien eines Repertoires weitergeben (aus `RepertoireDetailComponent` herausgezogen): als Link teilen, als PGN
 * herunterladen, ein neues Repertoire aus einer Auswahl. Je Detailseite bereitgestellt, liest deren Linienstand.
 */
@Injectable()
export class RepertoireLineActions {
  private readonly viewer = inject(RepertoireViewerService);
  private readonly repertoireService = inject(RepertoireService);
  private readonly dialog = inject(MatDialog);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly router = inject(Router);

  /** Teilt eine einzelne Linie als öffentlichen Nur-Ansehen-Link: PGN bauen → API → Link-Dialog. */
  shareLine(repertoireId: number, line: RepertoireLine): void {
    const game = this.viewer.games[line.gameIndex];
    if (!game) return;
    const title = line.opening || line.chapter || `${line.white} vs ${line.black}`;
    const pgn = parsedGameToPgn(game, { title });
    this.repertoireService.shareLine(repertoireId, { pgn, title }).subscribe({
      next: res => {
        const url = `${publicOrigin()}/l/${res.shareToken}`;
        this.dialog.open(ShareLineDialogComponent, { data: { url, lineTitle: title, expiresAt: res.expiresAt } });
      },
      error: () => this.snackbar.info(this.translate.instant('repertoire.shareLine.error')),
    });
  }

  /** Teilt ein ganzes Kapitel: je Linie eine Partie im PGN (Titel = Eröffnung/Variante der Linie) → ein Link. */
  shareChapter(repertoireId: number, ev: { chapter: string; lines: RepertoireLine[] }): void {
    const chapterTitle = ev.chapter || this.translate.instant('repertoire.lines.noChapter');
    const pgn = ev.lines
      .map(line => {
        const game = this.viewer.games[line.gameIndex];
        return game ? parsedGameToPgn(game, { title: line.opening || line.chapter || chapterTitle }).trim() : '';
      })
      .filter(p => p.length > 0)
      .join('\n\n') + '\n';
    if (pgn.trim().length === 0) return;
    this.repertoireService.shareLine(repertoireId, { pgn, title: chapterTitle, chapter: true }).subscribe({
      next: res => {
        const url = `${publicOrigin()}/l/${res.shareToken}`;
        this.dialog.open(ShareLineDialogComponent, { data: { url, lineTitle: chapterTitle, expiresAt: res.expiresAt, chapter: true } });
      },
      error: () => this.snackbar.info(this.translate.instant('repertoire.shareLine.error')),
    });
  }

  /** Lädt eine einzelne Linie als PGN herunter: bevorzugt ihr Originaltext aus dem Repertoire (mit Varianten
   *  und Kommentaren), sonst aus der geparsten Linie gebaut — jeweils ohne die internen Marker [%alt]/[%info]. */
  download(line: RepertoireLine, repertoireName: string | undefined): void {
    const game = this.viewer.games[line.gameIndex];
    if (!game) return;
    const title = line.opening || line.chapter || `${line.white} vs ${line.black}`;
    const raw = this.viewer.rawGames[line.gameIndex];
    const pgn = repertoireDownloadPgn(raw ? raw.trimEnd() + '\n' : parsedGameToPgn(game, { title }));
    const suffix = [line.chapter, line.white].filter(s => s && s !== '?').join(' ') || title;
    downloadBlob(new Blob([pgn], { type: 'application/x-chess-pgn' }), pgnFileName(repertoireName, suffix));
  }

  /**
   * „Neues Repertoire aus Auswahl" (Wunsch 2026-10-19): Kapitel und/oder Linien wählen (markierte vorgewählt) → eigenes
   * Repertoire mit den ORIGINALabschnitten (Varianten, Kommentare, [FEN] bleiben), Art und Extension-Häkchen wie die
   * Quelle, privat. Selbst gesetzte Kapitelfarben und die Farbe der Quelle gelten weiter; erkannte nicht: als eigene Wahl
   * überstimmten sie später die Farbe des Repertoires.
   */
  createSubset(source: RepertoireDetail, markedKeys: string[]): void {
    const lines = this.viewer.lines;
    const ref = this.dialog.open<CreateSubsetDialogComponent, CreateSubsetDialogData, CreateSubsetDialogResult>(
      CreateSubsetDialogComponent,
      { data: { repertoireName: source.name, lines, markedKeys }, width: '640px', maxWidth: '94vw', autoFocus: false });
    ref.afterClosed().subscribe(result => {
      if (!result) return;
      const { pgn, count } = subsetPgn(this.viewer.rawGames, result.gameIndices);
      if (!count) return;
      const colors = readChapterColorOverrides(source.id);
      const chapters = chaptersOf(lines, new Set(result.gameIndices));
      const description = this.translate.instant('repertoire.subset.description', { source: source.name, n: count });
      this.repertoireService.create({
        name: result.name, description: description.slice(0, 1000), isPublic: false,
        kind: source.kind, useForExtension: source.useForExtension, useForPreparation: source.useForPreparation,
        useForReview: source.useForReview ?? true, color: source.color ?? 'auto',
      }).pipe(
        switchMap(created => {
          const newId = (created as { id: number }).id;
          const form = new FormData();
          form.append('file', new File([pgn], 'auswahl.pgn', { type: 'application/x-chess-pgn' }));
          return this.repertoireService.uploadFile(newId, form).pipe(map(() => newId));
        }),
      ).subscribe({
        next: newId => {
          for (const ch of chapters) {
            const c = colors[ch];
            if (c) setChapterColorOverride(newId, ch, c);
          }
          this.snackbar.show(this.translate.instant('repertoire.subset.created', { name: result.name, n: count }),
            { action: 'repertoire.subset.open', duration: 8000 })
            .onAction().subscribe(() => this.router.navigate(['/repertoires', newId]));
        },
        error: () => this.snackbar.info(this.translate.instant('repertoire.subset.failed')),
      });
    });
  }
}
