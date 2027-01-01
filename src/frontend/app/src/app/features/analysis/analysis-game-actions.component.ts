import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { firstValueFrom, map, switchMap, of, catchError } from 'rxjs';
import { apiErrorText } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { HandoffService } from '../../core/handoff.service';
import { SnackbarService } from '../../core/snackbar.service';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { downloadBlob } from '../../shared/download.util';
import { GamesService } from '../games/games.service';
import { AnalysisGameDialogComponent, ClubChoice, GameActionKind, GameDialogData, GameDialogResult } from './analysis-game-dialog.component';
import { detailsFromHeaders, GameDetails, gameFileName, isStandardStart, NodeShapes, treeToPgn, treeWithShapes } from './analysis-game-pgn';
import { AnalysisNode } from './analysis-tree';
import { GameClockTimes, mainlineClocks } from './analysis-clock-times';
import { LineStudyService } from './line-study.service';

/** Die Vereine des Kontos, `GET /api/league/me`. */
interface LeagueMe { clubs: ClubChoice[]; current: number | null; }

/**
 * „PGN herunterladen", „In Meine Partien", „In die Vereinsdatenbank" am Analysebrett (Wunsch 2026-11-09).
 *
 * Die Vereinsdatenbank bekommt die Partie NICHT direkt: das PGN wird als gewöhnlicher Entwurf abgelegt (`POST
 * /api/league/club/drafts`, wie jede andere Liste in LeagueHub) und LeagueHub öffnet ihn über seine Nummer in der bekannten
 * Übersicht — Spieler zuordnen, Duplikate, Importieren. Das Ziel kommt aus der eigenen Host-Tabelle (`leagueHubUrl`), eine
 * Rückkehr-Adresse von außen gibt es nicht; in der URL steht nur die Nummer.
 */
