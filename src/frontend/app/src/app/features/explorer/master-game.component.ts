import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../core/auth.service';
import { SnackbarService } from '../../core/snackbar.service';
import { apiErrorText } from '../../core/api-error';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { pgnHeaderText } from '../../shared/pgn-viewer/pgn-header.util';
import { personName } from '../master-games/master-games.util';
import { SharedGameComponent } from '../games/shared-game.component';
import { SharedGame } from '../games/games.service';

/** Stand der Partie als Punktepartie (1.137.0). */
export interface ExplorerGameGuess {
  libraryGameId: number | null;
  annotated: boolean;
  gameAnalysisId: number | null;
  /** `pending` / `running` / `done` / `failed`. */
  analysisStatus: string | null;
}

/** Antwort von `GET /api/explorer-games/{source}/{id}` (1.137.0). */
export interface ExplorerMasterGame { id: string; pgn: string; source?: string; guess?: ExplorerGameGuess; }

/** Quelle der Partie: lokaler Meister-Explorer oder lichess.org. */
export type ExplorerGameSource = 'masters' | 'lichess';

/** Kennung einer Partie im Explorer — dieselbe Regel wie der Server (`LocalExplorerClient.IsGameId`). */
export const MASTER_GAME_ID = /^[A-Za-z0-9]{8}$/;
/** Lichess-Kennung: acht Zeichen, aus der Spieler-Adresse auch zwölf (`LichessGameClient.NormalizeId`). */
export const LICHESS_GAME_ID = /^[A-Za-z0-9]{8}([A-Za-z0-9]{4})?$/;

