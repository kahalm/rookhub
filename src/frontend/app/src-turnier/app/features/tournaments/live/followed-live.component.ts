import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { Subject, Subscription, catchError, of, startWith, switchMap, timer } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { EinkService } from '@rh/core/eink.service';
import { partnerSiteUrl } from '@rh/core/partner-site';
import { IconLabelDirective } from '@rh/shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '@rh/shared/load-error/load-error.component';
import { LiveBoardCardComponent } from './live-board-card.component';
import { LiveLostHint } from './live-lost-hint';
import { LiveMainBoard } from './live-main-board';
import { LiveBoardsService } from './live-boards.service';
import { FollowedLiveGame, LiveGame, LiveStreamEvent } from './live-boards.models';
import { extErrorKey, finishedLast, isLiveGameIdFor, isLiveRoundId, readLiveBest, readLiveEval, readTurned, writeLiveEval, writeTurned } from './live-boards.util';

/** So oft fragt die Seite, wer gerade spielt (der Server frischt seinen Index ohnehin höchstens alle 3 min auf). */
export const FOLLOWED_POLL_MS = 120_000;

interface FollowedBoard {
  key: string;
  info: FollowedLiveGame;
  game: LiveGame | null;
  board: number;
  caption: string;
}

/**
 * Live-Bretter verfolgter Spieler (1.066.0, Wunsch 2026-11-30: „ich folge Sindarov und sehe die WM-Partie nirgends“): spielt man
 * selbst, ein Freund oder ein verfolgter Spieler gerade in einer offiziellen Lichess-Übertragung, erscheint die Partie hier live —
 * Abschnitt auf der Startseite (Kalender, nur angemeldet, nur mit Treffern) und eigene Seite `/live/followed`. Wer spielt, sagt der
 * Server (`GET /api/live-boards/followed`, gemeinsamer Index, alle {@link FOLLOWED_POLL_MS} neu gefragt); die Bretter kommen aus
 * EINEM Strom `/api/live-boards/external/stream` über den Hub wie „Brett hinzufügen“ (ein Lichess-Strom je Runde für alle).
 * Brett-Karte, Engine-Balken (Gerätevorliebe wie die Live-Bretter), Vollbild und „Analysieren“ sind dieselben wie dort.
 */
