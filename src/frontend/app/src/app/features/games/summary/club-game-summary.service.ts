import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import type { GameEvals } from '../game-review.util';

/** Stand der Zusammenfassung einer Vereinspartie (0.913.0, `GET /api/league/club/games/{id}/summary`). */
export interface ClubGameSummary {
  status: 'none' | 'requested' | 'running' | 'done' | 'failed';
  /** Letzte fertige Fassung — bleibt stehen, während eine neue angefordert ist. */
  markdown: string | null;
  /**
   * Der rote Faden (Wunsch 2026-11-25), vom Server aus `markdown` gezogen (`SummaryRedThread`): genau die Zeilen des Absatzes, ohne
   * Leerraum an den Enden, mit `\n` verbunden. Die Seite stellt ihn oben hin und lässt ihn an der alten Stelle weg (`withoutRedThread` in summary-markdown.util.ts).
   */
  redThread?: string | null;
  doneAt: string | null;
  requestedAt: string | null;
  /** Solange Claude schreibt: seit wie vielen Sekunden (vom Server gerechnet). */
  runningSeconds?: number | null;
  /** Die Partie wurde nach dem Schreiben korrigiert. */
  stale: boolean;
  model: string | null;
  error: string | null;
  /** Nur bei offener Anforderung (0.914.0): wie weit die Hintergrund-Rechnung ist; Claude schreibt erst bei `ready`. */
  readiness?: ClubGameSummaryReadiness | null;
  /** Eigene Partie (0.923.0): `club` = der Text gehört zur verbundenen Vereinspartie. */
  source?: 'own' | 'club';
  /** Eigene Partie (0.954.0): der Stand kommt von der verbundenen Vereinspartie und man darf sie sehen — der Link führt dorthin. */
  clubGameId?: number | null;
  /** Eigene Partie: heute noch mögliche Anforderungen; `null` = unbegrenzt (Admin). */
  quotaLeft?: number | null;
  quotaLimit?: number;
  /** Sprache des gezeigten Texts bzw. Stands (1.150.0); fehlt bei älteren Servern (dann Deutsch). */
  lang?: string | null;
  /** Alle Sprachen mit fertigem Text. */
  languages?: string[] | null;
  /** Die Fassung in der gewünschten Sprache, solange sie unterwegs (oder gescheitert) ist und nicht selbst gezeigt wird. */
  translation?: SummaryTranslation | null;
}

/** Stand einer Fassung in einer weiteren Sprache (1.150.0). */
export interface SummaryTranslation {
  lang: string;
  status: 'requested' | 'running' | 'failed';
  requestedAt: string | null;
  runningSeconds?: number | null;
  error?: string | null;
}

export interface ClubGameSummaryReadiness {
  ready: boolean;
  hasAnalysis: boolean;
  analysisDone: boolean;
  refining: boolean;
  refinedPositions: number;
  totalPositions: number;
  comparisonsPlanned: boolean;
  comparisonsDone: number;
  comparisonsTotal: number;
  /** Stellungen, die der schnelle Durchgang schon gerechnet hat (0.919.3). */
  analyzedPositions?: number;
}

/** Quelle eines Buchbeispiels (0.962.0): `page` = Seite im PDF (`pdfPage`) bzw. Kapitel im EPUB; `solvable` = Buchlösung von Stockfish bestätigt. */
export interface SummaryExerciseBook {
  ebookId: number; title: string; author: string | null; chapter: string | null; page: number; pdfPage: boolean; label: string | null; solvable: boolean;
}

/**
 * Eine Aufgabe zu einer Stelle der Partie (0.960.0; die Seite zeigt sie seit 0.973.0 nicht mehr, sie entscheidet nur über „Taktiken
 * trainieren“). Lichess (`source` fehlt oder `lichess`): `fen` VOR dem Zug des Gegners, `moves` =
 * Gegnerzug, dann abwechselnd Löser/Gegner (UCI). Buch (`source: 'book'`, 0.962.0): `id` = Diagramm, `fen` = Diagrammstellung mit dem
 * Löser am Zug, `moves` = Buchlösung ab dem Löser — leer, wenn sie nicht bestätigt ist (dann nur „Beispiel im Buch“).
 */
export interface SummaryExercise {
  id: number; fen: string; moves: string[]; rating: number; themes: string[]; match: 'strict' | 'family' | 'theme';
  source?: 'lichess' | 'book'; book?: SummaryExerciseBook | null;
}

