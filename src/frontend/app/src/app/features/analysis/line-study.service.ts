import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, ReplaySubject, defer, finalize, switchMap } from 'rxjs';
import { AnalysisTreeDto } from './analysis-tree';

/** „Ohne Engine analysieren" (0.855.0): der eigene Zugbaum zu einer Partie — `GET/PUT /api/line-studies`. */
export interface LineStudy {
  id: number;
  gameKey: string;
  startFen: string;
  title: string | null;
  tree: AnalysisTreeDto;
  current: number;
  /** Engine eingeschaltet — erst dann liefert `evals` Zahlen. */
  revealed: boolean;
  analyzed: number;
  total: number;
}

/** Bewertung der Stellung NACH Knoten `index` des gespeicherten Baums (-1 = Ausgangsstellung), Weiß-Sicht. */
export interface LineStudyNodeEval {
  index: number;
  cp?: number | null;
  mate?: number | null;
  bestUci?: string | null;
  depth: number;
}

export interface LineStudyEvals {
  revealed: boolean;
  analyzed: number;
  total: number;
  nodes: LineStudyNodeEval[];
}

/**
 * Kennung einer Partie für den Baum: Ausgangsstellung + Züge der Partie, gehasht (FNV-1a, 2 × 32 Bit). Dieselbe Partie aus
 * „Meine Partien", der Vereinsliste oder einem Teilen-Link landet so im selben Baum — und eine andere nie.
 */
export function lineStudyKey(startFen: string, ucis: readonly string[]): string {
  const text = startFen.trim().split(/\s+/).slice(0, 4).join(' ') + '|' + ucis.join(' ');
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return 'g:' + h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + ':' + ucis.length;
}

@Injectable({ providedIn: 'root' })
export class LineStudyService {
  private readonly http = inject(HttpClient);
  /** Laufendes Speichern je Kennung: es kann von der Seite davor stammen (Speichern beim Verlassen). */
  private readonly running = new Map<string, ReplaySubject<void>>();

  /** Läuft zu dieser Partie gerade ein Speichern? */
  saving(gameKey: string): boolean { return this.running.has(gameKey); }

  /** `analyze: false` = nur lesen, die Engine nicht damit beschäftigen (Export). Läuft zur selben Partie noch ein Speichern, wird
   *  erst danach gelesen: sonst bekäme die nächste Seite den Stand davor und ersetzte beim ersten Zug den neueren. */
  get(gameKey: string, opts: { analyze?: boolean } = {}): Observable<LineStudy> {
    return defer(() => {
      const before = this.running.get(gameKey);
      if (before) return before.pipe(switchMap(() => this.get(gameKey, opts)));
      const params = new HttpParams().set('key', gameKey);
      return this.http.get<LineStudy>('/api/line-studies', { params: opts.analyze === false ? params.set('analyze', false) : params });
    });
  }

  /** `createOnly` (F2-002): nur anlegen — gibt es den Baum schon, antwortet der Server 409 statt ihn zu ersetzen. */
  save(req: { gameKey: string; startFen: string; title: string | null; tree: AnalysisTreeDto; current: number; createOnly?: boolean }): Observable<LineStudy> {
    return defer(() => {
      const done = new ReplaySubject<void>(1);
      this.running.set(req.gameKey, done);
      return this.http.put<LineStudy>('/api/line-studies', req).pipe(finalize(() => {
        if (this.running.get(req.gameKey) === done) this.running.delete(req.gameKey);
        done.next();
        done.complete();
      }));
    });
  }

  /** Baum an seiner Partie (= seiner Hauptlinie) ablegen; eine vorhandene Analyse bleibt und bekommt das Neue dazu. `null` = nichts Eigenes. */
  merge(req: { startFen: string; title: string | null; tree: AnalysisTreeDto; current: number }): Observable<LineStudy | null> {
    return this.http.post<LineStudy | null>('/api/line-studies/merge', req);
  }

  reveal(id: number): Observable<LineStudy> {
    return this.http.post<LineStudy>(`/api/line-studies/${id}/reveal`, {});
  }

  evals(id: number): Observable<LineStudyEvals> {
    return this.http.get<LineStudyEvals>(`/api/line-studies/${id}/evals`);
  }
}
