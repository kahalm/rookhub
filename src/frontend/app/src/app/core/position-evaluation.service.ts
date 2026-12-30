import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

/** Bewertung einer Stellung aus Sicht von Weiß: Hundertstelbauern oder Matt in n Zügen (negativ = Schwarz setzt matt). */
export interface PositionEvaluation {
  cp?: number | null;
  mate?: number | null;
  depth: number;
  /** Fertige Partie-Analyse, Lichess-Download oder im Browser dieses Kontos gerechnet. */
  source: 'analysis' | 'lichess' | 'browser';
  /** Nicht bei `analysis`. */
  engine?: string | null;
}

/** Gespeicherte Bewertungen einzelner Stellungen (`/api/position-evaluations`). */
@Injectable({ providedIn: 'root' })
export class PositionEvaluationService {
  private readonly http = inject(HttpClient);
  private readonly url = '/api/position-evaluations';

  /** Stellungen ohne Wert fehlen in der Antwort. */
  lookup(fens: readonly string[]): Observable<(PositionEvaluation & { fen: string })[]> {
    return this.http.post<(PositionEvaluation & { fen: string })[]>(`${this.url}/lookup`, { fens });
  }

  save(fen: string, { cp, mate, depth, engine }: PositionEvaluation): Observable<void> {
    return this.http.put<void>(this.url, { fen, cp, mate, depth, engine });
  }
}
