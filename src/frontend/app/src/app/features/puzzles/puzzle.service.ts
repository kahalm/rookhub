import { Injectable } from '@angular/core';
import type { LineWhy } from './line-why.util';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { ANON_PUZZLE_SESSION_KEY, getOrCreateAnonSessionId } from '../../core/anon-session';
import { langParams } from '../../shared/lang-params';
import { bookPuzzleUrl } from './book-share-ref';
import { map } from 'rxjs/operators';

/** „Track solves"-Zähler eines geteilten Puzzles (Erstversuch je Besucher). */
export interface SharedPuzzleCounts {
  solved: number;
  failed: number;
  /** Gelöste Erstversuche nach genutzter Tipp-Stufe: Index 0 = ohne Tipp, 1/2/3 = mit so vielen Tipps. */
  solvedByHints?: number[];
}

export interface PuzzleDto {
  id: number;
  lichessId: string;
  fen: string;
  moves: string;
  rating: number;
  themes?: string;
  gameUrl?: string;
  /** Von einem Nutzer als „dumme Tipps" markiert (Review-Flag). */
  hintsFlagged?: boolean;
}

export interface PuzzleRatingRange {
  min: number;
  max: number;
}

// Die Statistik-Typen wohnen in `core/models.ts` — das Dashboard liest dieselbe Antwort ueber
// `core/dashboard.service.ts`, und `core/` darf nicht aus `features/` importieren. Hier stehen sie
// nur als Weiterleitung, damit die Aufrufer dieses Dienstes ihren Import behalten.
import { AttemptStatsDto, CourseStatsDto, PuzzleStatsDto } from '../../core/models';
export type { AttemptStatsDto, CourseStatsDto, PuzzleStatsDto };

export interface PuzzleAttemptDto {
  id: number;
  puzzleId: number;
  lichessId: string;
  puzzleRating: number;
  solved: boolean;
  timeSpentSeconds: number;
  attemptedAt: string;
  eloAfter?: number;
  eloChange?: number;
  visualizationLevel?: number;
}

export interface EloHistoryPoint {
  attemptedAt: string;
  elo: number;
  vizLevel: number;
  solved: boolean;
}

export interface ThemeStat { theme: string; attempts: number; solved: number; }
export interface RatingBand { from: number; to: number; attempts: number; solved: number; }
export interface ActivityDay { date: string; count: number; }
export interface PuzzleBreakdown { themes: ThemeStat[]; ratingBands: RatingBand[]; activity: ActivityDay[]; }

