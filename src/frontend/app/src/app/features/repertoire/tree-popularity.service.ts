import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { switchMap } from 'rxjs';
import { LatestRequest } from '../../shared/latest-request.util';
import { normalizeFen } from './position-filter.util';
import { ExplorerPosition, ExplorerSettings, RepertoireExplorerService } from './repertoire-explorer.service';

/**
 * Zugstatistik der Stellung im Repertoire-Baum (wie oft wird welcher Zug dort gespielt) — dieselbe Quelle und Auswahl wie
 * im Lochfinder und im Explorer des Analysebretts. Je Stellung und Auswahl wird einmal gefragt; eine späte Antwort für
 * eine schon verlassene Stellung zählt nicht.
 *
 * Je Komponente eine Instanz (`providers`), damit der Speicher mit der Seite endet.
 */
@Injectable()
export class TreePopularityService implements OnDestroy {
  private readonly explorer = inject(RepertoireExplorerService);
  private readonly cache = new Map<string, ExplorerPosition>();
  private readonly request = new LatestRequest();

  readonly position = signal<ExplorerPosition | null>(null);
  /** Stellung, zu der `position` und `note` gehören. */
  readonly fen = signal<string | null>(null);
  /** Auswahl (Quelle, Datenbank, Elo, Tempo, Grenzwert), mit der `position` geholt wurde. */
  readonly settings = signal<ExplorerSettings | null>(null);
  readonly loading = signal(false);
  /** i18n-Key eines Hinweises (Token fehlt, Lichess bremst, Fehler); null = keiner. */
  readonly note = signal<string | null>(null);

  load(fen: string): void {
    this.request.run(this.explorer.effectiveSettings().pipe(
      switchMap(s => {
        const key = `${normalizeFen(fen)}|${selectionKey(s)}`;
        const hit = this.cache.get(key);
        if (hit) return [{ r: hit, key, s }];
        this.loading.set(true);
        return this.explorer.position(fen, s).pipe(switchMap(r => [{ r, key, s }]));
      }),
    ), {
      next: ({ r, key, s }) => {
        this.loading.set(false);
        this.fen.set(fen);
        this.settings.set(s);
        if (r.status === 'ok') this.cache.set(key, r);
        this.note.set(r.status === 'tokenMissing' ? 'repertoire.tree.popToken'
          : r.status === 'tokenInvalid' ? 'repertoire.holes.tokenInvalid'
          : r.status === 'rateLimited' ? 'repertoire.tree.popRateLimited'
          : r.status === 'failed' ? 'repertoire.tree.popFailed'
          : null);
        this.position.set(r.status === 'ok' ? r : null);
      },
      error: () => {
        this.loading.set(false);
        this.fen.set(fen);
        this.note.set('repertoire.tree.popFailed');
        this.position.set(null);
      },
    });
  }

  ngOnDestroy(): void { this.request.cancel(); }
}

/** Auswahl als Schlüssel — Meister haben keine Elo-/Tempo-Filter. */
function selectionKey(s: ExplorerSettings): string {
  return s.database === 'masters'
    ? `${s.source}|masters`
    : `${s.source}|lichess|${s.ratings.join(',')}|${s.speeds.join(',')}`;
}
