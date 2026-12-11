import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

/** Eine Partie durch die Stellung (`GET /api/position-search/games`, 1.139.0). */
export interface PositionGame {
  id: number;
  white: string | null;
  black: string | null;
  whiteElo: number | null;
  blackElo: number | null;
  result: string | null;
  event: string | null;
  year: number | null;
  /** Halbzug, an dem die Partie die Stellung erreicht. */
  ply: number;
  /** Der dort gespielte Zug. */
  nextSan: string | null;
  /** Seite in RookHub (`/guess/…`, `/games/…`); `null` = noch nicht gerechnet. */
  path: string | null;
}

export interface PositionGamesResult {
  source: 'library' | 'mine';
  total: number;
  totalCapped: boolean;
  hasMore: boolean;
  games: PositionGame[];
}

export interface PositionGamesQuery {
  source: 'library' | 'mine';
  minElo?: number | null;
  fromYear?: number | null;
  skip?: number;
  take?: number;
}

export interface PositionBookDiagram { diagramId: number; page: number; label: string | null; }
/** Eine Buchpartie durch die Stellung (1.142.0). `page`/`diagramId` = nächstes Diagramm der Partie; `null` = Buch öffnen. */
export interface PositionBookGame {
  gameId: number;
  white: string | null;
  black: string | null;
  event: string | null;
  year: number | null;
  ply: number;
  page: number | null;
  diagramId: number | null;
}
export interface PositionBook {
  ebookId: number;
  title: string;
  author: string;
  year: number | null;
  /** Diagramme mit dieser Stellung. */
  hits: number;
  diagrams: PositionBookDiagram[];
  /** Buchpartien durch die Stellung (1.142.0) und die ersten davon. */
  gameHits: number;
  games: PositionBookGame[];
}
export interface PositionBooksResult {
  totalBooks: number;
  totalDiagrams: number;
  totalGames: number;
  truncated: boolean;
  /** Buchpartien, die noch auf den Stellungsindex warten. */
  gamesIndexPending: number;
  books: PositionBook[];
}

/** Stellungssuche des Analysebretts (1.139.0): „In welchen Partien?" und „In welchen Büchern?" — beide begrenzt. */
@Injectable({ providedIn: 'root' })
export class PositionSearchService {
  private readonly http = inject(HttpClient);

  games(fen: string, q: PositionGamesQuery): Observable<PositionGamesResult> {
    const params: Record<string, string> = { fen, source: q.source, skip: String(q.skip ?? 0), take: String(q.take ?? 20) };
    if (q.minElo) params['minElo'] = String(q.minElo);
    if (q.fromYear) params['fromYear'] = String(q.fromYear);
    return this.http.get<PositionGamesResult>('/api/position-search/games', { params });
  }

  books(fen: string): Observable<PositionBooksResult> {
    return this.http.get<PositionBooksResult>('/api/position-search/books', { params: { fen } });
  }
}

const START_BOARD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

/** Grundstellung? Dort beginnt jede Partie, und jedes Eröffnungsbuch zeigt sie — eine Liste sagt nichts. */
export function isStartPosition(fen: string | null | undefined): boolean {
  return (fen ?? '').trim().split(/\s+/)[0] === START_BOARD;
}