@Component({
  selector: 'app-analysis-game-actions',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, MatButtonModule, MatIconModule, MatMenuModule, TranslatePipe, IconLabelDirective],
  template: `
    @if (clubEntry()) {
      <p class="entry" role="status">{{ (canClub ? 'analysis.gameActions.entryHint' : 'analysis.gameActions.entryNoRight') | translate }}</p>
    }
    <div class="actions">
      @if (canClub && clubEntry()) {
        <button mat-flat-button color="primary" type="button" [disabled]="!clubReady()" (click)="run('club')"><mat-icon>storage</mat-icon> {{ 'analysis.gameActions.club' | translate }}</button>
      }
      <ng-content select="[gameAction]" />
      <button mat-stroked-button type="button" [disabled]="!hasMoves()" (click)="run('download')"><mat-icon>download</mat-icon> {{ 'common.downloadPgn' | translate }}</button>
      @if (canClub && !clubEntry() && clubInMenu()) {
        <span class="with-more">
        <ng-container [ngTemplateOutlet]="saveButton" />
        <button mat-icon-button type="button" class="more-btn" [matMenuTriggerFor]="moreMenu" [appIconLabel]="'common.moreActions' | translate"><mat-icon>more_vert</mat-icon></button>
        <mat-menu #moreMenu="matMenu">
          <button mat-menu-item type="button" class="club-item" [disabled]="!clubReady()" (click)="run('club')">
            <mat-icon>storage</mat-icon>
            <span class="item-text">{{ 'analysis.gameActions.club' | translate }}
              @if (hasMoves() && !standardStart()) { <span class="why">{{ 'analysis.gameActions.clubNeedsStart' | translate }}</span> }
            </span>
          </button>
        </mat-menu>
        </span>
      } @else {
        <ng-container [ngTemplateOutlet]="saveButton" />
      }
      @if (canClub && !clubEntry() && !clubInMenu()) {
        <button mat-stroked-button type="button" [disabled]="!clubReady()" (click)="run('club')"><mat-icon>storage</mat-icon> {{ 'analysis.gameActions.club' | translate }}</button>
      }
    </div>
    <ng-template #saveButton>
      @if (auth.isLoggedIn) {
        <button mat-stroked-button type="button" [disabled]="!hasMoves()" (click)="run('save')"><mat-icon>save</mat-icon> {{ 'analysis.gameActions.save' | translate }}</button>
      }
    </ng-template>
    @if (!hasMoves()) {
      <p class="hint">{{ 'analysis.gameActions.needMoves' | translate }}</p>
    } @else if (canClub && !standardStart() && !clubInMenu()) {
      <p class="hint">{{ 'analysis.gameActions.clubNeedsStart' | translate }}</p>
    }
  `,
  styles: [`
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
    /* Das ⋮ bleibt in der Zeile des letzten Knopfs (DESIGN 5.5). */
    .with-more { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; }
    .with-more .more-btn { flex: none; }
    .hint { color: var(--mat-sys-on-surface-variant); font-size: 13px; margin: 0 0 8px; }
    .item-text { display: flex; flex-direction: column; line-height: 1.3; padding: 6px 0; }
    .why { font-size: .8rem; color: var(--mat-sys-on-surface-variant); }
    .entry { margin: 0 0 8px; font-weight: 500; }
  `],
})
export class AnalysisGameActionsComponent {
  readonly auth = inject(AuthService);
  private readonly handoff = inject(HandoffService);
  private readonly games = inject(GamesService);
  private readonly lineStudies = inject(LineStudyService);
  private readonly http = inject(HttpClient);
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly root = input.required<AnalysisNode>();
  /** Zählt Änderungen am Baum (der Knoten bleibt derselbe, wenn nur Züge dazukommen). */
  readonly version = input(0);
  /** Kopfdaten des geladenen PGN — Vorbelegung des Dialogs. */
  readonly headers = input<Record<string, string> | null>(null);
  /** Aus LeagueHub gekommen (`?verein=1`): das Übernehmen steht vorn. */
  readonly clubEntry = input(false);
  /** Das Übernehmen in die Vereinsdatenbank ins ⋮ legen (Analyseraum: höchstens drei Rahmenknöpfe, DESIGN 2.1). */
  readonly clubInMenu = input(false);
  /** Verein, aus dem der Nutzer kam (`?club=`, Vorauswahl im Dialog). */
  readonly clubId = input<number | null>(null);
  /** Uhren der geladenen Partie (1.080.0): kommen als `[%clk]` mit ins PGN, soweit die Hauptlinie der Partie folgt. */
  readonly clockTimes = input<GameClockTimes | null>(null);
  /** Pfeile/Kreise je Knoten (Analyseraum, 1.082.0): kommen als `[%cal]`/`[%csl]` ins PGN. */
  readonly shapes = input<NodeShapes | null>(null);

  readonly hasMoves = computed(() => { this.version(); return this.root().children.length > 0; });
  /** Die Vereinsdatenbank nimmt nur Partien aus der Grundstellung (Server: `fromPosition`). */
  readonly standardStart = computed(() => { this.version(); return isStandardStart(this.root()); });
  readonly clubReady = computed(() => this.hasMoves() && this.standardStart());

  /** Dasselbe Recht wie auf der Partieseite, und nur, wenn es ein LeagueHub zu diesem RookHub gibt. */
  get canClub(): boolean { return this.auth.has('league.contribute') && !!this.handoff.leagueHubUrl; }

  async run(kind: GameActionKind): Promise<void> {
    if (!this.hasMoves()) return;
    let clubs: ClubChoice[] = [];
    let clubId: number | null = null;
    if (kind === 'club') {
      const me = await this.leagueMe();
      if (!me?.clubs?.length) { this.snackbar.warn(this.translate.instant('analysis.gameActions.noClub')); return; }
      clubs = me.clubs;
      clubId = clubs.some(c => c.id === this.clubId()) ? this.clubId() : me.current;
    }
    const data: GameDialogData = { kind, details: detailsFromHeaders(this.headers()), clubs, clubId };
    const ref = this.dialog.open<AnalysisGameDialogComponent, GameDialogData, GameDialogResult>(AnalysisGameDialogComponent,
      { data, width: '440px', maxWidth: '94vw' });
    const result = await firstValueFrom(ref.afterClosed());
    if (!result) return;
    if (kind === 'download') this.download(result.details);
    else if (kind === 'save') this.save(result.details);
    else await this.toClub(result.details, result.clubId);
  }

