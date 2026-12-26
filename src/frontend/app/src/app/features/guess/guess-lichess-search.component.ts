import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { Subject, catchError, debounceTime, map, of, switchMap } from 'rxjs';

/** Eine Partie aus `GET /api/explorer-games/lichess-search` (1.137.0). */
export interface LichessUserGame {
  id: string;
  white: string; whiteRating: number | null;
  black: string; blackRating: number | null;
  winner: string | null; speed: string | null; playedAt: string | null; opening: string | null;
}
export interface LichessUserSearch { user: string; found: boolean; games: LichessUserGame[]; }

type SearchState =
  | { kind: 'idle' } | { kind: 'loading' } | { kind: 'invalid' } | { kind: 'failed' }
  | { kind: 'done'; result: LichessUserSearch };

/** Lichess-Kontoname: wie der Server (`LichessGameClient.IsUserName`). */
export const LICHESS_USER = /^[A-Za-z0-9_-]{2,30}$/;

/**
 * „Auch auf Lichess suchen“ in der Namenssuche der Punktepartie (1.137.0, Vorgabe aus). Lichess bietet KEINE
 * Namenssuche über Meisterpartien (der Meister-Explorer sucht nur nach Stellung) — gesucht wird deshalb ein
 * Lichess-KONTO mit genau diesem Namen und dessen letzte Partien. Der Hinweis sagt das und führt für Meisterpartien
 * zur Meisterpartien-Suche. Ein Treffer öffnet die Partieseite mit „Zug raten“ / „Zum Raten anfordern“.
 */
@Component({
  selector: 'app-guess-lichess-search',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DatePipe, MatSlideToggleModule, MatProgressBarModule, MatIconModule, TranslatePipe],
  template: `
    <div class="lichess-search" [class.idle]="!on() && !query().trim()">
      <mat-slide-toggle class="toggle" [checked]="on()" (change)="on.set($event.checked)">
        {{ 'guess.lichess.toggle' | translate }}
      </mat-slide-toggle>
      @if (on()) {
        <p class="muted small hint">{{ 'guess.lichess.hint' | translate }}
          <a routerLink="/master-games">{{ 'guess.lichess.masterSearch' | translate }}</a></p>
        @switch (state().kind) {
          @case ('loading') { <mat-progress-bar mode="indeterminate" /> }
          @case ('invalid') { @if (query().trim()) { <p class="muted small">{{ 'guess.lichess.invalid' | translate }}</p> } }
          @case ('failed') { <p class="muted small error">{{ 'guess.lichess.failed' | translate }}</p> }
          @case ('done') {
            @if (result(); as r) {
              @if (!r.found) {
                <p class="muted small">{{ 'guess.lichess.noAccount' | translate:{ user: r.user } }}</p>
              } @else if (r.games.length === 0) {
                <p class="muted small">{{ 'guess.lichess.noGames' | translate:{ user: r.user } }}</p>
              } @else {
                <p class="small head">{{ 'guess.lichess.title' | translate:{ user: r.user } }}</p>
                <ul class="games">
                  @for (g of r.games; track g.id) {
                    <li>
                      <a [routerLink]="['/explorer/game/lichess', g.id]">{{ g.white }}@if (g.whiteRating) { ({{ g.whiteRating }}) } – {{ g.black }}@if (g.blackRating) { ({{ g.blackRating }}) }</a>
                      <span class="muted small">{{ g.winner === 'white' ? '1–0' : g.winner === 'black' ? '0–1' : '½–½' }}@if (g.playedAt) { · {{ g.playedAt | date:'mediumDate' }} }@if (g.speed) { · {{ g.speed }} }@if (g.opening) { · {{ g.opening }} }</span>
                    </li>
                  }
                </ul>
              }
            }
          }
        }
      }
    </div>
  `,
  styles: [`
    .lichess-search { margin-top: 8px; }
    .hint { margin: 4px 0 8px; }
    /* Niedrige Fenster (DESIGN 4.6): weniger Vorlauf vor der Liste. */
    @media (max-width: 768px) and (max-height: 720px) {
      .lichess-search { margin-top: 0; }
      /* d13-rk-vorlauf-boox-uebersichten: ohne Suchtext hat der Schalter nichts zu tun — er kommt mit dem ersten Buchstaben. */
      .lichess-search.idle { display: none; }
    }
    /* d14-rk-punktepartie-vorlauf-laptop: am Laptop genauso. */
    @media (min-width: 769px) and (max-height: 800px) {
      .lichess-search { margin-top: 0; }
      .lichess-search.idle { display: none; }
    }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .small { font-size: 0.8125rem; }
    .error { color: var(--rh-error); }
    .head { margin: 4px 0; font-weight: 500; }
    .games { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .games li { display: flex; flex-direction: column; gap: 1px; overflow-wrap: anywhere; }
  `],
})
export class GuessLichessSearchComponent {
  private readonly http = inject(HttpClient);

  /** Der Text aus dem Suchfeld der Liste. */
  readonly query = input('');
  /** Vorgabe aus: Lichess wird nur gefragt, wer es ausdrücklich will. */
  readonly on = signal(false);
  readonly state = signal<SearchState>({ kind: 'idle' });
  readonly result = computed(() => { const s = this.state(); return s.kind === 'done' ? s.result : null; });

  private readonly asks = new Subject<string | null | false>();

  constructor() {
    this.asks.pipe(
      debounceTime(600),
      switchMap(user => {
        if (user === false) return of<SearchState>({ kind: 'idle' });
        if (user === null) return of<SearchState>({ kind: 'invalid' });
        this.state.set({ kind: 'loading' });
        return this.http.get<LichessUserSearch>('/api/explorer-games/lichess-search', { params: new HttpParams().set('user', user) }).pipe(
          map(result => ({ kind: 'done', result }) as SearchState),
          catchError(() => of<SearchState>({ kind: 'failed' })),
        );
      }),
    ).subscribe(s => this.state.set(s));

    effect(() => {
      const q = this.query().trim();
      if (!this.on()) { this.state.set({ kind: 'idle' }); this.asks.next(false); return; }
      this.asks.next(LICHESS_USER.test(q) ? q : null);
    });
  }
}