export interface BookPuzzleDto {
  id: number;
  /** Nur am heutigen Tagespuzzle für Angemeldete: signierte Startmarke, die beim Ergebnis zurückgeht — der Server
   *  wertet damit die Zeit nach seiner Uhr (A2-014). */
  startToken?: string | null;
  lineId: string;
  bookFileName: string;
  bookTitle?: string;
  round: string;
  fen: string;
  moves: string;
  /** Halbzug-Index des Trainingsstarts; lösen ab moves[startPly+1]. -1 = lösen ab moves[0] (FEN=Trainingsstellung), 0 = klassisch (moves[0] Setup). */
  startPly?: number;
  title?: string;
  chapter?: string;
  comment?: string;
  /** Pro-Zug-Kommentare: Schlüssel = 0-basierter Halbzug-Index in `moves`, NACH dessen Zug der
   *  Kommentar steht ("-1" = Einleitung vor dem ersten Zug). Wird beim Durchspielen/Review
   *  passend zum aktuellen Zug angezeigt. JSON-Objektschlüssel sind Strings. */
  moveComments?: { [ply: string]: string };
  /** Pro-Zug-Board-Annotationen (Chessable-Pfeile/Feld-Markierungen) als ROHER JSON-String
   *  `{ "ply": [{ "o":"d8", "d":"g8", "b":"green" }, …] }` (Schlüssel wie moveComments; `d` fehlt bei
   *  Feld-Markierungen). Vom Solver geparst und im Review aufs Brett gezeichnet. */
  moveShapes?: string | null;
  /** Von Chessable geduldete Alternativzüge je Halbzug als ROHER JSON-String `{ "ply": ["uci", …] }`
   *  (Schlüssel wie moveComments, Werte UCI). Der Solver akzeptiert einen solchen Zug als gleichwertige
   *  Alternative (zeigt „auch eine Alternative", nimmt ihn zurück, verlangt weiter den Hauptzug). */
  altMoves?: string | null;
  difficulty?: string;
  bookRating?: number;
  tags?: string;
  /** Vorberechnete, gestufte Tipps, sprach-keyed (`{ de: [h1,h2,h3], en: […], hr: […] }`).
   *  Fehlt/leer, wenn noch keine Tipps generiert wurden. Frontend wählt aktive Sprache (Fallback en→de). */
  hints?: { [lang: string]: string[] };
  /** Admin-Review-Flag: Tipps wurden als „dumm/schlecht" markiert (nur Admin sichtbar/änderbar). */
  hintsFlagged?: boolean;
  /** „Info-/Erklärlinie" (Chessable IsInfo): kein Quiz, nur Durchklicken — im Kurs sequenziell als
   *  schreibgeschützte Erklärlinie, nie in Random/Tagespuzzle, zählt nicht zum Kurs-Fortschritt. */
  isInfoOnly?: boolean;
  /** Auswahl-/Felderfrage (1.176.0) als JSON (siehe book-quiz.ts); null/fehlt = gewöhnliche Zugaufgabe. */
  quiz?: string | null;
  /** Geerntete Taktik: die Partie, aus der sie stammt (`club` → /club-games/id, `own` → /games/id), `ply` = Halbzug. */
  sourceGame?: { kind: 'club' | 'own'; id: number; ply: number } | null;
  /** „Warum diese Aufgabe“ (Kurs „Persönliche Taktiken“, 1.001.0): sprachneutraler Vermerk, Satz baut `lineWhyText`. */
  why?: LineWhy | null;
  /** Aufgabe aus einer eigenen Partie: geteilt wird sie nur über einen eigens erzeugten Link (`createBookShareToken`). */
  needsShareLink?: boolean;
  /** Darf man das Buch dieser Aufgabe durchlaufen (nächste/zufällige)? Nur an der einzeln geöffneten Aufgabe gesetzt. */
  canBrowseBook?: boolean | null;

  // --- Kurs-Übersetzung (0.547.0/0.549.0) — nur mit `?lang=` an den Kurs-/Buch-Endpunkten ---
  /** Übersetzter Linien-Titel; `null` = keine. `title` bleibt das Original — angezeigt wird
   *  `titleLabel ?? title` (`labelOr` in `courses/course-language.util.ts`). */
  titleLabel?: string | null;
  /** Übersetzter Kapitelname; `null` = keine. `chapter` bleibt der SCHLÜSSEL (Filter, Routen,
   *  Umbenennen, Kapitel-PGN) — angezeigt wird `chapterLabel ?? chapter`. */
  chapterLabel?: string | null;
  /** Sprache, in der die Texte TATSÄCHLICH kommen (die gewünschte, wo übersetzt, sonst die Quelle). */
  commentLanguage?: string | null;
  /** Sprachen, die es für die Linie gibt — die QUELLE zuerst („Original"). `null` ohne `?lang=`. */
  commentLanguages?: string[] | null;
  /** Mindestens eine ausgelieferte Stelle ist maschinell übersetzt → Hinweis im Kommentar. */
  commentMachine?: boolean;
}

export interface BookInfoDto {
  bookFileName: string;
  difficulty?: string;
  bookRating?: number;
  tags?: string;
  puzzleCount: number;
}



/** Eine Zeile der Kurs-Versuchs-History (wie PuzzleAttemptDto, ohne Elo). */
export interface CourseAttemptDto {
  bookPuzzleId: number;
  lineId: string;
  title?: string;
  bookFileName: string;
  bookRating?: number;
  difficulty?: string;
  solved: boolean;
  timeSeconds: number;
  attemptedAt: string;
}

