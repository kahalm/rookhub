import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, of, tap } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { getOrCreateAnonSessionId } from '../../core/anon-session';

/** Stufen der Wertung — zugleich i18n-Schlüssel (`guess.grade.*`). */
export type GuessGrade =
  | 'muchWorse' | 'worse' | 'similar' | 'gameMove' | 'onlyMove' | 'better' | 'clearlyBetter';

export interface GuessPosition {
  ply: number;
  moveNumber: number;
  whiteToMove: boolean;
  fen: string;
  /** Der Zug DAVOR (Hervorhebung) — nicht der zu ratende. */
  lastMoveUci: string | null;
}

/** Ein bereits gespielter Halbzug — `fen` ist die Stellung NACH diesem Zug. */
export interface GuessHistoryMove {
  ply: number;
  moveNumber: number;
  white: boolean;
  san: string;
  uci: string;
  fen: string;
  /** Kommentar der Partie, falls sie annotiert ist. Nur an GESPIELTEN Zügen. */
  comment?: string | null;
  /** Gesetzt NUR, wenn dieser Kommentar in einer ANDEREN Sprache vorliegt als der gewählten —
   *  dann ist die Quelle eingesprungen, und die Anzeige sagt es. */
  commentLanguage?: string | null;
  /** Warum dieser Zug NICHT abgefragt wurde: `notScorable` (die Engine führt den Partiezug nicht
   *  unter ihren Kandidaten — ohne ihn gibt es nichts zu vergleichen) oder `pending` (noch nicht
   *  gerechnet). `null` = regulär abgefragt bzw. Zug der Gegenseite. */
  skipped?: 'notScorable' | 'pending' | null;
}

export interface GuessSession {
  id: number;
  gameAnalysisId: number;
  title: string | null;
  white: string | null;
  black: string | null;
  guessWhite: boolean;
  startPly: number;
  status: 'running' | 'done';
  points: number;
  maxPoints: number;
  movesPlayed: number;
  gameMoveHits: number;
  secondsSpent: number;
  /** `null`, wenn die Sitzung durch ist. */
  position: GuessPosition | null;
  totalGuesses: number;
  /** Stellung vor dem ersten Zug der Partie (nur wenn es etwas zum Blättern gibt). */
  startFen: string | null;
  /** In welchen Sprachen die Anmerkungen vorliegen. Leer = nichts umzuschalten. */
  commentLanguages?: string[];
  /** Welche davon gerade ausgeliefert wird. */
  commentLanguage?: string | null;
  /**
   * Die Partie BIS HIERHIN: Eröffnungsvorlauf plus alles seither Gespielte. Der letzte Eintrag
   * erzeugt die Aufgabenstellung — die Liste endet also genau vor der Lösung. Beendet: die ganze Partie samt Schlusszug.
   */
  history: GuessHistoryMove[];
}

/** Antwort auf einen Rateversuch — HIER kommt der Partiezug zum ersten Mal mit. */
/** Was der Nutzer als „erledigt" gelten lässt — siehe `GuessMoveRequest` am Server. */
export interface GuessAccept {
  better: boolean;
  similar: boolean;
}

export interface GuessResult {
  /** `false` = guter Zug, aber der Partiezug ist weiter gesucht (die Aufgabe bleibt stehen). */
  accepted: boolean;
  grade: GuessGrade | null;
  points: number;
  playedSan: string | null;
  gameMoveSan: string;
  gameMoveUci: string;
  replySan: string | null;
  replyUci: string | null;
  diffCp: number | null;
  evalText: string | null;
  session: GuessSession;
}

export interface GuessReviewMove {
  ply: number;
  moveNumber: number;
  white: boolean;
  gameSan: string;
  playedSan: string | null;
  grade: GuessGrade | null;
  points: number;
  diffCp: number | null;
  secondsSpent: number;
  /** Bester Zug der Engine samt Bewertung; `null`, wenn die Stellung keine Kandidatenliste hat. */
  bestSan: string | null;
  bestEval: string | null;
  /** Bewertung des Partiezuges — zum Vergleich mit dem besten Zug. */
  gameEval: string | null;
}

/**
 * Zugang zur Punktepartie — angemeldet ODER nicht.
 *
 * Ohne Anmeldung laufen dieselben Aufrufe über `…/anonymous` und nehmen die Sitzungskennung des
 * Browsers mit; der FORTSCHRITT liegt in beiden Fällen am Server. Das ist keine Bequemlichkeit,
 * sondern die eiserne Regel: der Partiezug kommt erst als Antwort auf den Rateversuch, und dafür
 * muss der Server wissen, bei welchem Halbzug die Sitzung steht. Ein Client, der selbst mitzählt,
 * könnte jeden Zug der Partie einzeln abfragen.
 */
