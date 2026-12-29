import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { parseYmd } from '../../../shared/date-field/locale-date-adapter';

/** Spiegel von `RepertoireGameCheckService.Speeds` (C#). */
export const CHECK_SPEEDS = ['bullet', 'blitz', 'rapid', 'classical', 'daily', 'unknown'] as const;
export type CheckSpeed = (typeof CHECK_SPEEDS)[number];

/** `own` = selbst abgewichen, `opponent` = der Gegner zog etwas, das fehlt, `end` = das Repertoire hört auf. */
export type SpotKind = 'own' | 'opponent' | 'end';

export interface CheckGame {
  /** Gespeicherte Partie; `null` = nur geholt, dann mit `url`. */
  id: number | null;
  url?: string | null;
  /** Halbzug der Abweichung in dieser Partie. */
  ply: number;
  white: string | null; black: string | null; result: string | null;
  playedAt: string;
  source: string;
}

export interface CheckSpot {
  kind: SpotKind;
  /** Eigene Farbe. */
  color: 'w' | 'b';
  /** Stellung vor dem Zug, `path` = der Weg der jüngsten Partie dorthin. */
  fen: string; path: string[];
  san: string; uci: string;
  expected: { san: string; uci: string; repertoires: { id: number; name: string }[] }[];
  /** Zahl der Partien; `games` nennt nur die jüngsten. */
  count: number;
  hidden: boolean;
  games: CheckGame[];
}

/** Abruf je Plattform; `noName` = im Profil fehlt der Name. */
export interface CheckOnline { platform: 'lichess' | 'chess.com'; status: 'ok' | 'noName' | 'notFound' | 'limited' | 'failed'; count: number; truncated: boolean; }

export interface CheckResult {
  checked: number; inRepertoire: number;
  truncated: boolean;
  withoutDate: number; unreadable: number; withoutRepertoire: number; pending: number;
  online?: CheckOnline[];
  spots: CheckSpot[];
}

export interface CheckRequest { from: string; speeds: CheckSpeed[]; online: boolean; include: readonly number[]; exclude: readonly number[]; }

/** Datum, Bedenkzeiten und „Auch von Lichess und chess.com“, je Nutzer gemerkt (`/api/view-state/repertoire.gameCheck`). */
export interface CheckSettings { from: string; speeds: CheckSpeed[]; online: boolean; }
export const CHECK_VIEW_KEY = 'repertoire.gameCheck';
/** Beim ersten Mal so viele Tage zurück. */
export const FIRST_DAYS = 30;

/** Vorgabe: die letzten 30 Tage, alles außer Bullet. */
export function defaultSettings(today = new Date()): CheckSettings {
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - FIRST_DAYS);
  const two = (n: number) => String(n).padStart(2, '0');
  return { from: `${from.getFullYear()}-${two(from.getMonth() + 1)}-${two(from.getDate())}`, speeds: CHECK_SPEEDS.filter(s => s !== 'bullet'), online: false };
}

/** Gespeicherter Stand vom Server; Unbrauchbares fällt je Feld auf die Vorgabe zurück. */
export function parseSettings(v: unknown, today = new Date()): CheckSettings {
  const s = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const fallback = defaultSettings(today);
  const saved = Array.isArray(s['speeds']) ? CHECK_SPEEDS.filter(x => (s['speeds'] as unknown[]).includes(x)) : [];
  return {
    from: typeof s['from'] === 'string' && parseYmd(s['from']) ? s['from'] : fallback.from,
    speeds: saved.length ? saved : fallback.speeds,
    online: s['online'] === true,
  };
}

/**
 * „Partien prüfen“ (`/api/repertoires/game-check`). Das letzte Ergebnis bleibt bis zum Neuladen stehen: der Weg in eine Partie
 * oder den Baum und zurück soll nicht neu prüfen, und „Diese Stellen wiederholen“ liest daraus.
 */
@Injectable({ providedIn: 'root' })
export class GameCheckService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private last: { userId: number | undefined; result: CheckResult } | null = null;

  /** Nur für das Konto, das geprüft hat. */
  get result(): CheckResult | null { return this.last && this.last.userId === this.auth.currentUser?.userId ? this.last.result : null; }

  check(request: CheckRequest): Observable<CheckResult> {
    const userId = this.auth.currentUser?.userId;
    return this.http.post<CheckResult>('/api/repertoires/game-check', request).pipe(tap(result => this.last = { userId, result }));
  }

  setHidden(spot: CheckSpot, hidden: boolean): Observable<void> {
    const { color, fen, uci } = spot;
    return this.http.put<void>('/api/repertoires/game-check/hidden', { color, fen, uci, hidden }).pipe(tap(() => {
      const last = this.last;
      if (last) last.result = { ...last.result, spots: last.result.spots.map(s => (s.color === color && s.fen === fen && s.uci === uci ? { ...s, hidden } : s)) };
    }));
  }

  /** Stellungen für „Diese Stellen wiederholen“: die eigenen Abweichungen ohne die ausgeblendeten, jede einmal. */
  get reviewFens(): string[] { return reviewFens(this.result); }
}

export function reviewFens(result: CheckResult | null): string[] {
  return [...new Set((result?.spots ?? []).filter(s => s.kind === 'own' && !s.hidden).map(s => s.fen))];
}