  private pgn(details: GameDetails, mainlineOnly: boolean): string {
    // Uhren als [%clk] (1.080.0); Formen des Analyseraums als [%cal]/[%csl] (1.084.0). Die verbrauchte Zeit je Zug
    // ([%emt], 1.082.0) kommt nicht mehr in den Export (1.132.1, Wunsch des Users).
    return treeToPgn(this.root(), details, {
      mainlineOnly, clocks: mainlineClocks(this.root(), this.clockTimes()), shapes: this.shapes() ?? undefined,
    });
  }

  private download(details: GameDetails): void {
    const blob = new Blob([this.pgn(details, false)], { type: 'application/x-chess-pgn' });
    if (!downloadBlob(blob, gameFileName(details))) this.snackbar.warn(this.translate.instant('analysis.gameActions.downloadFailed'));
  }

  private save(details: GameDetails): void {
    // „Meine Partien“ hält die Hauptlinie; Varianten, Symbole und Kommentare gehen in die Analyse derselben Partie.
    const root = this.root();
    const analysis = { startFen: root.fen, title: `${details.white.trim()} – ${details.black.trim()}`, tree: treeWithShapes(root, this.shapes()), current: -1 };
    this.games.importPgn(this.pgn(details, true)).pipe(
      switchMap(r => !r.ids?.[0] ? of({ r, lost: null }) : this.lineStudies.merge(analysis).pipe(
        map(() => ({ r, lost: null })),
        catchError((err: unknown) => of({ r, lost: apiErrorText(err, this.translate, 'analysis.gameActions.analysisFailed') })))),
    ).subscribe({
      next: ({ r, lost }) => {
        const id = r.ids?.[0];
        if (lost) { this.snackbar.warn(`${this.translate.instant('analysis.gameActions.analysisLost')} ${lost}`); return; }
        if (r.imported > 0 && id) this.offerGame('analysis.gameActions.saved', id);
        else if (r.duplicates > 0 && id) this.offerGame('analysis.gameActions.duplicate', id);
        else this.snackbar.warn(this.translate.instant('analysis.gameActions.saveFailed'));
      },
      error: () => this.snackbar.warn(this.translate.instant('analysis.gameActions.saveFailed')),
    });
  }

  private offerGame(messageKey: string, id: number): void {
    const ref = this.snackbar.show(this.translate.instant(messageKey), { action: 'analysis.gameActions.openGame', duration: 8000 });
    ref.onAction().subscribe(() => void this.router.navigate(['/games', id]));
  }

  private leagueMe(): Promise<LeagueMe | null> {
    return firstValueFrom(this.http.get<LeagueMe>('/api/league/me')).catch(() => null);
  }

  /** Als Entwurf ablegen und in LeagueHub weiter prüfen; dort geht es wie bei jeder anderen Liste weiter. */
  private async toClub(details: GameDetails, clubId: number | null): Promise<void> {
    if (clubId == null) return;
    const pgn = this.pgn(details, true);
    const label = `Analysebrett: ${details.white.trim()} – ${details.black.trim()}`;
    try {
      const draft = await firstValueFrom(this.http.post<{ id: number }>('/api/league/club/drafts', { pgn, source: 'rookhub', label },
        { params: { club: String(clubId) } }));
      await this.handoff.jumpToLeagueHub(`verein/neu?entwurf=${draft.id}&club=${clubId}`);
    } catch (err) {
      const tooMany = err instanceof HttpErrorResponse && err.error?.reason === 'tooManyDrafts';
      this.snackbar.warn(this.translate.instant(tooMany ? 'analysis.gameActions.tooManyDrafts' : 'analysis.gameActions.clubFailed'));
    }
  }
}