@Injectable({ providedIn: 'root' })
export class PuzzleService {
  constructor(private http: HttpClient) {}

  getRatingRange(): Observable<PuzzleRatingRange> {
    return this.http.get<PuzzleRatingRange>('/api/puzzles/rating-range');
  }

  /** @param themesAny Leerzeichengetrennt; Puzzle muss mind. EINS enthalten (für „schwächste Themen trainieren"). */
  getRandom(minRating?: number, maxRating?: number, themes?: string, excludeSolved = false, themesAny?: string): Observable<PuzzleDto> {
    let params = new HttpParams();
    if (minRating != null) params = params.set('minRating', minRating);
    if (maxRating != null) params = params.set('maxRating', maxRating);
    if (themes) params = params.set('themes', themes);
    if (excludeSolved) params = params.set('excludeSolved', 'true');
    if (themesAny) params = params.set('themesAny', themesAny);
    return this.http.get<PuzzleDto>('/api/puzzles/random', { params });
  }

  /** Lädt je Rating-Fenster ein eindeutiges Zufalls-Puzzle (Offline-Vorab-Laden eines Runs). */
  getRandomBatch(windows: { minRating: number; maxRating: number }[], themes?: string, excludeSolved = false, themesAny?: string): Observable<PuzzleDto[]> {
    return this.http.post<PuzzleDto[]>('/api/puzzles/random-batch', { windows, themes: themes ?? null, excludeSolved, themesAny: themesAny ?? null });
  }

  /** Themen-Namen der schwächsten Themen des Users (niedrigste Lösungsquote), für „schwächste Themen trainieren". */
  getWorstThemes(count = 5, minAttempts = 3): Observable<string[]> {
    return this.http.get<ThemeStat[]>('/api/puzzles/stats/worst-themes', {
      params: new HttpParams().set('count', count).set('minAttempts', minAttempts)
    }).pipe(map(ts => ts.map(t => t.theme)));
  }

  /** Alle im Pool vorkommenden Themen (alphabetisch) — Optionen für die durchsuchbare Themen-Auswahl. */
  getAllThemes(): Observable<string[]> {
    return this.http.get<string[]>('/api/puzzles/themes');
  }

  getById(id: number): Observable<PuzzleDto> {
    return this.http.get<PuzzleDto>(`/api/puzzles/${id}`);
  }

  /** `revengeUserId` (Revanche-Modus): mit dem gespeicherten Versuch legt der Server die Revanche-Glocke selbst an
   *  (Codereview N9-001); ohne Wert bleibt das Feld weg. */
  recordAttempt(id: number, solved: boolean, timeSpentSeconds: number, moveLog?: string, visualizationLevel = 0, evalShown = false, vizShowCount = 0, hintsUsed = 0, revengeUserId: number | null = null): Observable<PuzzleAttemptDto> {
    return this.http.post<PuzzleAttemptDto>(`/api/puzzles/${id}/attempt`, {
      solved, timeSpentSeconds, moveLog, visualizationLevel, evalShown, vizShowCount, hintsUsed,
      screenWidth: window.innerWidth, screenHeight: window.innerHeight,
      ...(revengeUserId != null ? { revengeUserId } : {}),
    });
  }

  /** Standard-Puzzle: (on-the-fly-)Tipps als „dumm/schlecht" markieren (oder aufheben) — jeder eingeloggte User. */
  flagPuzzleHints(id: number, flagged: boolean): Observable<{ id: number; hintsFlagged: boolean }> {
    return this.http.post<{ id: number; hintsFlagged: boolean }>(`/api/puzzles/${id}/flag-hints`, { flagged });
  }

  getStats(vizLevel?: number): Observable<PuzzleStatsDto> {
    let params = new HttpParams();
    if (vizLevel != null) params = params.set('vizLevel', vizLevel);
    return this.http.get<PuzzleStatsDto>('/api/puzzles/stats', { params });
  }

