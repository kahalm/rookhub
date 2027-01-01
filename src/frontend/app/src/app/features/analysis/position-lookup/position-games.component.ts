import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, Subject, Subscription, debounceTime, of, switchMap, catchError, map } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PositionGame, PositionSearchService, isStartPosition } from './position-search.service';
import {
  EXPLORER_RATINGS, EXPLORER_SPEEDS, ExplorerGame, RepertoireExplorerService, readExplorerSettings,
} from '../../repertoire/repertoire-explorer.service';
import { plyOfFen } from '../../explorer/explorer-game.util';
import { localStore, readRaw, writeRaw } from '../../../core/local-json-store';
import { formatCount } from '../../../shared/format/count';
import { formatResult } from '../../../shared/format/result';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { numberedMove } from '../../../shared/chess/move-number';

export type GamesSource = 'library' | 'mine' | 'lichess' | 'masters';
export const GAMES_SOURCES: readonly GamesSource[] = ['library', 'mine', 'lichess', 'masters'];
const SOURCE_KEY = 'rookhub_position_games_source';
/** Elo-Untergrenze im RookHub-Bestand (beide Spieler). */
export const LIBRARY_MIN_ELO: readonly number[] = [0, 2000, 2200, 2400, 2600];
/** „Ab Jahr" im RookHub-Bestand. */
export const LIBRARY_FROM_YEAR: readonly number[] = [0, 1950, 1990, 2010, 2020];
/** Beim Durchklicken nicht jede Stellung fragen: erst wenn das Brett so lange steht. */
export const GAMES_DEBOUNCE_MS = 350;
const PAGE = 20;

interface FetchResult { rows: GameRow[]; total: number | null; capped: boolean; hasMore: boolean; unplayable: boolean; }

/** Eine Zeile der Liste — RookHub- und Lichess-Partien in derselben Form. */
interface GameRow {
  key: string;
  players: string;
  /** Ergebnis, Jahr, Turnier — bleibt, wie es ist („Rd1“ im Turniernamen ist eine Runde, kein Turmzug). */
  meta: string;
  /** Der nächste Zug mit Nummer, englisch; erst die Anzeige setzt die Figurenbuchstaben. */
  next: string;
  /** Interner Link (RookHub-Seite); `null` = keine Seite. */
  link: string | null;
  queryParams: Record<string, number> | null;
  external: string | null;
}

/**
 * „In welchen Partien?" am Analysebrett (1.139.0): Partien, die durch die aktuelle Stellung gehen. Quellen wie im
 * Eröffnungsbuch: RookHub-Bestand (Rohbestand/Meisterpartien, Stellungsindex der Punktepartie), eigene analysierte
 * Partien, Lichess und die Lichess-Meisterdatenbank (über den vorhandenen Explorer). Filter je Quelle: Elo und Zeitraum
 * im RookHub-Bestand, Elo-Stufen und Tempo bei Lichess. Die Suche läuft beim Server, kommt seitenweise (20) und wird beim
 * Durchklicken erst nach einer kurzen Pause gestellt; eine überholte Anfrage wird abbestellt.
 */
