import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { CheckOnline, CheckSpeed } from './game-check.service';

/** Einstellung von „Partien als Wiederholung“ (`/api/repertoires/counted-games/settings`). */
export interface CountSettings {
  enabled: boolean;
  /** Partien ab diesem Tag zählen; `null`, solange es aus ist. */
  since: string | null;
  speeds: CheckSpeed[];
  online: boolean;
  /** Im Profil steht kein Name für Lichess oder chess.com. */
  withoutNames: boolean;
  lastRunAt: string | null;
  repertoires: { id: number; name: string; counts: boolean }[];
}

export interface CountRun { games: number; pending: number; online: CheckOnline[]; }

export interface CountedMove {
  /** Halbzug in der Partie (1 = erster Zug). */
  ply: number;
  san: string;
  /** Der gelernte Zug, wenn ein anderer gespielt wurde. */
  expected: string | null;
  right: boolean;
  levelBefore: number; levelAfter: number;
  dueAt: string;
}

export interface CountedGame {
  id: number;
  /** Gespeicherte Partie; `null` = nur auf der Plattform, dann mit `url`. */
  gameId: number | null;
  url: string | null;
  white: string | null; black: string | null; result: string | null;
  color: 'w' | 'b';
  playedAt: string;
  counted: boolean;
  right: number; wrong: number;
  /** Nur Stellungen, deren Lernstand sich geändert hat. */
  moves: CountedMove[];
  /** Nach „Nicht werten“/„Doch werten“: so viele blieben, weil sie seither geübt wurden. */
  kept: number;
}

/** „Partien als Wiederholung“ (Issue #91): was in einer Partie gespielt wurde, ändert den Lernstand der Stellung. */
@Injectable({ providedIn: 'root' })
export class CountedGamesService {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/repertoires/counted-games';

  settings(): Observable<CountSettings> { return this.http.get<CountSettings>(`${this.base}/settings`); }

  save(s: CountSettings): Observable<CountSettings> {
    return this.http.put<CountSettings>(`${this.base}/settings`, {
      enabled: s.enabled, speeds: s.speeds, online: s.online, excluded: s.repertoires.filter(r => !r.counts).map(r => r.id),
    });
  }

  run(): Observable<CountRun> { return this.http.post<CountRun>(`${this.base}/run`, {}); }

  list(skip = 0): Observable<{ total: number; games: CountedGame[] }> {
    return this.http.get<{ total: number; games: CountedGame[] }>(this.base, { params: { skip } });
  }

  setCounted(id: number, counted: boolean): Observable<CountedGame> { return this.http.put<CountedGame>(`${this.base}/${id}`, { counted }); }
}