  getHistory(page = 1, pageSize = 20): Observable<PuzzleAttemptDto[]> {
    return this.http.get<PuzzleAttemptDto[]>('/api/puzzles/history', {
      params: new HttpParams().set('page', page).set('pageSize', pageSize)
    });
  }

  getEloHistory(limit = 500): Observable<EloHistoryPoint[]> {
    return this.http.get<EloHistoryPoint[]>('/api/puzzles/elo-history', {
      params: new HttpParams().set('limit', limit)
    });
  }

  getBreakdown(): Observable<PuzzleBreakdown> {
    return this.http.get<PuzzleBreakdown>('/api/puzzles/stats/breakdown');
  }

  // --- Kurs-Statistik (Quelle: CourseAttempt; ohne Elo). Pendant zu getStats/getHistory/getBreakdown. ---

  getCourseStats(): Observable<CourseStatsDto> {
    return this.http.get<CourseStatsDto>('/api/courses/stats');
  }

  getCourseHistory(page = 1, pageSize = 30): Observable<CourseAttemptDto[]> {
    return this.http.get<CourseAttemptDto[]>('/api/courses/history', {
      params: new HttpParams().set('page', page).set('pageSize', pageSize)
    });
  }

  getCourseBreakdown(): Observable<PuzzleBreakdown> {
    return this.http.get<PuzzleBreakdown>('/api/courses/stats/breakdown');
  }

  /**
   * Die anonyme Sitzungskennung. Sie liegt in `core/anon-session.ts`, weil sie an DREI Stellen
   * gebraucht wird (Puzzle-Versuche, Endless-Fortschritt, Punktepartie) — und weil die Form dort
   * gegen das Muster des Servers gebaut ist: die frühere Rückfallebene hier vergab
   * `s-<zeit>-<zufall>`, und genau das weist `ValidationConstants.SessionIdPattern` (Hex +
   * Bindestrich, 32–36 Zeichen) ab. Auf dem HTTP-Dev-Stack, wo `crypto.randomUUID` fehlt, lief
   * damit JEDE anonyme Meldung in ein 400. Der Ersatz nimmt `crypto.getRandomValues` (gibt es auch
   * im unsicheren Kontext) und liefert 32 Hex-Zeichen.
   */
  private getOrCreateSessionId(): string {
    return getOrCreateAnonSessionId(ANON_PUZZLE_SESSION_KEY);
  }

  /** Anonyme Puzzle-Session-Id (für das Offline-Vormerken anonymer Versuche). */
  ensureSessionId(): string {
    return this.getOrCreateSessionId();
  }

  recordAnonymousAttempt(id: number, solved: boolean, timeSpentSeconds: number, moveLog?: string, visualizationLevel = 0, evalShown = false, vizShowCount = 0, hintsUsed = 0): Observable<PuzzleAttemptDto> {
    return this.http.post<PuzzleAttemptDto>(`/api/puzzles/${id}/attempt/anonymous`, {
      sessionId: this.getOrCreateSessionId(), solved, timeSpentSeconds, moveLog, visualizationLevel, evalShown, vizShowCount, hintsUsed,
      screenWidth: window.innerWidth, screenHeight: window.innerHeight
    });
  }

  getAnonymousStats(): Observable<PuzzleStatsDto> {
    const sessionId = this.getOrCreateSessionId();
    return this.http.get<PuzzleStatsDto>(`/api/puzzles/stats/anonymous`, {
      params: new HttpParams().set('sessionId', sessionId)
    });
  }

  claimSession(): Observable<{ claimed: number }> {
    return this.http.post<{ claimed: number }>('/api/puzzles/claim-session', {
      sessionId: this.getOrCreateSessionId()
    });
  }

  claimBookPuzzleSession(): Observable<{ transferred: number }> {
    return this.http.post<{ transferred: number }>('/api/book-puzzles/claim-session', {
      sessionId: this.getOrCreateSessionId()
    });
  }

