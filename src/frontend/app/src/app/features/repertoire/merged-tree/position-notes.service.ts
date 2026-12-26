import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Observable, defer, finalize, of, share, switchMap, tap, timeout, timer } from 'rxjs';
import { PositionCommentsResult, PositionMark, RepertoireScope, RepertoireService } from '../../../core/repertoire.service';
import { LatestRequest } from '../../../shared/latest-request.util';
import { LIST_TIMEOUT_MS } from '../position-repertoires.component';
import { requestKey } from './merged-tree.util';

/** So lange muss eine Stellung stehen, bevor nach ihren Zeichen gefragt wird: beim Durchklicken liest der Server nichts umsonst. */
export const MARKS_DELAY_MS = 400;
/** So viele Antworten merkt sich die Seite. */
const CACHE_MAX = 100;

/**
 * Kommentare und Zeichen der Repertoires zu einer Stellung. Beides steht in EINER Antwort, für die der Server PGN liest; wer
 * dieselbe Stellung braucht (Zugliste, „Kommentare zur Stellung“), teilt sie sich.
 */
@Injectable()
export class PositionNotesService {
  private readonly api = inject(RepertoireService);
  private readonly cache = new Map<string, PositionCommentsResult>();
  private readonly running = new Map<string, Observable<PositionCommentsResult>>();
  private readonly request = new LatestRequest();
  private shown = '';
  /** Zählt mit, was sich im Gemerkten ändert: `known` ist sonst nicht beobachtbar. */
  private readonly version = signal(0);

  constructor() { inject(DestroyRef).onDestroy(() => this.request.cancel()); }

  /** Zeichen an den Zügen der gezeigten Stellung; leer, bis sie da sind. */
  readonly marks = signal<readonly PositionMark[]>([]);

  get(fen: string, scope: RepertoireScope): Observable<PositionCommentsResult> {
    return defer(() => {
      const key = requestKey(fen, scope), known = this.cache.get(key);
      if (known) return of(known);
      let run = this.running.get(key);
      if (!run) {
        const started: Observable<PositionCommentsResult> = this.api.positionComments(fen, scope).pipe(
          timeout(LIST_TIMEOUT_MS),
          // Eine Antwort von vor `clear` gehört nicht mehr ins Gemerkte.
          tap(r => { if (this.running.get(key) === started) this.remember(key, r); }),
          finalize(() => { if (this.running.get(key) === started) this.running.delete(key); }),
          share(),
        );
        this.running.set(key, run = started);
      }
      return run;
    });
  }

  /** Wie `get`, fragt aber erst, wenn die Stellung kurz steht. Schon Gelesenes kommt sofort. */
  getSoon(fen: string, scope: RepertoireScope): Observable<PositionCommentsResult> {
    return defer(() => (this.cache.has(requestKey(fen, scope)) ? of(0) : timer(MARKS_DELAY_MS)).pipe(switchMap(() => this.get(fen, scope))));
  }

  /** Schon gelesene Zeichen einer Stellung, ohne zu fragen; der Zugpfad zeigt, was in der Liste davor stand. */
  known(fen: string, scope: RepertoireScope): readonly PositionMark[] {
    this.version();
    return this.cache.get(requestKey(fen, scope))?.marks ?? [];
  }

  /** Zeichen zu dieser Stellung holen; `null` = keine zeigen. */
  showMarks(fen: string, scope: RepertoireScope | null): void {
    const key = scope ? requestKey(fen, scope) : '';
    if (key === this.shown) return;
    this.shown = key;
    this.request.cancel();
    this.marks.set([]);
    if (!scope) return;
    this.request.run(this.getSoon(fen, scope), {
      next: r => this.marks.set(r.marks),
      error: () => { this.shown = ''; },   // ohne Zeichen geht es auch; die nächste Stellung fragt neu
    });
  }

  /** Die Repertoires haben sich geändert. */
  clear(): void {
    this.cache.clear();
    this.version.update(v => v + 1);
    this.running.clear();
    this.request.cancel();
    this.shown = '';
  }

  /** Nur Vollständiges merken. */
  private remember(key: string, r: PositionCommentsResult): void {
    if (r.pendingRepertoires > 0) return;
    this.cache.set(key, r);
    this.version.update(v => v + 1);
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
  }
}