@Injectable({ providedIn: 'root' })
export class GuessService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  /** EIGENER Schlüssel, nicht der der anonymen Puzzle-Versuche: dort liegen bei Bestandsnutzern
   *  teils Kennungen aus einem älteren Generator, die das Muster des Servers nicht erfüllen —
   *  geteilt würde ein solcher Altwert hier jeden Aufruf mit 400 beenden. */
  static readonly AnonKey = 'rookhub_guess_session';

  private get anonymous(): boolean { return !this.auth.isLoggedIn; }

  private sessionId(): string { return getOrCreateAnonSessionId(GuessService.AnonKey); }

  /** Basis-Pfad und die Abfrage-Parameter, die ohne Anmeldung dazugehören. */
  private base(): string {
    return this.anonymous ? '/api/guess-sessions/anonymous' : '/api/guess-sessions';
  }

  /**
   * Die Abfrage-Parameter: ohne Anmeldung die Sitzungskennung, und — sobald eine Sprache gewaehlt
   * ist — die gewuenschte Kommentar-Sprache. Der Server entscheidet damit, welchen Kommentar-Satz
   * er ausliefert; faellt sie weg, kommt die Quelle.
   */
  private params(lang?: string | null): { params?: Record<string, string> } {
    const params: Record<string, string> = {};
    if (this.anonymous) params['sessionId'] = this.sessionId();
    if (lang) params['lang'] = lang;
    return Object.keys(params).length ? { params } : {};
  }

  /** NUR die Sprache — fuer die Schreib-Aufrufe: dort gehoert die Sitzungskennung in den RUMPF
   *  (der Server liest sie beim POST von dort), nicht ein zweites Mal in die Abfrage. */
  private langParams(lang?: string | null): { params?: Record<string, string> } {
    return lang ? { params: { lang } } : {};
  }

  private body<T extends object>(payload: T): T & { sessionId?: string } {
    return this.anonymous ? { ...payload, sessionId: this.sessionId() } : payload;
  }

  list(): Observable<GuessSession[]> {
    return this.http.get<GuessSession[]>(this.base(), this.params());
  }

  /**
   * Durchlauf starten. `guessWhite` WEGLASSEN heißt „die Seite des Gewinners" — genau das ist im
   * kuratierten Bestand gewollt, dort fragt die Auswahl nicht nach der Seite (der Server leitet sie
   * aus dem Ergebnis bzw. der Bewertung der letzten gerechneten Stellung ab).
   */
  start(gameAnalysisId: number, guessWhite?: boolean, lang?: string | null): Observable<GuessSession> {
    return this.http.post<GuessSession>(this.base(),
      this.body(guessWhite === undefined ? { gameAnalysisId } : { gameAnalysisId, guessWhite }),
      this.langParams(lang));
  }

  get(id: number, lang?: string | null): Observable<GuessSession> {
    return this.http.get<GuessSession>(`${this.base()}/${id}`, this.params(lang));
  }

  /** `uci` leer = passen: 0 Punkte, keine Strafe. */
  guess(id: number, uci: string | null, addSeconds: number, accept?: GuessAccept,
        lang?: string | null): Observable<GuessResult> {
    return this.http.post<GuessResult>(`${this.base()}/${id}/guess`,
      this.body(accept ? { uci, addSeconds, acceptBetter: accept.better, acceptSimilar: accept.similar }
                       : { uci, addSeconds }),
      this.langParams(lang));
  }

  review(id: number): Observable<GuessReviewMove[]> {
    return this.http.get<GuessReviewMove[]>(`${this.base()}/${id}/review`, this.params());
  }

  delete(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base()}/${id}`, this.params());
  }

  /**
   * Nach dem Anmelden/Registrieren: die anonymen Durchläufe DIESES Browsers ins Konto übernehmen — wie
   * Puzzle-, Buch-Puzzle- und Endless-Stand (Codereview N11-003). Sonst verschwand ein halber Durchlauf mit
   * der Anmeldung aus der Liste, und seit das Abmelden die Kennung abräumt, war er danach ganz weg.
   *
   * <p>Nur mit vorhandener Kennung (eine neue anzulegen, um nichts zu übernehmen, wäre sinnlos). Nach der
   * Übernahme fällt sie weg: unter ihr liegt nichts mehr. Ein Fehlschlag bleibt still — die Durchläufe
   * stehen dann weiter unter der Kennung und gehen beim nächsten Anmelden mit.</p>
   */
  claimAnonymous(): Observable<{ claimed: number } | null> {
    let sessionId: string | null = null;
    try { sessionId = localStorage.getItem(GuessService.AnonKey); } catch { /* gesperrter Speicher */ }
    if (!sessionId) return of(null);
    return this.http.post<{ claimed: number }>('/api/guess-sessions/claim-session', { sessionId }).pipe(
      tap(() => { try { localStorage.removeItem(GuessService.AnonKey); } catch { /* egal */ } }),
      catchError(() => of(null)));
  }
}
