import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { OwnYearReview, YearReview, YearReviewSettings, YearReviewWinOption } from './year-review.models';

const API = '/api/year-review';

@Injectable({ providedIn: 'root' })
export class YearReviewService {
  private readonly http = inject(HttpClient);

  own(year: number): Observable<OwnYearReview> { return this.http.get<OwnYearReview>(`${API}/${year}`); }
  /** Meldet die Zeitzone (Tagesstunden) und stößt fällige Abrufe bei chess.com, Lichess und FIDE an. */
  refresh(year: number, timeZone: string | null): Observable<{ pending: boolean }> {
    return this.http.post<{ pending: boolean }>(`${API}/${year}/refresh`, { timeZone });
  }
  saveSettings(year: number, settings: YearReviewSettings): Observable<OwnYearReview> {
    return this.http.put<OwnYearReview>(`${API}/${year}/settings`, settings);
  }
  wins(year: number): Observable<YearReviewWinOption[]> { return this.http.get<YearReviewWinOption[]>(`${API}/${year}/wins`); }
  share(year: number, enabled: boolean): Observable<{ token: string | null }> {
    return this.http.put<{ token: string | null }>(`${API}/${year}/share`, { enabled });
  }
  shared(token: string): Observable<YearReview> { return this.http.get<YearReview>(`${API}/shared/${encodeURIComponent(token)}`); }
}

/** Vorgabe der Seite: das laufende Jahr, im Januar das vorige. */
export function defaultReviewYear(now = new Date()): number {
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
}

/** Das Dashboard zeigt den Einstieg nur vom 1. Dezember bis 31. Januar. */
export function reviewSeasonYear(now = new Date()): number | null {
  return now.getMonth() === 11 || now.getMonth() === 0 ? defaultReviewYear(now) : null;
}