@Component({
  selector: 'app-followed-live',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, RouterLink, MatButtonModule, MatIconModule, MatSlideToggleModule, LoadErrorComponent, LiveBoardCardComponent],
  template: `
    @if (boards().length) {
      <section class="fl" [class.fl-page]="page()" [attr.aria-label]="'tournaments.live.followed.title' | translate">
        <div class="fl-head">
          @if (!page()) {
            <h2 class="fl-title"><mat-icon aria-hidden="true">live_tv</mat-icon>{{ 'tournaments.live.followed.title' | translate }}</h2>
          }
          <mat-slide-toggle [checked]="evalOn()" (change)="setEval($event.checked)">{{ 'tournaments.live.engineBar' | translate }}</mat-slide-toggle>
          @if (!page()) {
            <a mat-stroked-button class="fl-open" routerLink="/live/followed">
              <mat-icon>open_in_full</mat-icon>{{ 'tournaments.live.followed.open' | translate }}
            </a>
          }
        </div>
        @if (page()) {
          <button mat-stroked-button type="button" class="fl-main" (click)="main.toggle()">
            <mat-icon>{{ main.on() ? 'grid_view' : 'featured_video' }}</mat-icon>{{ (main.on() ? 'tournaments.live.main.off' : 'tournaments.live.main.on') | translate }}
          </button>
        }
        <ul class="fl-sources">
          @for (s of sources(); track s.roundId) {
            <li><a [href]="s.url" target="_blank" rel="noopener">{{ s.tourName }} · {{ s.roundName }}<mat-icon class="fl-ext" aria-hidden="true">open_in_new</mat-icon></a></li>
          }
        </ul>
        @if (streamHint(); as key) {
          <p class="fl-state" role="status">{{ key | translate }}</p>
        }
        <div class="fl-grid" [class.has-main]="main.id()">
          @for (b of main.boards(); track b.key) {
            @if (b.game; as g) {
              <app-live-board-card [game]="g" [board]="b.board" [caption]="b.caption" [reserveSub]="true"
                                   [flipped]="b.info.followedIsBlack !== turnedIds().has(g.id)" [turned]="turnedIds().has(g.id)" (turn)="toggleTurn(g.id)"
                                   [showEval]="evalOn()" [showBest]="evalOn() && bestOn()" [roundId]="b.info.roundId"
                                   [analysisUrl]="analysisUrl(b.info.roundId, g.id)"
                                   [main]="main.id() === g.id" [compact]="!!main.id() && main.id() !== g.id" (pick)="main.pick(g.id)" [followFide]="(b.info.followedIsBlack ? g.black : g.white).fideId"
                                   [receivedAt]="received()[g.id] ?? 0" [now]="now()" [attr.data-game]="g.id" />
            } @else {
              <div class="fl-wait">
                <span class="fl-wait-names">{{ b.info.white }} – {{ b.info.black }}</span>
                <span class="fl-muted">{{ b.caption }} · {{ (errors()[b.info.roundId] ?? 'tournaments.live.followed.connecting') | translate }}</span>
              </div>
            }
          }
        </div>
        @if (more() > 0) {
          <p class="fl-muted fl-more">{{ 'tournaments.live.followed.more' | translate:{ count: more() } }}</p>
        }
      </section>
    } @else if (page() && loaded()) {
      <p class="fl-muted fl-empty"><mat-icon aria-hidden="true">live_tv</mat-icon>{{ 'tournaments.live.followed.none' | translate }}</p>
      <!-- d13-t-live-verfolgt-leer-ohne-weg: verfolgen geht im Turnierverlauf — genau eine Aktion (DESIGN 5.10) -->
      <a mat-stroked-button class="fl-track" routerLink="/tournaments/history"><mat-icon>person_add</mat-icon>{{ 'turnier.history.track.add' | translate }}</a>
    } @else if (page() && loadError()) {
      <app-load-error [error]="loadError()" (retry)="retry.next()" />
    }
  `,
  styles: [`
    :host { display: block; }
    .fl { margin: 0 0 16px; }
    .fl-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 4px; }
    .fl-title { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 1.15rem; font-weight: 500; flex: 1 1 auto; min-width: 0; }
    .fl-title mat-icon { color: var(--rh-success, var(--mat-sys-primary)); flex: none; }
    .fl-page .fl-head { justify-content: flex-start; }
    .fl-open mat-icon { margin-right: 4px; }
    .fl-sources { list-style: none; margin: 0 0 8px; padding: 0; font-size: 0.85rem; display: flex; flex-direction: column; gap: 2px; }
    .fl-sources a { color: var(--rh-accent, var(--mat-sys-primary)); text-decoration: none; display: inline-flex; align-items: center; gap: 4px;
      overflow-wrap: anywhere; min-height: 24px; }
    .fl-sources a:hover { text-decoration: underline; }
    .fl-ext { font-size: 16px; width: 16px; height: 16px; flex: none; }
    .fl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); gap: 12px; }
    .fl-grid.has-main { grid-template-columns: repeat(auto-fill, minmax(min(100%, 150px), 1fr)); gap: 8px; }
    .fl-main { margin-bottom: 8px; }
    .fl-wait { border: 1px dashed color-mix(in srgb, currentColor 24%, transparent); border-radius: 8px; padding: 12px;
      display: flex; flex-direction: column; gap: 4px; min-height: 80px; justify-content: center; }
    .fl-wait-names { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fl-muted { color: var(--mat-sys-on-surface-variant); font-size: 0.85rem; }
    .fl-state { color: var(--rh-error, var(--mat-sys-error)); margin: 0 0 8px; }
    .fl-more { margin: 8px 0 0; }
    .fl-empty { display: flex; align-items: center; gap: 8px; margin: 16px 0; }
    .fl-empty mat-icon { flex: none; }
  `],
})
export class FollowedLiveComponent {
  /** Eigene Seite `/live/followed` (Überschrift steht dort als h1; ohne Treffer ein leiser Hinweis statt nichts). */
  readonly page = input(false);

