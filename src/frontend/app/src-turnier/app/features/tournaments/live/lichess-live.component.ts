import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { Subscription, catchError, map, of, switchMap, timer } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { EinkService } from '@rh/core/eink.service';
import { partnerSiteUrl } from '@rh/core/partner-site';
import { IconLabelDirective } from '@rh/shared/icon-label/icon-label.directive';
import { LoadingSpinnerComponent } from '@rh/shared/loading-spinner/loading-spinner.component';
import { LoadErrorComponent } from '@rh/shared/load-error/load-error.component';
import { LiveBoardCardComponent } from './live-board-card.component';
import { LiveBoardsService } from './live-boards.service';
import { LiveLostHint } from './live-lost-hint';
import { LiveMainBoard } from './live-main-board';
import { ExternalGameRow, LichessRoundPage, LiveGame, LiveStreamEvent } from './live-boards.models';
import { extErrorKey, finishedLast, isLiveGameIdFor, isLiveRoundId, readLiveBest, readLiveEval, readTurned, writeLiveEval, writeTurned } from './live-boards.util';
import { boardNumber } from './followed-live.component';

/** So oft fragt die Seite nach Runden und Partien (der Server cacht sie ohnehin) — neue Partien einer gerade beginnenden Runde. */
export const LICHESS_PAGE_POLL_MS = 120_000;
/** Höchstens so viele Bretter in EINEM Strom (Grenze des Servers, `ExternalRoundRegistry.MaxBoardsPerStream`). */
export const LICHESS_MAX_BOARDS = 12;

interface LichessBoard { key: string; id: string; white: string; black: string; game: LiveGame | null; board: number; }

/**
 * Seite „Lichess-Übertragung live“ (`/live/lichess/:roundId`, 1.068.0, Wunsch 2026-11-30: „die WM Gukesh–Sindarov steht nicht auf
 * chess-results — trotzdem auf unseren Live-Brettern ansehen“). Ohne chess-results-Turnier: Turnier, Runden und Partien kommen von
 * `GET /api/live-boards/lichess/{roundId}`, die Bretter aus EINEM Strom `/api/live-boards/external/stream` über den Hub (dieselben
 * `ext-*`-Ereignisse wie „Brett hinzufügen“ und die Live-Bretter verfolgter Spieler, ein Lichess-Strom je Runde für alle). Brett-
 * Karte, Engine-Balken (Gerätevorliebe), Vollbild und „Analysieren“ wie dort. `?fide=` (aus dem Turnierverlauf): die Partie dieses
 * Spielers zuerst und das Brett aus seiner Sicht.
 */
