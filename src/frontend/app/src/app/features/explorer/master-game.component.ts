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
import { SummaryGameBoardComponent, SummaryJump } from '../games/summary/summary-game-board.component';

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
 * Brett, Blättern, Zugliste, Engine und „+“ kommen vom Seitenbrett der Zusammenfassung (`SummaryGameBoardComponent`).
 * Im Kopf (1.137.0) „Zug raten“: schon gerechnet → direkt zur Punktepartie; sonst „Zum Raten anfordern“ (liest die
 * Partie nötigenfalls in den Rohbestand ein, Dubletten über den Zughash) und danach der Stand.
 */
@Component({
  selector: 'app-master-game',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatCardModule, MatIconModule, MatProgressSpinnerModule, TranslatePipe, LoadErrorComponent, SummaryGameBoardComponent],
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
      } @else if (game(); as g) {
        <mat-card class="head-card">
          <h1 class="players"><strong>{{ head().white || '?' }}</strong>@if (head().whiteElo) { <span class="elo">({{ head().whiteElo }})</span> }
            – <strong>{{ head().black || '?' }}</strong>@if (head().blackElo) { <span class="elo">({{ head().blackElo }})</span> }
            @if (head().result) { <span class="result">{{ head().result }}</span> }</h1>
          <div class="meta-line">
            <p class="meta">{{ (source === 'lichess' ? 'games.masterGame.lichessTitle' : 'games.masterGame.title') | translate }}@if (head().meta) { · {{ head().meta }} }</p>
            @if (source === 'lichess') {
              <a class="external small" [href]="'https://lichess.org/' + g.id" target="_blank" rel="noopener">
                {{ 'games.masterGame.onLichess' | translate }}<mat-icon class="ext">open_in_new</mat-icon></a>
            }
          </div>
          <div class="guess">
            @switch (guessState()) {
              @case ('play') {
                <a mat-flat-button color="primary" class="guess-play" [routerLink]="['/guess', g.guess!.gameAnalysisId]">
                  <mat-icon>track_changes</mat-icon> {{ 'guess.jump.label' | translate }}
                </a>
                @if (g.guess?.analysisStatus === 'running') {
                  <span class="muted small">{{ 'games.masterGame.guessRunning' | translate }}</span>
                }
              }
              @case ('waiting') {
                <a mat-stroked-button class="guess-list" routerLink="/guess">
                  <mat-icon>hourglass_top</mat-icon> {{ 'games.masterGame.guessQueued' | translate }}
                </a>
              }
              @case ('failed') {
                <span class="muted small guess-failed">{{ 'games.masterGame.guessFailed' | translate }}</span>
              }
              @case ('request') {
                <button mat-stroked-button class="guess-request" [disabled]="requesting()" (click)="request()">
                  <mat-icon>track_changes</mat-icon> {{ 'games.masterGame.guessRequest' | translate }}
                </button>
                <span class="muted small">{{ 'games.masterGame.guessRequestHint' | translate }}</span>
              }
              @case ('login') {
                <a mat-stroked-button class="guess-login" routerLink="/login" [queryParams]="{ returnUrl: returnUrl }">
                  <mat-icon>login</mat-icon> {{ 'guess.library.requestNeedsLogin' | translate }}
                </a>
              }
            }
          </div>
        </mat-card>
        <div class="board"><app-summary-game-board [pgn]="g.pgn" [jump]="jump" [flow]="true" /></div>
      }
    </div>
  `,
  styles: [`
    .master-game-page { max-width: 720px; margin: 0 auto; padding: 16px; }
    .center { display: flex; justify-content: center; padding: 48px; }
    .head-card, .load-card { padding: 16px; }
    @media (max-width: 599.98px) { .head-card, .load-card { padding: 12px; } }
    .players { font-size: 1.1rem; font-weight: 400; margin: 0; overflow-wrap: anywhere; }
    .elo { color: var(--mat-sys-on-surface-variant); margin-left: 4px; }
    .result { margin-left: 8px; white-space: nowrap; }
    /* Der Link steht neben den Angaben, nicht bei „Zug raten“: dort machte er angemeldet eine dritte Zeile, und die
       Zugleiste unter dem Brett rutschte am Laptop aus dem Bild. */
    .meta-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 12px; margin-top: 4px; }
    .meta { flex: 1 1 0; min-width: min(100%, 240px); color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; margin: 0; overflow-wrap: anywhere; }
    .actions { display: flex; justify-content: center; margin-top: 8px; }
    .guess { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 12px; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .small { font-size: 0.8125rem; }
    .external { display: inline-flex; align-items: center; gap: 2px; margin-left: auto; color: var(--rh-accent); }
    .external .ext { font-size: 14px; width: 14px; height: 14px; }
    .board { margin-top: 16px; }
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
    const g = this.game()?.guess;
    if (g?.gameAnalysisId && (g.analysisStatus === 'done' || g.analysisStatus === 'running')) return 'play';
    if (g?.gameAnalysisId && g.analysisStatus === 'pending') return 'waiting';
    if (g?.gameAnalysisId && g.analysisStatus === 'failed') return 'failed';
    return this.auth.isLoggedIn ? 'request' : 'login';
  });
  get returnUrl(): string { return this.router.url; }

  readonly loading = signal(true);
  readonly failed = signal(false);
  readonly notFound = signal(false);
  readonly game = signal<ExplorerMasterGame | null>(null);
  /** Startstellung aus `?ply=` (Halbzüge ab Partieanfang); ohne den Parameter die Anfangsstellung. */
  jump: SummaryJump | null = null;

  /** Kopf der Seite aus den Kopfzeilen des PGN: Spieler, Elo, Ergebnis, „Turnier · Ort · Jahr“. */
  readonly head = computed(() => {
    const h = masterGameHeaders(this.game()?.pgn ?? '');
    const result = h['Result'] === '1/2-1/2' ? '½–½' : (h['Result'] ?? '').replace('-', '–');
    const year = /^\d{4}/.exec(h['Date'] ?? '')?.[0] ?? '';
    // Lichess trägt als Ort die Adresse der Partie ein (und im Turniernamen die des Turniers) — keine rohen Adressen
    // zeigen, „auf Lichess öffnen“ steht daneben (d13-rk-lichess-partie-rohe-url).
    const plain = (v?: string) => (v ?? '').replace(/https?:\/\/\S+/g, '').trim();
    return {
      white: personName(h['White']), black: personName(h['Black']), whiteElo: h['WhiteElo'] ?? '', blackElo: h['BlackElo'] ?? '',
      result: result === '*' ? '' : result,
      meta: [plain(h['Event']), plain(h['Site']), year].filter(Boolean).join(' · '),
    };
  });

  ngOnInit(): void {
    const ply = Number(this.route.snapshot.queryParamMap.get('ply'));
    if (Number.isInteger(ply) && ply > 0) this.jump = { ply };
    this.load();
  }

  load(): void {
    const id = this.route.snapshot.paramMap.get('id') ?? '';
    this.failed.set(false);
    this.notFound.set(false);
    // Eine Kennung, die der Server ohnehin ablehnt, fragt gar nicht erst an.
    if (!(this.source === 'lichess' ? LICHESS_GAME_ID : MASTER_GAME_ID).test(id)) { this.notFound.set(true); this.loading.set(false); return; }
    this.loading.set(true);
    this.http.get<ExplorerMasterGame>(`/api/explorer-games/${this.source}/${id}`).subscribe({
      next: g => { this.game.set(g); this.loading.set(false); },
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
    const g = this.game();
    if (!g || this.requesting()) return;
    this.requesting.set(true);
    this.http.post<{ analysis: { id: number; status: string }; alreadyPlayable: boolean; libraryGameId: number }>(
      `/api/explorer-games/${this.source}/${g.id}/request`, {}).subscribe({
      next: r => {
        this.requesting.set(false);
        this.game.set({ ...g, guess: {
          libraryGameId: r.libraryGameId, annotated: g.guess?.annotated ?? false,
          gameAnalysisId: r.analysis.id, analysisStatus: r.analysis.status,
        } });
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