/** Kopfzeilen eines PGN als Tabelle (`[White "Carlsen, Magnus"]`); Platzhalter wie „?“ zählen als fehlend. */
export function masterGameHeaders(pgn: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of pgn.matchAll(/^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm)) {
    const value = pgnHeaderText(m[2].replace(/\\(["\\])/g, '$1'));
    if (value) out[m[1]] = value;
  }
  return out;
}

/**
 * „Meisterpartie“ (0.980.0, `/explorer/game/masters/:id`; seit 1.137.0 auch `/explorer/game/lichess/:id` für Partien
 * von lichess.org, Quelle aus den Routendaten): eine Partie aus dem lokalen Explorer zum Nachspielen — das
 * Linkziel der Beispielpartien in der Partie-Zusammenfassung („Kosakowski – Nie (2025)“). Ohne Anmeldung, weil die
 * Zusammenfassung auch über Teilen-Links gelesen wird; die Adresse trägt nur die Kennung der Meisterpartie, nichts über
 * die Partie, von der man kommt. `?ply=` öffnet die Stellung nach so vielen Halbzügen.
 *
 * Gezeigt wird sie in der gemeinsamen Partieansicht (`SharedGameComponent`): eigene Züge landen in der eigenen Analyse.
 * Im Kopf (1.137.0) „Zug raten“: schon gerechnet → direkt zur Punktepartie; sonst „Zum Raten anfordern“ (liest die
 * Partie nötigenfalls in den Rohbestand ein, Dubletten über den Zughash) und danach der Stand.
 */
@Component({
  selector: 'app-master-game',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatCardModule, MatIconModule, MatProgressSpinnerModule, TranslatePipe, LoadErrorComponent, SharedGameComponent],
  template: `
    <div class="master-game-page">
      @if (loading()) {
        <div class="center"><mat-spinner diameter="40"></mat-spinner></div>
      } @else if (notFound()) {
        <mat-card class="empty-state not-found">
          <mat-icon>link_off</mat-icon>
          <p>{{ 'games.masterGame.notFound' | translate }}</p>
          <div class="actions"><a mat-stroked-button routerLink="/" class="to-home">{{ 'app.notFound.home' | translate }}</a></div>
        </mat-card>
      } @else if (failed()) {
        <mat-card class="load-card"><app-load-error [messageKey]="'games.loadError'" (retry)="load()" /></mat-card>
      } @else if (shown(); as g) {
        <app-shared-game [given]="g">
          <ng-container ngProjectAs="[header-action]">
            @switch (guessState()) {
              @case ('play') {
                <a mat-flat-button color="primary" class="guess-play" [routerLink]="['/guess', guess()!.gameAnalysisId]"><mat-icon>track_changes</mat-icon> {{ 'guess.jump.label' | translate }}</a>
              }
              @case ('waiting') {
                <a mat-stroked-button class="guess-list" routerLink="/guess"><mat-icon>hourglass_top</mat-icon> {{ 'games.masterGame.guessQueued' | translate }}</a>
              }
              @case ('request') {
                <button mat-stroked-button class="guess-request" [disabled]="requesting()" (click)="request()"><mat-icon>track_changes</mat-icon> {{ 'games.masterGame.guessRequest' | translate }}</button>
              }
              @case ('login') {
                <a mat-stroked-button class="guess-login" routerLink="/login" [queryParams]="{ returnUrl: returnUrl }"><mat-icon>login</mat-icon> {{ 'guess.library.requestNeedsLogin' | translate }}</a>
              }
            }
          </ng-container>
          <p review-note class="note">{{ (guessState() === 'failed' ? 'games.masterGame.guessFailed' : guess()?.analysisStatus === 'running' ? 'games.masterGame.guessRunning'
            : guessState() === 'play' ? 'games.masterGame.guessReady' : guessState() === 'waiting' ? 'games.masterGame.guessQueued' : 'games.masterGame.guessRequestHint') | translate }}</p>
        </app-shared-game>
      }
    </div>
  `,
  styles: [`
    .center { display: flex; justify-content: center; padding: 48px; }
    .not-found, .load-card { max-width: 720px; margin: 16px auto; padding: 16px; box-sizing: border-box; }
    .actions { display: flex; justify-content: center; margin-top: 8px; }
    .note { margin: 0; font-size: 0.875rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class MasterGameComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  /** Aus den Routendaten: `masters` (Vorgabe) oder `lichess`. */
  readonly source: ExplorerGameSource = (this.route.snapshot.data?.['source'] as ExplorerGameSource) ?? 'masters';
  readonly requesting = signal(false);
  /** Was der Knopf im Kopf anbietet. */
  readonly guessState = computed<'play' | 'waiting' | 'failed' | 'request' | 'login'>(() => {
    const g = this.guess();
    if (g?.gameAnalysisId && (g.analysisStatus === 'done' || g.analysisStatus === 'running')) return 'play';
    if (g?.gameAnalysisId && g.analysisStatus === 'pending') return 'waiting';
    if (g?.gameAnalysisId && g.analysisStatus === 'failed') return 'failed';
    return this.auth.isLoggedIn ? 'request' : 'login';
  });
  get returnUrl(): string { return this.router.url; }

  readonly loading = signal(true);
  readonly failed = signal(false);
  readonly notFound = signal(false);
  readonly guess = signal<ExplorerGameGuess | null>(null);
  readonly shown = signal<SharedGame | null>(null);
  private gameId = '';

  /** Die Partie für die gemeinsame Ansicht; Turnier, Ort und Jahr aus den Kopfzeilen des PGN. */
  private toShared(g: ExplorerMasterGame): SharedGame {
    const h = masterGameHeaders(g.pgn);
    // Lichess trägt als Ort die Adresse der Partie ein (und im Turniernamen die des Turniers) — keine rohen Adressen
    // zeigen, „Originalpartie öffnen“ steht im ⋮ (d13-rk-lichess-partie-rohe-url).
    const plain = (v?: string) => (v ?? '').replace(/https?:\/\/\S+/g, '').trim();
    return {
      source: this.source === 'lichess' ? 'lichess' : 'master', pgn: g.pgn, createdAt: '',
      white: personName(h['White']), black: personName(h['Black']), whiteElo: Number(h['WhiteElo']) || null, blackElo: Number(h['BlackElo']) || null,
      result: h['Result'] ?? null, year: Number(/^\d{4}/.exec(h['Date'] ?? '')?.[0]) || null,
      event: [plain(h['Event']), plain(h['Site'])].filter(Boolean).join(' · ') || null,
      sourceUrl: this.source === 'lichess' ? 'https://lichess.org/' + g.id : null,
    };
  }

  ngOnInit(): void { this.load(); }

  load(): void {
    const id = this.route.snapshot.paramMap.get('id') ?? '';
    this.failed.set(false);
    this.notFound.set(false);
    // Eine Kennung, die der Server ohnehin ablehnt, fragt gar nicht erst an.
    if (!(this.source === 'lichess' ? LICHESS_GAME_ID : MASTER_GAME_ID).test(id)) { this.notFound.set(true); this.loading.set(false); return; }
    this.loading.set(true);
    this.http.get<ExplorerMasterGame>(`/api/explorer-games/${this.source}/${id}`).subscribe({
      next: g => { this.gameId = g.id; this.guess.set(g.guess ?? null); this.shown.set(this.toShared(g)); this.loading.set(false); },
      error: (e: { status?: number } | null) => {
        // 400/404 = gibt es nicht (kein „Wiederholen“); 503/Netz/429 = Explorer gerade weg, erneut versuchen hilft.
        const status = e?.status ?? 0;
        (status === 404 || status === 400 ? this.notFound : this.failed).set(true);
        this.loading.set(false);
      },
    });
  }

  /** „Zum Raten anfordern“: der Server liest die Partie nötigenfalls ein und reiht sie zum Rechnen ein. */
  request(): void {
    if (!this.shown() || this.requesting()) return;
    this.requesting.set(true);
    this.http.post<{ analysis: { id: number; status: string }; alreadyPlayable: boolean; libraryGameId: number }>(
      `/api/explorer-games/${this.source}/${this.gameId}/request`, {}).subscribe({
      next: r => {
        this.requesting.set(false);
        this.guess.update(g => ({
          libraryGameId: r.libraryGameId, annotated: g?.annotated ?? false, gameAnalysisId: r.analysis.id, analysisStatus: r.analysis.status,
        }));
        this.snackbar.success(this.translate.instant(r.alreadyPlayable ? 'guess.library.alreadyThere' : 'guess.library.queued'));
      },
      error: err => {
        this.requesting.set(false);
        const reason = err?.error?.reason as string | undefined;
        this.snackbar.warn(reason && reason !== 'not-found'
          ? this.translate.instant('guess.upload.reason.' + reason)
          : apiErrorText(err, this.translate, 'guess.library.requestFailed'));
      },
    });
  }
}