/** Lösbar (kommt ins Kapitel von „Taktiken trainieren“): jede Lichess-Aufgabe, ein Buchdiagramm nur mit bestätigter Lösung. */
export function exerciseSolvable(ex: SummaryExercise): boolean { return ex.source !== 'book' || (!!ex.book?.solvable && ex.moves.length > 0); }

/** Eine Stelle der Partie mit ihren Aufgaben; `ply` = Stellung VOR dem Halbzug. */
export interface SummaryExerciseGroup {
  ply: number; white: boolean; reason: 'missedMate' | 'playedMate' | 'forcedMate' | 'mateThreat' | 'missedTactic' | 'allowedTactic'; mateIn: number | null;
  alsoPlies: number[]; exercises: SummaryExercise[];
  /** Taktische Stelle (0.961.0): Lichess-Thema wie `fork`. */
  theme?: string | null;
}

/** Woher die Seite kommt — dieselben fünf Wege wie die Zusammenfassung selbst. */
export type SummarySource =
  | { kind: 'club'; id: number } | { kind: 'own'; id: number } | { kind: 'club-share'; token: string; id: number }
  | { kind: 'club-link'; token: string } | { kind: 'own-share'; token: string };

/** Kapitel der Partie im Kurs „Persönliche Taktiken“ (`POST /api/courses/personal-tactics/from-game`); `chapterIndex` = Kapitel des
 *  Kurs-Lösers, `null` nur, wenn das Kapitel keine abfragbare Linie mehr hat. */
export interface PersonalTacticsChapter { bookId: number; chapterIndex: number | null; chapter: string | null; created: boolean; lines: number; }

/** Ein Buch der „Empfohlenen Literatur“ (`GET /api/ebook-suggestions`). */
export interface EbookSuggestionInfo { id: number; title: string; author: string | null; year: string | null; accessible: boolean; blocked: boolean; }

@Injectable({ providedIn: 'root' })
export class ClubGameSummaryService {
  private http = inject(HttpClient);

  suggestions(ids: number[]): Observable<EbookSuggestionInfo[]> {
    return this.http.get<EbookSuggestionInfo[]>('/api/ebook-suggestions', { params: { ids: ids.join(',') } });
  }
  /** „Nicht mehr vorschlagen“ setzen bzw. zurücknehmen. */
  setSuggestionBlocked(id: number, blocked: boolean): Observable<void> {
    const url = `/api/ebook-suggestions/${id}/block`;
    return blocked ? this.http.put<void>(url, {}) : this.http.delete<void>(url);
  }

  /**
   * Bewertungen der tiefen Analyse (Wunsch 2026-11-30: Leiste + Zahl an jedem Brett der Zusammenfassung) — dieselben Endpunkte wie
   * Partieseite und Rückblick, je Weg der Seite; der anonyme Link hat einen eigenen ohne Analyse-Kennung (1.055.0). `book=0`: die
   * Buchzüge braucht die Seite nicht (sie halten die Antwort sonst auf).
   */
  evals(src: SummarySource | { kind: 'own-anon'; token: string }): Observable<GameEvals> {
    const t = (x: string) => encodeURIComponent(x);
    const url = src.kind === 'club' ? `/api/league/club/games/${src.id}/evals`
      : src.kind === 'own' ? `/api/games/${src.id}/evals?book=0`
      : src.kind === 'club-share' ? `/api/league/s/${t(src.token)}/club/games/${src.id}/evals`
      : src.kind === 'club-link' ? `/api/league/s-club-game/${t(src.token)}/evals`
      : src.kind === 'own-share' ? `/api/games/shared/${t(src.token)}/evals?book=0`
      : `/api/games/anon/${t(src.token)}/evals`;
    return this.http.get<GameEvals>(url);
  }

  /** Aufgaben zu den Stellen der Partie (0.960.0, `GET …/summary/exercises`) — seit 0.973.0 nur noch für „Taktiken trainieren“. */
  exercises(src: SummarySource): Observable<SummaryExerciseGroup[]> {
    const t = (x: string) => encodeURIComponent(x);
    const url = src.kind === 'club' ? `/api/league/club/games/${src.id}/summary/exercises`
      : src.kind === 'own' ? `/api/games/${src.id}/summary/exercises`
      : src.kind === 'club-share' ? `/api/league/s/${t(src.token)}/club/games/${src.id}/summary/exercises`
      : src.kind === 'club-link' ? `/api/league/s-club-game/${t(src.token)}/summary/exercises`
      : `/api/games/shared/${t(src.token)}/summary/exercises`;
    return this.http.get<{ groups: SummaryExerciseGroup[] }>(url).pipe(map(r => r.groups ?? []));
  }