@Component({
  selector: 'app-position-games',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatProgressSpinnerModule, MatSelectModule, TranslatePipe, SanPipe],
  template: `
    <div class="pg">
      <div class="pg-sources" role="radiogroup" [attr.aria-label]="'positionGames.source' | translate">
        @for (s of sources; track s) {
          <button type="button" class="pg-chip" role="radio" [class.on]="source() === s" [attr.aria-checked]="source() === s"
                  (click)="setSource(s)">{{ 'positionGames.sources.' + s | translate }}</button>
        }
      </div>
      @if (source() === 'library') {
        <div class="pg-filters">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="pg-min-elo">
            <mat-label>{{ 'positionGames.minElo' | translate }}</mat-label>
            <mat-select [value]="minElo()" (selectionChange)="minElo.set($event.value); reload()">
              @for (e of minElos; track e) { <mat-option [value]="e">{{ e ? e + '+' : ('positionGames.any' | translate) }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="pg-from-year">
            <mat-label>{{ 'positionGames.fromYear' | translate }}</mat-label>
            <mat-select [value]="fromYear()" (selectionChange)="fromYear.set($event.value); reload()">
              @for (y of fromYears; track y) { <mat-option [value]="y">{{ y || ('positionGames.any' | translate) }}</mat-option> }
            </mat-select>
          </mat-form-field>
        </div>
      } @else if (source() === 'lichess') {
        <div class="pg-filters pg-wrap">
          @for (r of ratings; track r) {
            <button type="button" class="pg-chip small" [class.on]="lichessRatings().includes(r)" (click)="toggleRating(r)">{{ r }}+</button>
          }
        </div>
        <div class="pg-filters pg-wrap">
          @for (s of speeds; track s) {
            <button type="button" class="pg-chip small" [class.on]="lichessSpeeds().includes(s)" (click)="toggleSpeed(s)">{{ 'repertoire.holes.speed.' + s | translate }}</button>
          }
        </div>
      }
      <div class="pg-hint">{{ 'positionGames.hint.' + source() | translate }}</div>

      @if (start()) {
        <div class="pg-muted">{{ 'positionGames.start' | translate }}</div>
      } @else if (loading()) {
        <div class="pg-muted"><mat-spinner diameter="16" /> {{ 'positionGames.loading' | translate }}</div>
      } @else if (error()) {
        <div class="pg-muted pg-error" role="alert">{{ 'positionGames.error' | translate }}
          <button mat-button type="button" (click)="reload()">{{ 'positionGames.retry' | translate }}</button></div>
      } @else if (rows().length === 0) {
        <div class="pg-muted">{{ 'positionGames.none' | translate }}</div>
      } @else {
        @if (total() != null) {
          <div class="pg-count">{{ (capped() ? 'positionGames.countCapped' : total() === 1 ? 'positionGames.countOne' : 'positionGames.count') | translate:{ count: num(total()!) } }}</div>
        }
        <ul class="pg-list">
          @for (r of rows(); track r.key) {
            <li [class.rh-tile]="r.link">
              @if (r.link) {
                <a class="pg-players rh-tile-target" [routerLink]="r.link" [queryParams]="r.queryParams">{{ r.players }}</a>
              } @else {
                <span class="pg-players">{{ r.players }}</span>
              }
              @if (r.external) {
                <a class="pg-ext" [href]="r.external" target="_blank" rel="noopener" [attr.aria-label]="'games.masterGame.onLichess' | translate"
                   [title]="'games.masterGame.onLichess' | translate"><mat-icon>open_in_new</mat-icon></a>
              }
              <span class="pg-meta">{{ r.meta }}@if (r.next) {{{ r.meta ? ' · ' : '' }}{{ r.next | san:'text' }}}</span>
            </li>
          }
        </ul>
        @if (hasMore()) {
          <button mat-button type="button" class="pg-more" (click)="more()" [disabled]="loadingMore()">
            @if (loadingMore()) { <mat-spinner diameter="14" /> } @else { <mat-icon>expand_more</mat-icon> }
            {{ 'positionGames.more' | translate }}
          </button>
        }
        @if (source() === 'library' && hasUnplayable()) {
          <a mat-button class="pg-guess" routerLink="/guess" [queryParams]="{ fen: fen(), scope: 'all' }">
            <mat-icon>casino</mat-icon> {{ 'positionGames.request' | translate }}</a>
        }
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .pg-sources, .pg-filters { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 6px; align-items: center; }
    /* Platz für die schwebende Beschriftung über dem Rahmen (ragt rund 6 px hoch; der Abstand der Quellen-Reihe fällt mit diesem zusammen). */
    .pg-filters:has(> mat-form-field) { gap: 8px; margin: 14px 0 8px; }
    .pg-filters > mat-form-field { flex: 0 1 160px; min-width: 120px; }
    .pg-chip { font: inherit; font-size: .82rem; color: inherit; background: none; border: 1px solid color-mix(in srgb, currentColor 25%, transparent); border-radius: 14px; padding: 3px 10px; cursor: pointer; min-height: 30px; }
    .pg-chip.small { font-size: .75rem; padding: 1px 8px; min-height: 26px; }
    .pg-chip.on { background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); border-color: transparent; }
    .pg-hint { font-size: .78rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin-bottom: 6px; }
    .pg-muted { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); display: flex; align-items: center; gap: 8px; font-size: .88rem; }
    .pg-error { color: var(--rh-error); }
    .pg-count { font-size: .82rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin-bottom: 4px; }
    .pg-list { list-style: none; margin: 0; padding: 0; }
    .pg-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; padding: 4px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent); }
    .pg-players { font-size: .88rem; overflow-wrap: anywhere; }
    .pg-meta { font-size: .76rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); flex-basis: 100%; }
    .pg-ext { color: var(--rh-accent); }
    .pg-ext mat-icon { font-size: 14px; width: 14px; height: 14px; vertical-align: middle; }
    .pg-more, .pg-guess { margin-top: 4px; }
    /* Das Lichess-Symbol steht dann neben beiden Textzeilen, sonst machte sein 44-px-Ziel die Zeile doppelt so hoch. */
    @media (pointer: coarse) {
      .pg-list li { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 0; align-content: center; min-height: 44px; box-sizing: border-box; }
      .pg-players, .pg-meta { grid-column: 1; }
      .pg-ext { grid-column: 2; grid-row: 1 / 3; align-self: center; display: grid; place-items: center; min-width: 44px; min-height: 44px; }
    }
  `],
})
export class PositionGamesComponent {
  readonly fen = input('');