  private readonly api = inject(LiveBoardsService);
  private readonly auth = inject(AuthService);
  private readonly eink = inject(EinkService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly rookhub = partnerSiteUrl();

  readonly followed = signal<FollowedLiveGame[]>([]);
  readonly more = signal(0);
  /** Der Server hat mindestens einmal geantwortet — erst dann heißt eine leere Liste „niemand spielt“. */
  readonly loaded = signal(false);
  readonly loadError = signal<unknown>(null);
  protected readonly retry = new Subject<void>();
  /** Verbindung oder Runde abgerissen (nach der Schonfrist). */
  private readonly lost = new LiveLostHint();
  readonly games = signal<Record<string, LiveGame>>({});
  readonly received = signal<Partial<Record<string, number>>>({});
  /** Runden, die der Server gerade nicht liefert (`ext-error`) — Schlüssel des Hinweises je Runde. */
  readonly errors = signal<Partial<Record<string, string>>>({});
  readonly now = signal(Date.now());
  readonly evalOn = signal(readLiveEval());
  readonly bestOn = signal(readLiveBest());
  readonly turnedIds = signal<ReadonlySet<string>>(readTurned());

  private streamSub: Subscription | null = null;
  private streamKey = '';
  private ticker: ReturnType<typeof setInterval> | null = null;

  /** Die gefundenen Partien in Server-Reihenfolge, fertige hinten (wie auf den Live-Brettern). */
  readonly boards = computed<FollowedBoard[]>(() => {
    const live = this.games();
    const list = this.followed().map((info, i) => {
      const game = live[info.gameId] ?? null;
      return { key: `${info.roundId}.${info.gameId}`, info, game, board: boardNumber(game, i), caption: `${info.tourName} · ${info.roundName}` };
    });
    return finishedLast(list, b => !!b.game?.finished);
  });

  /** Die gezeigten Bretter bekommen gerade nichts Neues: Grund der Quelle zu einem laufenden Brett, sonst der Abriss.
   *  Bretter ohne Stand nennen ihren Grund selbst. */
  readonly streamHint = computed(() => {
    const errors = this.errors();
    const stale = this.boards().find(b => b.game && !b.game.finished && errors[b.info.roundId]);
    const lost = this.lost.state();
    return (stale && errors[stale.info.roundId]) ?? (lost && `tournaments.live.state.${lost}`);
  });

  /** Ein Brett groß, die anderen klein darunter (1.120.0) — nur auf der eigenen Seite, nicht im Kalender. */
  readonly main = new LiveMainBoard(this.boards, () => false, () => this.page());

  /** Je Runde ein Link zur Übertragung. */
  readonly sources = computed(() => {
    const seen = new Set<string>();
    return this.followed().filter(g => !seen.has(g.roundId) && !!seen.add(g.roundId))
      .map(g => ({ roundId: g.roundId, tourName: g.tourName, roundName: g.roundName, url: roundLink(g) }));
  });

  constructor() {
    // Nur angemeldet: der Abgleich braucht das Konto (eigene Kennung, Freunde, verfolgte Spieler).
    if (this.auth.isLoggedIn) {
      this.retry.pipe(
        startWith(undefined),
        switchMap(() => timer(0, FOLLOWED_POLL_MS)),
        switchMap(() => this.api.followed().pipe(catchError((err: unknown) => of({ err })))),
        takeUntilDestroyed(this.destroyRef),
      ).subscribe(r => {
        if ('err' in r) {                        // letzten Stand behalten, nächster Versuch beim nächsten Takt
          if (!this.loaded()) this.loadError.set(r.err ?? true);
          return;
        }
        this.loaded.set(true);
        this.loadError.set(null);
        this.followed.set(r.games);
        this.more.set(r.more);
        this.connect();
      });
    }
    this.destroyRef.onDestroy(() => this.disconnect());
  }

  /** Strom zu den gefundenen Brettern; ändert sich nichts (gleiche Bretter, gleicher Balken), bleibt die Verbindung. */
  private connect(): void {
    const refs = this.followed().map(g => `${g.roundId}.${g.gameId}`);
    const key = `${this.evalOn()}|${refs.join(',')}`;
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
    this.errors.set({});
    this.lost.reset();
    if (this.ticker) { clearInterval(this.ticker); this.ticker = null; }
  }

  private onEvent(e: LiveStreamEvent): void {
    this.lost.observe(e);
    const now = Date.now();
    switch (e.type) {
      case 'ext-error':
        this.errors.update(m => ({ ...m, [e.round]: extErrorKey(e.code) }));
        break;
      case 'ext-snapshot':
        this.errors.update(m => ({ ...m, [e.round]: undefined }));
        this.games.update(m => ({ ...m, ...Object.fromEntries(e.games.map(g => [g.id, g])) }));
        this.received.update(m => ({ ...m, ...Object.fromEntries(e.games.map(g => [g.id, now])) }));
        break;
      case 'ext-game':
        this.games.update(m => ({ ...m, [e.game.id]: e.game }));
        this.received.update(m => ({ ...m, [e.game.id]: now }));
        break;
    }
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

  /** „Analysieren“ auf RookHubs Analysebrett (wie die Live-Bretter); ohne Partnerseite (localhost) kein Knopf. */
  analysisUrl(roundId: string, gameId: string): string | null {
    if (!this.rookhub || !isLiveRoundId(roundId) || !isLiveGameIdFor(roundId, gameId)) return null;
    return `${this.rookhub}/analysis?live=${roundId}.${gameId}`;
  }
}

/** Brettnummer aus dem Lichess-Tag „6.1“ (Teil nach dem Punkt; ohne Punkt ist die Zahl die Runde), sonst die Lage in der Liste. */
export function boardNumber(game: LiveGame | null, index: number): number {
  const n = Number(game?.boardTag?.split('.')[1]);
  return Number.isInteger(n) && n > 0 ? n : index + 1;
}

/** Link zur Runde bei Lichess (aus dem Partie-Link: alles bis zur Runden-Kennung). */
function roundLink(g: FollowedLiveGame): string {
  const i = g.url.lastIndexOf('/');
  return i > 0 && g.url.slice(i + 1) === g.gameId ? g.url.slice(0, i) : g.url;
}

/** Eigene Seite `/live/followed`: dieselben Bretter, breit wie die Live-Bretter. */
@Component({
  selector: 'app-followed-live-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, RouterLink, MatButtonModule, MatIconModule, IconLabelDirective, FollowedLiveComponent],
  template: `
    <div class="fl-pagewrap">
      <div class="fl-top">
        <a mat-icon-button class="fl-back" routerLink="/tournaments/calendar" [appIconLabel]="'tournamentDirectory.title' | translate">
          <mat-icon>arrow_back</mat-icon>
        </a>
        <h1>{{ 'tournaments.live.followed.title' | translate }}</h1>
      </div>
      <app-followed-live [page]="true" />
    </div>
  `,
  styles: [`
    .fl-pagewrap { max-width: 1880px; margin: 0 auto; padding: 8px 16px 24px; box-sizing: border-box; }
    .fl-top { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
    .fl-back { flex: none; }
    h1 { margin: 0; min-width: 0; font-size: 1.4rem; font-weight: 500; }
  `],
})
export class FollowedLivePageComponent {}
