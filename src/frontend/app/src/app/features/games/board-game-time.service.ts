import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

export type BoardGameTimeOrigin = 'clock' | 'flat' | 'own';
export type BoardGameTimeReason = 'noDate' | 'future' | 'notOwn' | 'notClassical' | 'duplicate' | 'excluded';

/** Was eine Partie am Brett (aus einem Partieformular) als Trainingszeit zählt — Spiegel von `BoardGameTimeDto`. */
export interface BoardGameTime {
  gameId: number;
  white: string | null;
  black: string | null;
  date: string | null;
  /** 0, wenn `reason` gesetzt ist. */
  seconds: number;
  origin: BoardGameTimeOrigin;
  /** Warum sie nicht zählt; `null` = sie zählt. */
  reason: BoardGameTimeReason | null;
  duplicateOf: number | null;
  autoSeconds: number;
  autoOrigin: BoardGameTimeOrigin;
}

@Injectable({ providedIn: 'root' })
export class BoardGameTimeService {
  private http = inject(HttpClient);

  list(): Observable<BoardGameTime[]> {
    return this.http.get<BoardGameTime[]>('/api/games/board-time');
  }

  /** `null` (204) = die Partie stammt aus keinem Formular. */
  get(gameId: number): Observable<BoardGameTime | null> {
    return this.http.get<BoardGameTime | null>(`/api/games/${gameId}/board-time`);
  }

  /** `null` = wieder automatisch, 0 = nicht mitzählen. */
  set(gameId: number, minutes: number | null): Observable<BoardGameTime> {
    return this.http.put<BoardGameTime>(`/api/games/${gameId}/board-time`, { minutes });
  }
}
