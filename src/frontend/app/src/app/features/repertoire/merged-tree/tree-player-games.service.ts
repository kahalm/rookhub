import { Location } from '@angular/common';
import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { Observable } from 'rxjs';
import { LatestRequest } from '../../../shared/latest-request.util';
import { PrepApiService } from '../../prep/prep-api.service';
import type { TreeGame, TreeGames } from '../../prep/prep.models';
import type { PlayerSource } from '../tree-popularity.service';
import { playerColor, playerFilter } from './tree-player.util';

/** Partien je Seite. */
export const GAMES_PAGE = 20;

/** So weit wird nach der Partie aus der Adresse geblättert (neu geladene Seite). */
export const SEEK_MAX = 10 * GAMES_PAGE;

/** Merker im Verlaufseintrag: diese Seite hat ihn selbst angelegt, „Zurück“ darf ihn also verlassen. */
const OPENED = 'treeGames';

/**
 * Partien des gewählten Spielers, die die Stellung des Gesamtbaums erreichen: Liste, Blättern und die offene Partie.
 *
 * Was offen ist, steht in der Adresse (`games=1`, `game=<Schlüssel>`), damit auch die Zurück-Geste Partie und Liste schließt.
 * Je Seite eine Instanz (`providers`).
 */
@Injectable()
export class TreePlayerGamesService implements OnDestroy {
  private readonly prep = inject(PrepApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly location = inject(Location);
  private readonly request = new LatestRequest();
  private source: PlayerSource | null = null;
  /** Wozu `games` gehört. */
  private key = '';

  readonly listOpen = signal(false);
  readonly gameKey = signal<string | null>(null);

  readonly games = signal<readonly TreeGame[]>([]);
  readonly total = signal(0);
  readonly tooDeep = signal(false);
  /** Ältere Partien als `since` sind nicht geladen, die Liste endet also nicht mit seiner ersten. */
  readonly limited = signal(false);
  readonly since = signal<string | null>(null);
  /** Die erste Seite ist da. */
  readonly loaded = signal(false);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly error = signal<unknown>(null);
  readonly moreFailed = signal(false);
  readonly remaining = computed(() => Math.max(0, this.total() - this.games().length));

  /** Die offene Partie; `null`, solange die Liste lädt oder wenn sie die Partie nicht (zum Öffnen) enthält. */
  readonly game = computed((): TreeGame | null => {
    const key = this.listOpen() ? this.gameKey() : null;
    return (key && this.games().find(g => g.key === key && g.pgn)) || null;
  });

  /** Die Adresse nennt eine Partie, die in den geladenen fehlt. */
  readonly gameMissing = computed(() => this.listOpen() && !!this.gameKey() && this.loaded() && !this.loadingMore() && !this.game());

  // ─── Laden ───

  load(source: PlayerSource): void {
    const { player, mine, sans } = source;
    const key = [player.id, player.allYears, playerColor(mine, player.role), sans.join(' ')].join('|');
    this.source = source;
    if (key === this.key) return;
    this.key = key;
    this.games.set([]);
    this.total.set(0);
    this.tooDeep.set(false);
    this.limited.set(false);
    this.since.set(null);
    this.loaded.set(false);
    this.loadingMore.set(false);
    this.moreFailed.set(false);
    this.error.set(null);
    this.loading.set(true);
    this.request.run(this.page(source, 0), {
      next: r => {
        this.loading.set(false);
        this.games.set(r.games);
        this.total.set(r.total);
        this.tooDeep.set(r.tooDeep === true);
        this.limited.set(r.limited === true);
        this.since.set(r.since ?? null);
        this.loaded.set(true);
      },
      error: err => {
        this.loading.set(false);
        this.key = '';   // die nächste Anfrage zu derselben Stellung fragt neu
        this.error.set(err ?? true);
      },
    });
  }

  retry(): void { if (this.source) this.load(this.source); }

  more(): void {
    if (!this.source || !this.loaded() || this.loadingMore() || this.remaining() === 0) return;
    this.loadingMore.set(true);
    this.moreFailed.set(false);
    this.request.run(this.page(this.source, this.games().length), {
      next: r => {
        const seen = new Set(this.games().map(g => g.key));
        this.loadingMore.set(false);
        const fresh = r.games.filter(g => !seen.has(g.key));
        this.games.update(list => [...list, ...fresh]);
        // Eine Seite ohne Neues heißt: mehr gibt es nicht, egal was die Zahl vorher sagte.
        this.total.set(fresh.length > 0 ? r.total : this.games().length);
      },
      error: () => { this.loadingMore.set(false); this.moreFailed.set(true); },
    });
  }

  /** Weiterblättern, bis die Partie aus der Adresse da ist; gibt es sie nicht, bleibt die Liste. */
  findGame(): void {
    const seek = !this.moreFailed() && this.remaining() > 0 && this.games().length < SEEK_MAX && !this.games().some(g => g.key === this.gameKey());
    if (seek) this.more(); else this.drop('game');
  }

  private page({ player, mine, sans }: PlayerSource, skip: number): Observable<TreeGames> {
    const filter = playerFilter(player);
    return this.prep.treeGames$(player.id, { all: false, twin: false, years: filter.years }, playerColor(mine, player.role), sans, filter, skip, GAMES_PAGE);
  }

  // ─── Öffnen und Schließen ───

  onParams(p: ParamMap): void {
    this.listOpen.set(p.get('games') === '1');
    this.gameKey.set(p.get('game'));
  }

  openList(): void { this.navigate({ games: 1 }, 'list'); }
  openGame(key: string): void { this.navigate({ game: key }, 'game'); }
  closeList(): void { this.close('list'); }
  closeGame(): void { this.close('game'); }

  /** Ohne einen Schritt im Verlauf: der Spieler ist abgewählt oder die Partie aus der Adresse gibt es nicht. */
  drop(what: 'list' | 'game'): void {
    if (what === 'list') this.listOpen.set(false);   // nicht erst, wenn der Router fertig ist: sonst lädt die Liste noch einmal
    this.navigate(what === 'list' ? { games: null, game: null } : { game: null });
  }

  /** Den eigenen Verlaufseintrag verlassen; führt keiner her (Adresse direkt geöffnet, seither gezogen), die Adresse ersetzen. */
  private close(what: 'list' | 'game'): void {
    if ((this.location.getState() as Record<string, unknown> | null)?.[OPENED] === what) this.location.back();
    else this.drop(what);
  }

  private navigate(queryParams: Record<string, unknown>, opened?: 'list' | 'game'): void {
    this.router.navigate([], {
      relativeTo: this.route, queryParams, queryParamsHandling: 'merge', scroll: 'manual',
      ...(opened ? { state: { [OPENED]: opened } } : { replaceUrl: true }),
    });
  }

  ngOnDestroy(): void { this.request.cancel(); }
}