  /**
   * „Taktiken trainieren“ (Wunsch 2026-11-14): legt die Empfohlenen Übungen der Partie als Kapitel im Kurs „Persönliche Taktiken“
   * des Kontos an bzw. öffnet das vorhandene — die Partie auf demselben Weg wie {@link exercises}. `lang` benennt nur den Kurs beim
   * ersten Anlegen. Nur angemeldet (401 sonst).
   */
  trainTactics(src: SummarySource, lang: string): Observable<PersonalTacticsChapter> {
    return this.http.post<PersonalTacticsChapter>('/api/courses/personal-tactics/from-game', { ...src, lang });
  }

  /** Alle Lese-Wege nehmen seit 1.150.0 `lang` = gewünschte Sprache (`SummaryLanguageService.effective`); fehlt die Fassung,
   *  liefert der Server die vorhandene (Feld `lang` sagt, welche). */
  get(gameId: number, lang?: string | null): Observable<ClubGameSummary> {
    return this.http.get<ClubGameSummary>(`/api/league/club/games/${gameId}/summary`, langParams(lang));
  }

  /** Vereinspartie über den Teilen-Link, nur lesend (Wunsch 2026-11-09): nur der fertige Text. */
  getShared(token: string, gameId: number, lang?: string | null): Observable<ClubGameSummary> {
    return this.http.get<ClubGameSummary>(`/api/league/s/${encodeURIComponent(token)}/club/games/${gameId}/summary`, langParams(lang));
  }

  /** Vereinspartie über ihren eigenen Link `/cg/{token}`, nur lesend: nur der fertige Text. */
  getLinked(token: string, lang?: string | null): Observable<ClubGameSummary> {
    return this.http.get<ClubGameSummary>(`/api/league/s-club-game/${encodeURIComponent(token)}/summary`, langParams(lang));
  }

  /** Eigene Partie über ihren Teilen-Link `/g/{token}`, nur lesend (Wunsch 2026-11-09): nur der fertige Text. */
  getSharedOwn(token: string, lang?: string | null): Observable<ClubGameSummary> {
    return this.http.get<Pick<ClubGameSummary, 'status' | 'markdown' | 'redThread' | 'doneAt' | 'stale' | 'model' | 'lang'>>(`/api/games/shared/${encodeURIComponent(token)}/summary`, langParams(lang))
      .pipe(map(s => ({ ...s, requestedAt: null, error: null })));
  }

  /** Eigene Partie über den ANONYMEN Link `/ga/{token}/summary`: der fertige Text ohne Spielernamen (der Server ersetzt bzw. sperrt). */
  getAnonOwn(token: string, lang?: string | null): Observable<ClubGameSummary> {
    return this.http.get<Pick<ClubGameSummary, 'status' | 'markdown' | 'redThread' | 'doneAt' | 'stale' | 'model' | 'lang'>>(`/api/games/anon/${encodeURIComponent(token)}/summary`, langParams(lang))
      .pipe(map(s => ({ ...s, requestedAt: null, error: null })));
  }

  /** Eigene Partie (0.923.0, `GET /api/games/{id}/summary`). */
  getOwn(savedGameId: number, lang?: string | null): Observable<ClubGameSummary> {
    return this.http.get<ClubGameSummary>(`/api/games/${savedGameId}/summary`, langParams(lang));
  }

  /** Eigene Partie anfordern, `lang` = Sprache der Zusammenfassung (1.150.0) — Kontingent je Tag, Server 429 wenn verbraucht. */
  requestOwn(savedGameId: number, lang: string): Observable<ClubGameSummary> {
    return this.http.post<ClubGameSummary>(`/api/games/${savedGameId}/summary`, { lang });
  }

  /** Anfordern bzw. neu anfordern in `lang`. Admins jederzeit; andere (1.150.0) eine weitere Sprache, sobald es einen Text gibt
   *  (Server: 403 sonst, 429 Tagesdeckel). */
  request(gameId: number, lang?: string | null): Observable<ClubGameSummary> {
    return this.http.post<ClubGameSummary>(`/api/league/club/games/${gameId}/summary`, lang ? { lang } : {});
  }
}

/** `?lang=` nur, wenn eine Sprache gewünscht ist (ältere Aufrufe ohne bleiben bei der Vorgabe des Servers: Deutsch). */
function langParams(lang?: string | null): { params?: { lang: string } } {
  return lang ? { params: { lang } } : {};
}