  private readonly api = inject(PositionSearchService);
  private readonly explorer = inject(RepertoireExplorerService);
  private readonly translate = inject(TranslateService);

  /** Zahl in der Sprache der Oberfläche gruppiert („10.000“, DESIGN 5.13). */
  num(n: number): string { return formatCount(n, this.translate.currentLang()); }

  readonly sources = GAMES_SOURCES;
  readonly minElos = LIBRARY_MIN_ELO;
  readonly fromYears = LIBRARY_FROM_YEAR;
  readonly ratings = EXPLORER_RATINGS.filter(r => r > 0);
  readonly speeds = EXPLORER_SPEEDS;

  readonly source = signal<GamesSource>(readSource());
  readonly minElo = signal(0);
  readonly fromYear = signal(0);
  readonly lichessRatings = signal<number[]>(readExplorerSettings().ratings);
  readonly lichessSpeeds = signal<string[]>(readExplorerSettings().speeds);

  readonly rows = signal<GameRow[]>([]);
  readonly total = signal<number | null>(null);
  readonly capped = signal(false);
  readonly hasMore = signal(false);
  readonly hasUnplayable = signal(false);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly error = signal(false);
  readonly start = computed(() => isStartPosition(this.fen()));

  private readonly requests = new Subject<void>();
  private moreSub: Subscription | null = null;

  constructor() {
    this.requests.pipe(
      debounceTime(GAMES_DEBOUNCE_MS),
      switchMap(() => {
        const fen = this.fen();
        if (!fen || isStartPosition(fen)) return of(null);
        this.loading.set(true);
        return this.fetch(fen, 0).pipe(catchError(() => of(undefined)));
      }),
      takeUntilDestroyed(inject(DestroyRef)),
    ).subscribe(res => {
      this.loading.set(false);
      this.moreSub?.unsubscribe();
      this.loadingMore.set(false);
      if (res === undefined) { this.error.set(true); return; }
      this.error.set(false);
      this.apply(res, false);
    });
    // Jede neue Stellung (und der erste Wert) stellt eine Anfrage — gebündelt über die Pause oben.
    effect(() => { this.fen(); this.requests.next(); });
  }

  setSource(s: GamesSource): void {
    if (this.source() === s) return;
    this.source.set(s);
    writeRaw(localStore(), SOURCE_KEY, s);
    this.reload();
  }

  toggleRating(r: number): void {
    const cur = this.lichessRatings();
    const next = cur.includes(r) ? cur.filter(x => x !== r) : [...cur, r].sort((a, b) => a - b);
    if (next.length) { this.lichessRatings.set(next); this.reload(); }
  }

  toggleSpeed(s: string): void {
    const cur = this.lichessSpeeds();
    const next = cur.includes(s) ? cur.filter(x => x !== s) : [...cur, s];
    if (next.length) { this.lichessSpeeds.set(next); this.reload(); }
  }