@Component({
  selector: 'app-lichess-live',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, IconLabelDirective, TranslatePipe, RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule, MatSlideToggleModule,
    LoadingSpinnerComponent, LoadErrorComponent, LiveBoardCardComponent],
  template: `
    <ng-template #back>
      <a mat-icon-button class="ll-back" [routerLink]="loggedIn ? '/tournaments/history' : '/tournaments/calendar'"
         [appIconLabel]="(loggedIn ? 'turnier.history.title' : 'tournamentDirectory.title') | translate">
        <mat-icon>arrow_back</mat-icon>
      </a>
    </ng-template>
    <div class="ll">
      @if (page(); as p) {
        <div class="ll-top">
          <ng-container [ngTemplateOutlet]="back" />
          <h1 class="ll-title">{{ p.tourName }}</h1>
        </div>
        <div class="ll-head">
          @if (p.rounds.length > 1) {
            <mat-form-field appearance="outline" class="ll-round" subscriptSizing="dynamic">
              <mat-label>{{ 'tournaments.live.lichess.round' | translate }}</mat-label>
              <mat-select [value]="p.roundId" (selectionChange)="goRound($event.value)">
                @for (r of p.rounds; track r.id) {
                  <mat-option [value]="r.id">{{ r.name }}@if (r.ongoing) { · {{ 'tournaments.live.ongoing' | translate }} }</mat-option>
                }
              </mat-select>
            </mat-form-field>
          } @else {
            <span class="ll-round-name">{{ p.roundName }}</span>
          }
          @if (p.ongoing) {
            <span class="ll-live"><span class="ll-dot" aria-hidden="true"></span>{{ 'tournaments.live.state.live' | translate }}</span>
          }
          <mat-slide-toggle [checked]="evalOn()" (change)="setEval($event.checked)">{{ 'tournaments.live.engineBar' | translate }}</mat-slide-toggle>
          @if (boards().length) {
          <button mat-stroked-button type="button" class="live-main" (click)="main.toggle()">
            <mat-icon>{{ main.on() ? 'grid_view' : 'featured_video' }}</mat-icon>{{ (main.on() ? 'tournaments.live.main.off' : 'tournaments.live.main.on') | translate }}
          </button>
          }
          @if (ongoingOther(); as o) {
            <a mat-stroked-button class="ll-jump" [routerLink]="['/live/lichess', o.id]" queryParamsHandling="preserve">
              <mat-icon>live_tv</mat-icon>{{ 'tournaments.live.lichess.toOngoing' | translate:{ round: o.name } }}
            </a>
          }
        </div>
        <ul class="ll-sources">
          <li><a [href]="p.url" target="_blank" rel="noopener">{{ 'tournaments.live.lichess.atLichess' | translate }}<mat-icon class="ll-ext" aria-hidden="true">open_in_new</mat-icon></a></li>
        </ul>
        @if (streamHint(); as key) {
          <p class="ll-error" role="status">{{ key | translate }}</p>
        }
        @if (boards().length) {
          <div class="ll-grid" [class.has-main]="main.id()">
            @for (b of main.boards(); track b.key) {
              @if (b.game; as g) {
                <app-live-board-card [game]="g" [board]="b.board"
                                     [flipped]="isFollowedBlack(g) !== turnedIds().has(g.id)" [turned]="turnedIds().has(g.id)" (turn)="toggleTurn(g.id)"
                                     [showEval]="evalOn()" [showBest]="evalOn() && bestOn()" [roundId]="p.roundId"
                                     [analysisUrl]="analysisUrl(p.roundId, g.id)" [followFide]="followFide(g)"
                                     [main]="main.id() === g.id" [compact]="!!main.id() && main.id() !== g.id" (pick)="main.pick(g.id)"
                                     [receivedAt]="received()[g.id] ?? 0" [now]="now()" [attr.data-game]="g.id" />
              } @else {
                <div class="ll-wait">
                  <span class="ll-wait-names">{{ b.white }} – {{ b.black }}</span>
                  <span class="ll-muted">{{ 'tournaments.live.followed.connecting' | translate }}</span>
                </div>
              }
            }
          </div>
          @if (hidden() > 0) {
            <p class="ll-muted ll-more">{{ 'tournaments.live.lichess.more' | translate:{ count: hidden() } }}</p>
          }
        } @else {
          <p class="ll-muted ll-empty"><mat-icon aria-hidden="true">live_tv</mat-icon>{{ 'tournaments.live.noGames' | translate }}</p>
        }
      } @else if (notFound()) {
        <!-- d13-t-live-lichess-429-als-nicht-gefunden: Titel und EIN Weg weiter (der Turnierkalender ist öffentlich) -->
        <div class="ll-top">
          <ng-container [ngTemplateOutlet]="back" />
          <h1 class="ll-title">{{ 'tournaments.live.lichess.title' | translate }}</h1>
        </div>
        <p class="ll-muted ll-empty"><mat-icon aria-hidden="true">live_tv</mat-icon>{{ 'tournaments.live.lichess.notFound' | translate }}</p>
        <a mat-stroked-button class="ll-calendar" routerLink="/tournaments/calendar">{{ 'tournamentDirectory.title' | translate }}</a>
      } @else if (loadError()) {
        @if (lichessBusy()) {
          <app-load-error messageKey="apiErrors.live_lichess_busy" (retry)="reload()" />
        } @else {
          <app-load-error [error]="loadError()" (retry)="reload()" />
        }
      } @else {
        <app-loading-spinner />
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .ll { max-width: 1880px; margin: 0 auto; padding: 8px 16px 24px; box-sizing: border-box; }
    .ll-top { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .ll-back { flex: none; }
    .ll-title { margin: 0; font-size: 1.4rem; font-weight: 500; min-width: 0; overflow-wrap: anywhere; }
    .ll-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 4px; }
    .ll-round { width: min(100%, 16rem); }
    .ll-round-name { font-weight: 500; }
    .ll-live { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; color: var(--rh-error, var(--mat-sys-error)); }
    .ll-dot { width: 10px; height: 10px; border-radius: 50%; background: currentColor; flex: none; }
    .ll-jump mat-icon { margin-right: 4px; }
    .ll-sources { list-style: none; margin: 4px 0 8px; padding: 0; font-size: 0.85rem; }
    .ll-sources a { color: var(--rh-accent, var(--mat-sys-primary)); text-decoration: none; display: inline-flex; align-items: center; gap: 4px;
      min-height: 24px; }
    .ll-sources a:hover { text-decoration: underline; }
    .ll-ext { font-size: 16px; width: 16px; height: 16px; flex: none; }
    .ll-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); gap: 12px; }
    .ll-grid.has-main { grid-template-columns: repeat(auto-fill, minmax(min(100%, 150px), 1fr)); gap: 8px; }
    /* Genau eine Karte (d14): sie wächst bis 640 px, so weit die Fensterhöhe reicht, statt in einer 240-px-Spalte zu stehen; linksbündig. */
    @media (min-width: 600px) {
      .ll-grid:not(.has-main):has(> :only-child) { grid-template-columns: minmax(0, min(100%, clamp(240px, calc(100dvh - 380px), 640px))); }
    }
    .ll-wait { border: 1px dashed color-mix(in srgb, currentColor 24%, transparent); border-radius: 8px; padding: 12px;
      display: flex; flex-direction: column; gap: 4px; min-height: 80px; justify-content: center; }
    .ll-wait-names { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ll-muted { color: var(--mat-sys-on-surface-variant); font-size: 0.85rem; }
    .ll-more { margin: 8px 0 0; }
    .ll-error { margin: 0 0 8px; color: var(--rh-error, var(--mat-sys-error)); font-size: 0.85rem; }
    .ll-empty { display: flex; align-items: center; gap: 8px; margin: 16px 0; }
    .ll-empty mat-icon { flex: none; }
  `],
})
export class LichessLiveComponent {
  private readonly api = inject(LiveBoardsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  /** Ziel des Zurück-Pfeils: Angemeldete kommen aus dem Turnierverlauf, Gäste aus dem Kalender. */
  readonly loggedIn = inject(AuthService).isLoggedIn;
  private readonly eink = inject(EinkService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly rookhub = partnerSiteUrl();

  readonly page = signal<LichessRoundPage | null>(null);
  readonly notFound = signal(false);
  readonly loadError = signal<unknown>(null);
  readonly fide = signal<string | null>(null);
  readonly games = signal<Record<string, LiveGame>>({});
  readonly received = signal<Partial<Record<string, number>>>({});
  readonly now = signal(Date.now());
  readonly evalOn = signal(readLiveEval());
  readonly bestOn = signal(readLiveBest());
  readonly turnedIds = signal<ReadonlySet<string>>(readTurned());
  /** Der Server lehnt die Runde ab (`ext-error`: unbekannt, Serverliste voll) oder kommt gerade nicht an sie heran — Schlüssel des Hinweises. */
  readonly streamError = signal<string | null>(null);

  /** Verbindung oder Runde abgerissen (nach der Schonfrist). */
  private readonly lost = new LiveLostHint();
  /** Hinweis über den Brettern: was der Server zur Runde meldet, sonst der Abriss. */
  readonly streamHint = computed(() => {
    const lost = this.lost.state();
    return this.streamError() ?? (lost && `tournaments.live.state.${lost}`);
  });

  private roundId = '';
  private pollSub: Subscription | null = null;
  private streamSub: Subscription | null = null;
  private streamKey = '';
  private ticker: ReturnType<typeof setInterval> | null = null;

  /**
   * Die Partien der Runde, die diese Seite zeigt UND streamt: die des Spielers aus `?fide=` zuerst, dann nach Brett, höchstens
   * {@link LICHESS_MAX_BOARDS}. Erst reihen, dann schneiden — sonst fehlte ein Spieler ab Brett 13. Die FIDE-Ids stehen in der
   * Partiezeile; nennt die Quelle dort keine, zählt der Stand aus dem Strom.
   */
  private readonly shown = computed(() => {
    const fide = this.fide();
    const live = this.games();
    const own = (r: ExternalGameRow) => {
      const g = live[r.id];
      return !!fide && [r.whiteFideId, r.blackFideId, g?.white.fideId, g?.black.fideId].includes(fide);
    };
    const games = this.page()?.games ?? [];
    return [...games.filter(own), ...games.filter(r => !own(r))].slice(0, LICHESS_MAX_BOARDS);
  });

  readonly boards = computed<LichessBoard[]>(() => {
    const live = this.games();
    const p = this.page();
    const order = p?.games ?? [];
    const list = this.shown().map(row => {
      const game = live[row.id] ?? null;
      return { key: `${p?.roundId}.${row.id}`, id: row.id, white: row.white, black: row.black, game, board: boardNumber(game, order.indexOf(row)) };
    });
    return finishedLast(list, b => !!b.game?.finished);
  });

  /** Ein Brett groß, die anderen klein darunter (1.120.0) — mit `?fide=` zuerst das Brett dieses Spielers. */
  readonly main = new LiveMainBoard(this.boards, g => !!this.followFide(g));

  /** Partien über der Strom-Grenze — die stehen bei Lichess. */
  readonly hidden = computed(() => (this.page()?.games.length ?? 0) - this.shown().length);

  /** Läuft gerade eine ANDERE Runde dieses Turniers? Dann ein Knopf dorthin. */
  readonly ongoingOther = computed(() => {
    const p = this.page();
    return p?.rounds.find(r => r.ongoing && r.id !== p.roundId) ?? null;
  });

  /** Lichess drosselt (503 mit Kennung): das sagen, statt „Prüfe die Verbindung“ — das Nachfragen läuft weiter. */
  protected readonly lichessBusy = computed(() =>
    (this.loadError() as { error?: { code?: string } } | null)?.error?.code === 'live_lichess_busy');

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const f = q.get('fide');
      this.fide.set(f && /^\d{1,12}$/.test(f) ? f : null);
      this.connect();   // anderer Spieler → andere Bretter (ohne geladene Seite oder bei gleichen Brettern passiert nichts)
    });
    this.route.paramMap.pipe(map(m => m.get('roundId') ?? ''), takeUntilDestroyed(this.destroyRef)).subscribe(id => this.open(id));
    this.destroyRef.onDestroy(() => { this.pollSub?.unsubscribe(); this.disconnect(); });
  }

  private open(roundId: string): void {
    this.roundId = roundId;
    this.page.set(null);
    this.notFound.set(false);
    this.loadError.set(null);
    this.games.set({});
    this.received.set({});
    this.streamError.set(null);
    this.disconnect();
    this.pollSub?.unsubscribe();
    if (!/^[A-Za-z0-9]{8}$/.test(roundId)) { this.notFound.set(true); return; }
    this.pollSub = timer(0, LICHESS_PAGE_POLL_MS).pipe(
      switchMap(() => this.api.lichessRound(roundId).pipe(catchError((err: unknown) => of({ err })))),
    ).subscribe(r => {
      if ('err' in r) {
        // Beim Nachfragen den letzten Stand behalten; nur ohne Stand zeigt die Seite den Fehler.
        if (this.page()) return;
        const status = (r.err as { status?: number } | null)?.status;
        if (status === 404 || status === 400) { this.notFound.set(true); this.pollSub?.unsubscribe(); }
        else this.loadError.set(r.err ?? true);
        return;
      }
      this.loadError.set(null);
      this.page.set(r);
      this.connect();
    });
  }

  reload(): void { this.open(this.roundId); }

  goRound(id: string): void {
    if (id && id !== this.roundId) void this.router.navigate(['/live/lichess', id], { queryParamsHandling: 'preserve' });
  }

  /** Strom zu den gezeigten Brettern; gleiche Bretter + gleicher Balken → die Verbindung bleibt. */
  private connect(): void {
    const p = this.page();
    const refs = this.shown().map(g => `${p!.roundId}.${g.id}`);
    // Der Schlüssel kennt keine Reihenfolge: rückt ein Brett nur nach vorn, bleibt die Verbindung.
    const key = `${this.evalOn()}|${[...refs].sort().join(',')}`;
    if (key === this.streamKey) return;
    this.disconnect();
    if (!refs.length) return;
    this.streamKey = key;
    this.streamSub = this.api.externalStream(refs, this.evalOn()).subscribe(e => this.onEvent(e));
    if (!this.ticker && !this.eink.enabled()) this.ticker = setInterval(() => this.now.set(Date.now()), 1000);
  }

  private disconnect(): void {
    this.streamSub?.unsubscribe();
    this.streamSub = null;
    this.streamKey = '';
    this.lost.reset();
    if (this.ticker) { clearInterval(this.ticker); this.ticker = null; }
  }

  private onEvent(e: LiveStreamEvent): void {
    this.lost.observe(e);
    const now = Date.now();
    switch (e.type) {
      case 'ext-snapshot':
        this.streamError.set(null);
        this.games.update(m => ({ ...m, ...Object.fromEntries(e.games.map(g => [g.id, g])) }));
        this.received.update(m => ({ ...m, ...Object.fromEntries(e.games.map(g => [g.id, now])) }));
        break;
      case 'ext-game':
        this.games.update(m => ({ ...m, [e.game.id]: e.game }));
        this.received.update(m => ({ ...m, [e.game.id]: now }));
        break;
      case 'ext-error':
        this.streamError.set(extErrorKey(e.code));
        break;
    }
  }

  /** Spielt der Spieler aus dem Verlauf (`?fide=`) Schwarz? Dann steht er unten. */
  isFollowedBlack(g: LiveGame): boolean {
    const fide = this.fide();
    return !!fide && g.black.fideId === fide && g.white.fideId !== fide;
  }

  /** Am Brett des Spielers aus `?fide=` hängt eine feste Engine an ihm — sie wandert in die nächste Runde mit. */
  followFide(g: LiveGame): string | null {
    const fide = this.fide();
    return fide && (g.white.fideId === fide || g.black.fideId === fide) ? fide : null;
  }

  setEval(on: boolean): void {
    this.evalOn.set(on);
    writeLiveEval(on);
    this.connect();
  }

  toggleTurn(gameId: string): void {
    const next = new Set(this.turnedIds());
    if (!next.delete(gameId)) next.add(gameId);
    this.turnedIds.set(next);
    writeTurned(next);
  }

  /** „Analysieren“ auf RookHubs Analysebrett; ohne Partnerseite (localhost) kein Knopf. */
  analysisUrl(roundId: string, gameId: string): string | null {
    if (!this.rookhub || !isLiveRoundId(roundId) || !isLiveGameIdFor(roundId, gameId)) return null;
    return `${this.rookhub}/analysis?live=${roundId}.${gameId}`;
  }
}