  getBookPuzzleById(id: number, lang?: string | null): Observable<BookPuzzleDto> {
    return this.http.get<BookPuzzleDto>(bookPuzzleUrl(id), { params: langParams(lang) });
  }

  /** Tagespuzzle eines UTC-Datums (`yyyyMMdd` oder `today`) — stabil/teilbar via Datums-Link. */
  getDailyPuzzle(date: string): Observable<BookPuzzleDto> {
    return this.http.get<BookPuzzleDto>(`/api/book-puzzles/daily/${date}`);
  }

  /** Nächstes Puzzle im selben Buch (Standalone-Buch-Navigation). */
  getNextBookPuzzle(id: number, lang?: string | null): Observable<BookPuzzleDto> {
    return this.http.get<BookPuzzleDto>(`/api/book-puzzles/${id}/next`, { params: langParams(lang) });
  }

  /** Zufälliges Puzzle aus demselben Buch. */
  getRandomBookPuzzle(id: number, lang?: string | null): Observable<BookPuzzleDto> {
    return this.http.get<BookPuzzleDto>(`/api/book-puzzles/${id}/random`, { params: langParams(lang) });
  }

  /** Lösungsversuch an einem Buch-Puzzle melden (eingeloggt; Basis für Tagespuzzle-Anzeige).
   *  `mode` = Spielweise ('training'/'easy'); fehlt sie, fällt der Server auf 'training' zurück. */
  recordBookAttempt(id: number, solved: boolean, timeSeconds: number, hintsUsed = 0, mode?: string,
                    startToken?: string | null): Observable<unknown> {
    return this.http.post(bookPuzzleUrl(id, '/attempt'), { solved, timeSeconds, hintsUsed, mode, startToken: startToken ?? null });
  }

  /** Tipps eines Buch-Puzzles als „dumm/schlecht" markieren (oder aufheben) — jeder eingeloggte User. */
  flagBookPuzzleHints(id: number, flagged: boolean): Observable<{ id: number; hintsFlagged: boolean }> {
    return this.http.post<{ id: number; hintsFlagged: boolean }>(`/api/book-puzzles/${id}/flag-hints`, { flagged });
  }

  /** Anonymer Buch-Puzzle-Solve (nicht eingeloggt) — zählt fürs Tagespuzzle namenlos mit. */
  recordBookAttemptAnonymous(id: number, solved: boolean, timeSeconds: number, mode?: string): Observable<unknown> {
    return this.http.post(`/api/book-puzzles/${id}/attempt/anonymous`, {
      solved, timeSeconds, sessionId: this.ensureSessionId(), mode
    });
  }

  /** „Track solves" eines geteilten Puzzles: Erstversuch des Besuchers melden, liefert aktuelle Zähler.
   *  `solved=false` deckt Fehlzug/Aufgeben/Reset ab. Eingeloggte werden serverseitig per Token erkannt,
   *  Anonyme über die SessionId. Pro Besucher zählt nur der erste Versuch. */
  trackSharedAttempt(id: number, solved: boolean, hintsUsed = 0): Observable<SharedPuzzleCounts> {
    return this.http.post<SharedPuzzleCounts>(bookPuzzleUrl(id, '/track'), {
      solved, hintsUsed, sessionId: this.ensureSessionId()
    });
  }

  /** Token für den Teilen-Link einer Aufgabe aus einer eigenen Partie (`needsShareLink`); 404 ohne Leserecht am Buch. */
  createBookShareToken(id: number): Observable<string> {
    return this.http.post<{ token: string }>(`/api/book-puzzles/${id}/share-link`, {}).pipe(map(r => r.token));
  }

  /** Aktuelle „Track solves"-Zähler (solved/failed) eines geteilten Puzzles. */
  getSharedCounts(id: number): Observable<SharedPuzzleCounts> {
    return this.http.get<SharedPuzzleCounts>(bookPuzzleUrl(id, '/track-counts'));
  }

  getBookList(): Observable<BookInfoDto[]> {
    return this.http.get<BookInfoDto[]>('/api/book-puzzles/books');
  }
}