  reload(): void {
    this.rows.set([]);
    this.total.set(null);
    this.requests.next();
  }

  more(): void {
    const fen = this.fen();
    this.loadingMore.set(true);
    this.moreSub?.unsubscribe();
    this.moreSub = this.fetch(fen, this.rows().length).subscribe({
      next: res => { this.loadingMore.set(false); if (fen === this.fen()) this.apply(res, true); },
      error: () => this.loadingMore.set(false),
    });
  }

  private fetch(fen: string, skip: number): Observable<FetchResult> {
    const src = this.source();
    if (src === 'library' || src === 'mine') {
      return this.api.games(fen, { source: src, minElo: this.minElo() || null, fromYear: this.fromYear() || null, skip, take: PAGE })
        .pipe(map(r => ({
          rows: r.games.map(g => libraryRow(g, src)),
          total: r.total, capped: r.totalCapped, hasMore: r.hasMore,
          unplayable: r.games.some(g => !g.path),
        })));
    }
    // Lichess / Lichess-Meister: der vorhandene Explorer („eine Handvoll Partien“, keine Seiten).
    const ply = plyOfFen(fen) + 1;
    return this.explorer.effectiveSettings().pipe(
      switchMap(s => this.explorer.games(fen, {
        ...s, database: src === 'masters' ? 'masters' : 'lichess', ratings: this.lichessRatings(), speeds: this.lichessSpeeds(),
      })),
      map(r => {
        // Gedrosselt, Schlüssel fehlt, Lichess weg: ein Fehler, nicht „keine Partien“.
        if (r.status !== 'ok') throw new Error(r.status);
        return { rows: (r.games ?? []).map(g => explorerRow(g, ply)), total: null, capped: false, hasMore: false, unplayable: false };
      }),
    );
  }

  private apply(res: FetchResult | null, append: boolean): void {
    if (!res) { this.rows.set([]); this.total.set(null); this.hasMore.set(false); return; }
    this.rows.set(append ? [...this.rows(), ...res.rows.filter(r => !this.rows().some(x => x.key === r.key))] : res.rows);
    this.total.set(res.total);
    this.capped.set(res.capped);
    this.hasMore.set(res.hasMore);
    this.hasUnplayable.set(append ? this.hasUnplayable() || res.unplayable : res.unplayable);
  }
}

function readSource(): GamesSource {
  const s = readRaw(localStore(), SOURCE_KEY);
  return (GAMES_SOURCES as readonly string[]).includes(s ?? '') ? s as GamesSource : 'library';
}

function name(n: string | null, elo: number | null): string {
  const who = n?.trim() || '?';
  return elo ? `${who} (${elo})` : who;
}

/** RookHub-Partie → Zeile. Halbzug der Stellung → „12…Sf6“ steht als Zug-Hinweis hinter der Meta-Zeile. */
export function libraryRow(g: PositionGame, src: 'library' | 'mine'): GameRow {
  const moveNo = Math.floor(g.ply / 2) + 1;
  const next = g.nextSan ? numberedMove(moveNo, g.ply % 2 === 0, g.nextSan) : '';
  const meta = [formatResult(g.result), g.year, g.event].filter(x => x != null && x !== '').join(' · ');
  return {
    key: `${src}:${g.id}`,
    players: `${name(g.white, g.whiteElo)} – ${name(g.black, g.blackElo)}`,
    meta,
    next,
    link: g.path,
    queryParams: g.path ? { ply: g.ply } : null,
    external: null,
  };
}

/** Lichess-/Meisterpartie aus dem Explorer → Zeile; Link wie im Eröffnungsbuch (RookHub-Seite, Lichess daneben). */
export function explorerRow(g: ExplorerGame, ply: number): GameRow {
  const res = g.winner === 'white' ? '1–0' : g.winner === 'black' ? '0–1' : '½–½';
  return {
    key: `x:${g.id}`,
    players: `${name(g.white, g.whiteRating)} – ${name(g.black, g.blackRating)}`,
    meta: [res, g.date].filter(Boolean).join(' · '),
    next: '',
    link: g.url ? `/explorer/game/lichess/${g.id}` : g.path ?? null,
    queryParams: g.url || g.path ? { ply } : null,
    external: g.url,
  };
}
