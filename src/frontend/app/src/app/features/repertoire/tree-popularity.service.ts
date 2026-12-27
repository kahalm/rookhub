import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { Observable, map, of, switchMap } from 'rxjs';
import { LatestRequest } from '../../shared/latest-request.util';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { PrepApiService } from '../prep/prep-api.service';
import { PlayerLimit, TreePlayer, playerColor, playerFilter, playerLimit, playerPosition } from './merged-tree/tree-player.util';
import { normalizeFen } from './position-filter.util';
import { ExplorerPosition, ExplorerSettings, RepertoireExplorerService } from './repertoire-explorer.service';

/** Statistik aus den Partien EINES Spielers statt aus dem Explorer. Sein Baum kennt keine FEN, nur Zugfolgen. */
export interface PlayerSource { player: TreePlayer; mine: TrainColor; sans: readonly string[]; }

interface Loaded { position: ExplorerPosition; tooDeep: boolean; limit: PlayerLimit | null; }

/**
 * Zugstatistik der Stellung im Repertoire-Baum (wie oft wird welcher Zug dort gespielt) — dieselbe Quelle und Auswahl wie
 * im Lochfinder und im Explorer des Analysebretts. Je Stellung und Auswahl wird einmal gefragt; eine späte Antwort für
 * eine schon verlassene Stellung zählt nicht. Der Gesamtbaum kann sie auf die Partien eines Spielers umstellen.
 *
 * Je Komponente eine Instanz (`providers`), damit der Speicher mit der Seite endet.
 */
@Injectable()
export class TreePopularityService implements OnDestroy {
  private readonly explorer = inject(RepertoireExplorerService);
  private readonly prep = inject(PrepApiService);
  private readonly cache = new Map<string, Loaded>();
  /** Wessen Zahlen `position` zeigt; leer = Explorer. */
  private shownSource = '';
  private readonly request = new LatestRequest();

  readonly position = signal<ExplorerPosition | null>(null);
  /** Stellung, zu der `position` und `note` gehören. */
  readonly fen = signal<string | null>(null);
  /** Auswahl (Quelle, Datenbank, Elo, Tempo, Grenzwert), mit der `position` geholt wurde. */
  readonly settings = signal<ExplorerSettings | null>(null);
  readonly loading = signal(false);
  /** Der Spielerbaum reicht nicht bis zu dieser Stellung. */
  readonly tooDeep = signal(false);
  /** Von diesem Spieler sind nur die jüngsten Partien gezählt; `null` = alle (oder kein Spieler). */
  readonly limit = signal<PlayerLimit | null>(null);
  /** i18n-Key eines Hinweises (Token fehlt, Lichess bremst, Fehler); null = keiner. */
  readonly note = signal<string | null>(null);

  load(fen: string, from: PlayerSource | null = null): void {
    const source = from ? [from.player.id, from.player.allYears, playerColor(from.mine, from.player.role)].join('|') : '';
    // Zahlen eines anderen Spielers oder seiner anderen Farbe nie unter der neuen Auswahl zeigen, auch nicht bis die Antwort da ist.
    if (source !== this.shownSource) {
      this.position.set(null); this.note.set(null); this.tooDeep.set(false); this.limit.set(null);
      this.shownSource = source;
    }
    this.request.run(this.explorer.effectiveSettings().pipe(
      switchMap(s => {
        const key = `${normalizeFen(fen)}|${source || selectionKey(s)}`;
        const hit = this.cache.get(key);
        if (hit) return of({ r: hit, key, s });
        this.loading.set(true);
        return this.fetch(fen, s, from).pipe(map(r => ({ r, key, s })));
      }),
    ), {
      next: ({ r: loaded, key, s }) => {
        const r = loaded.position;
        this.loading.set(false);
        this.tooDeep.set(loaded.tooDeep);
        this.limit.set(loaded.limit);
        this.fen.set(fen);
        this.settings.set(s);
        if (r.status === 'ok') this.cache.set(key, loaded);
        this.note.set(r.status === 'tokenMissing' ? 'repertoire.tree.popToken'
          : r.status === 'tokenInvalid' ? 'repertoire.holes.tokenInvalid'
          : r.status === 'rateLimited' ? 'repertoire.tree.popRateLimited'
          : r.status === 'failed' ? 'repertoire.tree.popFailed'
          : null);
        this.position.set(r.status === 'ok' ? r : null);
      },
      error: err => {
        this.loading.set(false);
        this.fen.set(fen);
        this.tooDeep.set(false);
        this.note.set(from && (err as { status?: number })?.status === 404 ? 'repertoire.mergedTree.player.gone' : 'repertoire.tree.popFailed');
        this.position.set(null);
      },
    });
  }

  private fetch(fen: string, s: ExplorerSettings, from: PlayerSource | null): Observable<Loaded> {
    if (!from) return this.explorer.position(fen, s).pipe(map(position => ({ position, tooDeep: false, limit: null })));
    const filter = playerFilter(from.player);
    return this.prep.tree$(from.player.id, { all: false, twin: false, years: filter.years }, playerColor(from.mine, from.player.role), from.sans, filter)
      .pipe(map(tree => ({ position: playerPosition(tree), tooDeep: tree.tooDeep === true, limit: playerLimit(tree) })));
  }

  ngOnDestroy(): void { this.request.cancel(); }
}

/** Auswahl als Schlüssel — Meister haben keine Elo-/Tempo-Filter. */
function selectionKey(s: ExplorerSettings): string {
  return s.database === 'masters'
    ? `${s.source}|masters`
    : `${s.source}|lichess|${s.ratings.join(',')}|${s.speeds.join(',')}`;
}
