import { Injectable, inject } from '@angular/core';
import { Observable, defer, finalize, of, share, switchMap, tap, timeout, timer } from 'rxjs';
import { PositionCommentsResult, RepertoireScope, RepertoireService } from '../../../core/repertoire.service';
import { LIST_TIMEOUT_MS } from '../position-repertoires.component';
import { requestKey } from './merged-tree.util';

/** So lange muss eine Stellung stehen, bevor nach ihren Kommentaren gefragt wird: beim Durchklicken liest der Server nichts umsonst. */
export const COMMENTS_DELAY_MS = 400;
/** So viele Antworten merkt sich die Seite. */
const CACHE_MAX = 100;

/** Kommentare der Repertoires zu einer Stellung. Der Server liest dafür PGN; wer dieselbe Stellung braucht, teilt sich die Antwort. */
@Injectable()
export class PositionNotesService {
  private readonly api = inject(RepertoireService);
  private readonly cache = new Map<string, PositionCommentsResult>();
  private readonly running = new Map<string, Observable<PositionCommentsResult>>();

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
    return defer(() => (this.cache.has(requestKey(fen, scope)) ? of(0) : timer(COMMENTS_DELAY_MS)).pipe(switchMap(() => this.get(fen, scope))));
  }

  /** Die Repertoires haben sich geändert. */
  clear(): void {
    this.cache.clear();
    this.running.clear();
  }

  /** Nur Vollständiges merken. */
  private remember(key: string, r: PositionCommentsResult): void {
    if (r.pendingRepertoires > 0) return;
    this.cache.set(key, r);
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
  }
}
