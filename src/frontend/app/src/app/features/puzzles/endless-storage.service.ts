import { DestroyRef, inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { AuthService } from '../../core/auth.service';
import { isTransientHttpStatus, OfflineQueueService } from '../../core/offline-queue.service';
import { Observable, of, catchError, map, tap } from 'rxjs';
import { PuzzleDto } from './puzzle.service';
import { ENDLESS_POOL_KEY } from '../../core/offline.service';
import { ANON_PUZZLE_SESSION_KEY, getOrCreateAnonSessionId, readAnonSessionId } from '../../core/anon-session';
import {
  clampTimeIncrement, clampTimeLimit, normalizeIncrementMode, TIMED_DEFAULT_START_ELO, TimeIncrementMode,
} from './endless-prefetch.util';

export interface EndlessConfig {
  startElo: number;
  themes: string;
  fasttrackThreshold1?: number;
  fasttrackThreshold2?: number;
  stockfishDepth: number;
  /** „5 schwächste Themen trainieren" — überschreibt das manuelle Themenfeld (nur lokal). */
  worstTags?: boolean;
  /** „Auf Zeit“ (1.049.0): nächster Lauf gegen die Uhr mit linearer Kette. Nur am Gerät gespeichert. */
  timed?: boolean;
  /** Zeitlimit eines Laufs auf Zeit (Sekunden, 60–1800). */
  timeLimitSeconds?: number;
  /** Zeitgutschrift je gelöstem Puzzle eines Laufs auf Zeit (Sekunden, 0–60; fehlt → 5, 1.065.0). */
  timeIncrementSeconds?: number;
  /** Art der Gutschrift (1.092.0): fest (`bonus`, Standard) oder Bronstein-Delay (`delay`). */
  timeIncrementMode?: TimeIncrementMode;
  /** Start-Elo eines Laufs auf Zeit — getrennt von `startElo`, damit die klassische Kurve unberührt bleibt. */
  timedStartElo?: number;
}

/** Bestwert der Läufe auf Zeit mit einem Zeitlimit und einer Zeitgutschrift (Server: `timedBests`, lokal: Merker je
 *  Gerät). Läufe mit verschiedener Gutschrift sind nicht vergleichbar; fehlt sie (Altbestand), gilt 0. */
export interface EndlessTimedBest {
  timeLimitSeconds: number;
  timeIncrementSeconds?: number;
  /** Art der Gutschrift (1.092.0); fehlt = `bonus`. Bestwerte gelten je (Zeitlimit, Gutschrift, Art). */
  timeIncrementMode?: TimeIncrementMode;
  bestSolved: number;
  bestMaxRating: number;
  runs: number;
}

export interface EndlessSession {
  timestamp: number;
  config: EndlessConfig;
  totalSolved: number;
  maxRating: number;
  durationSeconds: number;
  mistakeAtRatings: number[];
  /** Eindeutiger Seed des Laufs (identifiziert die Kette für ein späteres Replay). */
  seed?: string;
  /** Geordnete Puzzle-IDs der gespielten Kette als CSV (für späteres Replay). */
  chainPuzzleIds?: string;
  /** Lauf auf Zeit: Zeitlimit in Sekunden; fehlt = klassischer Lauf. */
  timeLimitSeconds?: number;
  /** Zeitgutschrift je gelöstem Puzzle des Laufs auf Zeit (Sekunden); fehlt = 0. */
  timeIncrementSeconds?: number;
  /** Art der Gutschrift des Laufs (1.092.0); fehlt = `bonus`. */
  timeIncrementMode?: TimeIncrementMode;
  /** Puzzle, das beim Ende des Laufs auf dem Brett stand, aber weder gelöst noch verfehlt war (1.086.0); fehlt = keins. */
  unfinishedPuzzleId?: number;
}

/** Ein einzelnes Puzzle einer Session (mit Start-/Endzeit als Unix-Millis; 0 = unbekannt) — der Server speichert
 *  es mit dem Lauf (Detail-Ansicht der History) und loggt es, sofern die Startzeit bekannt ist. */
export interface SessionPuzzleLog {
  puzzleId: number;
  lichessId: string;
  rating: number;
  solved: boolean;
  startedAt: number;
  endedAt: number;
}

export interface EndlessSyncResponse {
  progress: EndlessProgressDto | null;
  sessions: EndlessSessionDto[];
  /** Bestwerte der Läufe auf Zeit je Zeitlimit (seit 1.049.0; ältere Server: fehlt). */
  timedBests?: EndlessTimedBest[];
}

export interface EndlessProgressDto {
  startElo: number;
  themes: string;
  fasttrackThreshold1?: number;
  fasttrackThreshold2?: number;
  stockfishDepth: number;
  /** Seit 1.019.1; `null` = nie gesetzt (Stand von davor). */
  worstTags?: boolean | null;
  highscore: number;
  activeGameState?: string;
  updatedAt: string;
}

export interface EndlessSessionDto {
  id: number;
  timestamp: number;
  totalSolved: number;
  maxRating: number;
  durationSeconds: number;
  configJson: string;
  mistakeAtRatings: string;
  seed?: string;
  chainPuzzleIds?: string;
  timeLimitSeconds?: number | null;
  timeIncrementSeconds?: number | null;
  timeIncrementMode?: string | null;
}

/** Ein persistierter Puzzle-Versuch eines Laufs (für die Detail-Ansicht in der History). */
export interface EndlessSessionPuzzleDto {
  puzzleId: number;
  lichessId?: string;
  rating: number;
  solved: boolean;
}

/** Detail eines Laufs inkl. der einzelnen Puzzle-Versuche (GET /api/endless/sessions/:id). */
export interface EndlessSessionDetailDto extends EndlessSessionDto {
  isArchived: boolean;
  puzzles: EndlessSessionPuzzleDto[];
  /** Beim Ende des Laufs offenes Puzzle (1.086.0); fehlt/null = keins bzw. älterer Server. */
  unfinishedPuzzle?: EndlessSessionPuzzleDto | null;
}

const CONFIG_KEY = 'rookhub_endless_config';
const HIGHSCORE_KEY = 'rookhub_endless_highscore';
const HISTORY_KEY = 'rookhub_endless_history';
const ACTIVE_GAME_KEY = 'rookhub_endless_active_game';
const SYNCED_KEY = 'rookhub_endless_synced';
// Geteilt mit OfflineService (Single Source of Truth) — beide lesen/schreiben denselben
// physischen localStorage-Key; nicht hier dupliziert, sonst desynchronisieren sie.
const OFFLINE_POOL_KEY = ENDLESS_POOL_KEY;
const CHAIN_SEED_KEY = 'rookhub_endless_chain_seed';
const LIVE_ELAPSED_KEY = 'rookhub_endless_live_elapsed';
/** Bestwerte der Läufe auf Zeit an diesem Gerät (je Zeitlimit) — gilt auch offline und vor dem Server-Abgleich. */
const TIMED_BESTS_KEY = 'rookhub_endless_timed_bests';
const MAX_HISTORY_SESSIONS = 50;

/** Sekündlich persistierter Live-Zeitstand des aktiven Laufs — überlebt einen Refresh mitten
 *  im Puzzle (der Spielstand selbst wird nur an Sync-Punkten geschrieben). */
export interface EndlessLiveElapsed {
  /** Lauf-Identität (Run-Seed) — der Stand eines fremden/alten Laufs wird beim Resume ignoriert. */
  seed: string;
  /** Ketten-Position beim Schreiben — nur bei Übereinstimmung wird die Puzzle-Zeit fortgesetzt. */
  chainIndex: number;
  /** Aktive Session-Sekunden (nur sichtbarer Tab). */
  session: number;
  /** Aktive Sekunden im laufenden Einzelpuzzle (0 = keins offen). */
  puzzle: number;
}

@Injectable({ providedIn: 'root' })
export class EndlessStorageService {
  private readonly apiUrl = '/api/endless';
  private saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  /** Der entprellte Stand, der noch hinaus muss — immer der jüngste. */
  private waiting: { config: EndlessConfig; highscore: number; state: object | null } | null = null;
  /** Der zuletzt gesendete Stand, solange seine Antwort aussteht. */
  private sending: { url: string; body: object; at: number } | null = null;
  private lastSaveTime = 0;
  private readonly SAVE_DEBOUNCE_MS = 3000;
  /** Hoechster bekannter Highscore (Server + lokal) — es wird nie ein niedrigerer gesendet. */
  private highestKnownHighscore = 0;

  constructor(private http: HttpClient, private authService: AuthService, private offlineQueue: OfflineQueueService) {
    const onLeave = () => this.keepWaiting();
    window.addEventListener('pagehide', onLeave);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('pagehide', onLeave));
  }

  // --- localStorage (cache/fallback) ---

  loadConfig(defaults: EndlessConfig): EndlessConfig {
    let config = { ...defaults };
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        delete saved.rangeWidth;
        config = { ...config, ...saved };
      }
    } catch {}
    if (!config.stockfishDepth || config.stockfishDepth < 1) config.stockfishDepth = 16;
    if (config.stockfishDepth > 24) config.stockfishDepth = 24;
    if (config.fasttrackThreshold1 != null && config.fasttrackThreshold1 <= config.startElo) {
      config.fasttrackThreshold1 = undefined;
    }
    if (config.fasttrackThreshold2 != null && config.fasttrackThreshold2 <= config.startElo) {
      config.fasttrackThreshold2 = undefined;
    }
    config.timed = config.timed === true;
    config.timeLimitSeconds = clampTimeLimit(config.timeLimitSeconds);
    config.timeIncrementSeconds = clampTimeIncrement(config.timeIncrementSeconds);
    config.timeIncrementMode = normalizeIncrementMode(config.timeIncrementMode);
    if (!config.timedStartElo || config.timedStartElo < 1) config.timedStartElo = TIMED_DEFAULT_START_ELO;
    return config;
  }

  saveConfig(config: EndlessConfig): void {
    try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch {}
  }

  loadHighscore(): number {
    try {
      const raw = localStorage.getItem(HIGHSCORE_KEY);
      if (raw) return parseInt(raw, 10) || 0;
    } catch {}
    return 0;
  }

  checkHighscore(maxRatingReached: number, currentHighscore: number): { highscore: number; isNew: boolean } {
    if (maxRatingReached > currentHighscore) {
      try { localStorage.setItem(HIGHSCORE_KEY, String(maxRatingReached)); } catch {}
      return { highscore: maxRatingReached, isNew: true };
    }
    return { highscore: currentHighscore, isNew: false };
  }

  loadSessionHistory(): EndlessSession[] {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      // Läufe auf Zeit gehören nicht in die klassische Historie (sie bestimmt die adaptive Kurve).
      if (raw) return ((JSON.parse(raw) || []) as EndlessSession[]).filter(s => !s.timeLimitSeconds);
    } catch {}
    return [];
  }

  // --- Bestwerte „auf Zeit“ ---

  loadTimedBests(): EndlessTimedBest[] {
    try {
      const raw = localStorage.getItem(TIMED_BESTS_KEY);
      if (raw) return (JSON.parse(raw) || []) as EndlessTimedBest[];
    } catch { /* gesperrter Speicher oder kaputtes JSON: ohne Bestwerte weiter */ }
    return [];
  }

  saveTimedBests(bests: readonly EndlessTimedBest[]): void {
    try { localStorage.setItem(TIMED_BESTS_KEY, JSON.stringify(bests)); } catch { /* Speicher voll/gesperrt: Server hält den Bestwert */ }
  }

  saveSessionHistory(history: EndlessSession[]): void {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch {}
  }

  // --- Offline-Puzzle-Pool (für Endless ohne Internet) ---
  saveOfflinePool(puzzles: PuzzleDto[]): void {
    try { localStorage.setItem(OFFLINE_POOL_KEY, JSON.stringify(puzzles ?? [])); } catch {}
  }

  loadOfflinePool(): PuzzleDto[] {
    try {
      const raw = localStorage.getItem(OFFLINE_POOL_KEY);
      if (raw) return JSON.parse(raw) || [];
    } catch {}
    return [];
  }

  clearOfflinePool(): void {
    try { localStorage.removeItem(OFFLINE_POOL_KEY); } catch {}
  }

  /**
   * Seed der lokal gecachten Kette (= eindeutiger Run-Seed). Wird beim Fortsetzen mit dem Seed
   * im Spielstand verglichen: stimmt er überein, ist der lokale Pool DIESE Run-Kette (Refresh auf
   * demselben Gerät → exakt dasselbe Puzzle). Sonst (anderes Gerät / überschrieben durch einen
   * Config-Prefetch) wird die Kette neu generiert. Leerstring = kein gültiger Ketten-Cache.
   */
  saveChainSeed(seed: string): void {
    try { localStorage.setItem(CHAIN_SEED_KEY, seed || ''); } catch {}
  }

  loadChainSeed(): string {
    try {
      return localStorage.getItem(CHAIN_SEED_KEY) || '';
    } catch {}
    return '';
  }

  recordSession(history: EndlessSession[], session: EndlessSession): EndlessSession[] {
    const updated = [...history, session];
    const trimmed = updated.length > MAX_HISTORY_SESSIONS
      ? updated.slice(-MAX_HISTORY_SESSIONS)
      : updated;
    this.saveSessionHistory(trimmed);
    return trimmed;
  }

  saveActiveGameLocal(state: object | null): void {
    try {
      if (state) {
        localStorage.setItem(ACTIVE_GAME_KEY, JSON.stringify(state));
      } else {
        localStorage.removeItem(ACTIVE_GAME_KEY);
        // Kein aktiver Lauf mehr → auch der sekündliche Live-Zeitstand ist obsolet.
        localStorage.removeItem(LIVE_ELAPSED_KEY);
      }
    } catch {}
  }

  loadActiveGameLocal(): object | null {
    try {
      const raw = localStorage.getItem(ACTIVE_GAME_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return null;
  }

  /** Live-Zeitstand des aktiven Laufs persistieren (Sekunden-Tick — der Spielstand selbst wird
   *  nur an Sync-Punkten geschrieben; so überlebt die Zeit einen Refresh mitten im Puzzle). */
  saveLiveElapsed(e: EndlessLiveElapsed): void {
    try { localStorage.setItem(LIVE_ELAPSED_KEY, JSON.stringify(e)); } catch {}
  }

  loadLiveElapsed(): EndlessLiveElapsed | null {
    try {
      const raw = localStorage.getItem(LIVE_ELAPSED_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return null;
  }

  // --- Server Sync ---

  /** Die anonyme Kennung — DIESELBE wie bei den Puzzle-Versuchen desselben Laufs, angelegt, falls es noch
   *  keine gibt; bei gesperrtem Speicher die Kennung dieses Seitenaufrufs. Vorher las Endless roh und bekam
   *  dort `null`: Lauf und Fortschritt erreichten den Server nie, die Versuche desselben Laufs schon. */
  private getSessionId(): string {
    return getOrCreateAnonSessionId(ANON_PUZZLE_SESSION_KEY);
  }

  loadFromServer(): Observable<EndlessSyncResponse | null> {
    // Server-Highscore merken, damit ein spaeterer Save ihn nicht unterbietet.
    const remember = tap((res: EndlessSyncResponse | null) => {
      const hs = res?.progress?.highscore;
      if (typeof hs === 'number') this.highestKnownHighscore = Math.max(this.highestKnownHighscore, hs);
    });
    if (this.authService.isLoggedIn) {
      return this.http.get<EndlessSyncResponse>(`${this.apiUrl}/progress`).pipe(
        remember, catchError(() => of(null))
      );
    }
    const sessionId = this.getSessionId();
    if (sessionId) {
      return this.http.get<EndlessSyncResponse>(`${this.apiUrl}/progress/anonymous`, {
        params: { sessionId }
      }).pipe(remember, catchError(() => of(null)));
    }
    return of(null);
  }

  saveProgressToServer(config: EndlessConfig, highscore: number, activeGameState: object | null): void {
    const now = Date.now();
    if (now - this.lastSaveTime < this.SAVE_DEBOUNCE_MS) {
      this.dropWaiting();
      this.waiting = { config, highscore, state: activeGameState };
      this.saveDebounceTimer = setTimeout(() => this.saveProgressImmediate(config, highscore, activeGameState), this.SAVE_DEBOUNCE_MS);
      return;
    }
    this.saveProgressImmediate(config, highscore, activeGameState);
  }

  /** Der wartende Stand ist überholt oder geht gerade hinaus. */
  private dropWaiting(): void {
    if (this.saveDebounceTimer) clearTimeout(this.saveDebounceTimer);
    this.saveDebounceTimer = null;
    this.waiting = null;
  }

  /** Seite wird verlassen: den jüngsten Stand ohne Antwort vormerken (wartend, sonst unterwegs — den kann der Browser abbrechen).
   *  Der nächste Start sendet ihn, und bis dahin gilt der örtliche; kommt die Antwort doch noch, räumt sie ihn weg. */
  private keepWaiting(): void {
    if (this.authService.isImpersonating) return;
    if (!this.waiting) {
      const s = this.sending;
      if (s && s.url === this.progressTarget({})?.url) this.offlineQueue.enqueueLatest('PUT', s.url, s.body, s.at);
      return;
    }
    const { config, highscore, state } = this.waiting;
    const target = this.progressTarget(this.progressBody(config, highscore, state));
    if (target) this.offlineQueue.enqueueLatest('PUT', target.url, target.body);
  }

  private doSaveProgress(config: EndlessConfig, highscore: number, activeGameState: object | null): void {
    // Während einer Admin-Impersonation nichts zum Server: der lokale (geräteweite) Stand ist der des Admins und
    // landete sonst als Konfiguration/Rekord im Zielkonto (Codereview F3-007; der Server sperrt die Wege zusätzlich).
    if (this.authService.isImpersonating) return;
    this.lastSaveTime = Date.now();
    const target = this.progressTarget(this.progressBody(config, highscore, activeGameState));
    if (!target) return;
    // Offline/gescheitert: den Stand (nur den letzten) über die Offline-Warteschlange nachschicken — sonst bliebe der
    // Server auf dem Spielstand von vor dem Funkloch, und der nächste Abgleich holte ihn als „Fortsetzen“ zurück
    // (G3-002). Ein direkt angekommener Stand verwirft ältere vorgemerkte, damit der Nachlauf ihn nicht überschreibt.
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.offlineQueue.enqueueLatest('PUT', target.url, target.body);
      return;
    }
    // Sendezeitpunkt mitführen (GF-R3): überlappen zwei PUTs (Latenz > Entprellung), räumt der Erfolg des älteren nur
    // ältere Vormerkungen, und ein spät scheiternder älterer verdrängt keinen jüngeren vorgemerkten Stand.
    const sentAt = Date.now();
    const mine = this.sending = { ...target, at: sentAt };
    const answered = () => { if (this.sending === mine) this.sending = null; };
    this.http.put(target.url, target.body).subscribe({
      next: () => { answered(); this.offlineQueue.drop('PUT', target.url, sentAt); },
      // Nur vorübergehende Fehler vormerken (GF-R4): ein 4xx (z. B. 403 während einer Impersonation) käme beim Nachlauf
      // genauso zurück und bliebe als Dauer-Eintrag kleben (hasPendingProgress dauerhaft true).
      error: (e: { status?: number } | null) => {
        answered();
        if (isTransientHttpStatus(e?.status ?? 0)) this.offlineQueue.enqueueLatest('PUT', target.url, target.body, sentAt);
      },
    });
  }

  private progressBody(config: EndlessConfig, highscore: number, activeGameState: object | null): object {
    // Highscore nie absenken: ein parallel (anderes Geraet/Tab) hoeher gemeldeter
    // Wert darf nicht durch einen lokal niedrigeren ueberschrieben werden.
    const safeHighscore = Math.max(highscore, this.highestKnownHighscore);
    this.highestKnownHighscore = safeHighscore;
    return {
      startElo: config.startElo,
      themes: config.themes || '',
      fasttrackThreshold1: config.fasttrackThreshold1 ?? null,
      fasttrackThreshold2: config.fasttrackThreshold2 ?? null,
      stockfishDepth: config.stockfishDepth,
      // „Schwächste Themen“ (1.019.1): jetzt im Konto — vorher nur am Gerät und nach dem Abmelden aus.
      worstTags: config.worstTags ?? false,
      highscore: safeHighscore,
      activeGameState: activeGameState ? JSON.stringify(activeGameState) : null
    };
  }

  /** URL + Rumpf des Spielstand-PUT für die aktuelle Identität (anonym: mit Sitzungskennung); null = keine Kennung. */
  private progressTarget(body: object): { url: string; body: object } | null {
    if (this.authService.isLoggedIn) return { url: `${this.apiUrl}/progress`, body };
    const sessionId = this.getSessionId();
    return sessionId ? { url: `${this.apiUrl}/progress/anonymous`, body: { ...body, sessionId } } : null;
  }

  /** Liegt ein lokal jüngerer Spielstand noch in der Offline-Warteschlange (Server hat ihn nicht)? Dann ist der
   *  Server-Spielstand älter und darf den lokalen nicht ersetzen (G3-002). */
  hasPendingProgress(): boolean {
    const target = this.progressTarget({});
    return !!target && this.offlineQueue.has('PUT', target.url);
  }

  saveProgressImmediate(config: EndlessConfig, highscore: number, activeGameState: object | null): void {
    this.dropWaiting();
    this.doSaveProgress(config, highscore, activeGameState);
  }

  recordSessionToServer(session: EndlessSession, puzzles: SessionPuzzleLog[] = []): Observable<number | null> {
    const body: any = {
      timestamp: session.timestamp,
      totalSolved: session.totalSolved,
      maxRating: session.maxRating,
      durationSeconds: session.durationSeconds,
      configJson: JSON.stringify(session.config),
      mistakeAtRatings: session.mistakeAtRatings.join(','),
      seed: session.seed ?? null,
      chainPuzzleIds: session.chainPuzzleIds ?? null,
      // Lauf auf Zeit (1.049.0): der Server hält ihn aus der klassischen Historie heraus und führt den Bestwert je Limit.
      timeLimitSeconds: session.timeLimitSeconds ?? null,
      timeIncrementSeconds: session.timeLimitSeconds ? (session.timeIncrementSeconds ?? 0) : null,
      timeIncrementMode: session.timeLimitSeconds ? normalizeIncrementMode(session.timeIncrementMode, session.timeIncrementSeconds ?? 0) : null,
      // Offenes Puzzle am Laufende (1.086.0) — kein Versuch, nur fürs „Fehler nachspielen“ im Verlauf.
      unfinishedPuzzleId: session.unfinishedPuzzleId ?? null,
      // Persistiert als Detail des Laufs; geloggt (Start-/Lösungszeit) nur Einträge mit startedAt > 0.
      puzzles: (puzzles ?? []).map(p => ({
        puzzleId: p.puzzleId,
        lichessId: p.lichessId,
        rating: p.rating,
        solved: p.solved,
        startedAt: p.startedAt,
        endedAt: p.endedAt,
      }))
    };

    if (this.authService.isLoggedIn) {
      const url = `${this.apiUrl}/sessions`;
      if (!navigator.onLine) { this.offlineQueue.enqueue('POST', url, body); return of(null); }
      return this.http.post<{ id: number }>(url, body).pipe(
        map(res => res?.id ?? null),
        catchError(() => { this.offlineQueue.enqueue('POST', url, body); return of(null); })
      );
    } else {
      const sessionId = this.getSessionId();
      if (sessionId) {
        const url = `${this.apiUrl}/sessions/anonymous`;
        const anonBody = { ...body, sessionId };
        if (!navigator.onLine) { this.offlineQueue.enqueue('POST', url, anonBody); return of(null); }
        return this.http.post<{ id: number }>(url, anonBody).pipe(
          map(res => res?.id ?? null),
          catchError(() => { this.offlineQueue.enqueue('POST', url, anonBody); return of(null); })
        );
      }
      return of(null);
    }
  }

  /** Detail eines Laufs (mit den einzelnen Puzzle-Versuchen) für die History-Detail-Ansicht laden. */
  getSessionDetail(sessionId: number): Observable<EndlessSessionDetailDto | null> {
    return this.http.get<EndlessSessionDetailDto>(`${this.apiUrl}/sessions/${sessionId}`).pipe(
      catchError(() => of(null))
    );
  }

  /** `true` = der Server hat archiviert, `false` = Fehler (offline, 5xx …) — der Aufrufer meldet das. */
  archiveSession(sessionId: number): Observable<boolean> {
    return this.http.post(`${this.apiUrl}/archive`, { sessionIds: [sessionId], archive: true }).pipe(
      map(() => true),
      catchError(() => of(false))
    );
  }

  bulkImportSessionsToServer(sessions: EndlessSession[]): void {
    if (sessions.length === 0) return;
    const mapped = sessions.map(s => ({
      timestamp: s.timestamp,
      totalSolved: s.totalSolved,
      maxRating: s.maxRating,
      durationSeconds: s.durationSeconds,
      configJson: JSON.stringify(s.config),
      mistakeAtRatings: s.mistakeAtRatings.join(','),
      timeLimitSeconds: s.timeLimitSeconds ?? null,
      timeIncrementSeconds: s.timeLimitSeconds ? (s.timeIncrementSeconds ?? 0) : null,
      timeIncrementMode: s.timeLimitSeconds ? normalizeIncrementMode(s.timeIncrementMode, s.timeIncrementSeconds ?? 0) : null
    }));

    if (this.authService.isLoggedIn) {
      this.http.post(`${this.apiUrl}/sessions/bulk`, { sessions: mapped })
        .pipe(catchError(() => of(null))).subscribe();
    } else {
      const sessionId = this.getSessionId();
      if (sessionId) {
        this.http.post(`${this.apiUrl}/sessions/bulk/anonymous`, { sessionId, sessions: mapped })
          .pipe(catchError(() => of(null))).subscribe();
      }
    }
  }

  claimEndlessSession(): Observable<any> {
    const sessionId = readAnonSessionId(ANON_PUZZLE_SESSION_KEY);   // nichts anlegen: ohne Kennung nichts zu übernehmen
    if (!sessionId) return of(null);
    return this.http.post(`${this.apiUrl}/claim-session`, { anonymousSessionId: sessionId })
      .pipe(catchError(() => of(null)));
  }

  // --- Merge helpers ---

  mergeServerData(
    localConfig: EndlessConfig,
    localHighscore: number,
    localHistory: EndlessSession[],
    serverData: EndlessSyncResponse
  ): { config: EndlessConfig; highscore: number; history: EndlessSession[] } {
    let config = localConfig;
    let highscore = localHighscore;
    let history = localHistory;

    if (serverData.progress) {
      const sp = serverData.progress;
      // Server wins if it has data — aber nur für die Felder, die er kennt. `worstTags` kennt er seit 1.019.1; ein
      // Stand von davor (null) lässt den lokalen Wert stehen, sonst wäre „schwächste Themen" nach jedem Besuch aus.
      config = {
        ...localConfig,
        startElo: sp.startElo,
        themes: sp.themes,
        fasttrackThreshold1: sp.fasttrackThreshold1 ?? undefined,
        fasttrackThreshold2: sp.fasttrackThreshold2 ?? undefined,
        stockfishDepth: sp.stockfishDepth,
        ...(typeof sp.worstTags === 'boolean' ? { worstTags: sp.worstTags } : {}),
      };
      highscore = Math.max(localHighscore, sp.highscore);
    }

    if (serverData.sessions.length > 0) {
      history = serverData.sessions.map(s => this.mapServerSession(s)).filter(s => !s.timeLimitSeconds);
    }

    // Persist merged data locally
    this.saveConfig(config);
    try { localStorage.setItem(HIGHSCORE_KEY, String(highscore)); } catch {}
    this.saveSessionHistory(history);

    return { config, highscore, history };
  }

  /** Migrations-Flag pro Identitaet (User-Id bzw. anonyme Session), nicht global. */
  private syncedKey(): string {
    if (this.authService.isLoggedIn) {
      const uid = this.authService.currentUser?.userId;
      return uid != null ? `${SYNCED_KEY}:u${uid}` : SYNCED_KEY;
    }
    const sid = this.getSessionId();
    return sid ? `${SYNCED_KEY}:a${sid}` : SYNCED_KEY;
  }

  migrateLocalToServer(config: EndlessConfig, highscore: number, history: EndlessSession[]): void {
    // Impersonation: die lokalen Läufe gehören dem Admin, nicht dem Zielkonto — nichts hochladen und den Merker
    // NICHT setzen, damit das Zielkonto später selbst migrieren kann (Codereview F3-007).
    if (this.authService.isImpersonating) return;
    const key = this.syncedKey();
    try {
      // Legacy: frueher existierte nur ein globaler Flag. Ist er gesetzt und ein User
      // eingeloggt, uebernehmen wir ihn fuer DIESE Identitaet (keine Doppel-Migration)
      // und entfernen den globalen Flag, damit andere Identitaeten kuenftig migrieren.
      if (key !== SYNCED_KEY && localStorage.getItem(SYNCED_KEY)) {
        localStorage.setItem(key, '1');
        localStorage.removeItem(SYNCED_KEY);
        return;
      }
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {}

    // Push config + highscore
    this.saveProgressImmediate(config, highscore, null);

    // Push existing sessions
    if (history.length > 0) {
      this.bulkImportSessionsToServer(history);
    }
  }

  private mapServerSession(s: EndlessSessionDto): EndlessSession {
    let config: EndlessConfig = { startElo: 700, themes: '', stockfishDepth: 16 };
    try { config = JSON.parse(s.configJson); } catch {}
    return {
      timestamp: s.timestamp,
      config,
      totalSolved: s.totalSolved,
      maxRating: s.maxRating,
      durationSeconds: s.durationSeconds,
      mistakeAtRatings: s.mistakeAtRatings ? s.mistakeAtRatings.split(',').map(Number).filter(n => !isNaN(n)) : [],
      seed: s.seed,
      chainPuzzleIds: s.chainPuzzleIds,
      ...(s.timeLimitSeconds ? { timeLimitSeconds: s.timeLimitSeconds, timeIncrementSeconds: s.timeIncrementSeconds ?? 0,
                                 timeIncrementMode: normalizeIncrementMode(s.timeIncrementMode, s.timeIncrementSeconds ?? 0) } : {}),
    };
  }
}

/** Bestwerte zusammenführen (je Zeitlimit, Zeitgutschrift UND Art der Gutschrift das Maximum jedes Felds) — Server und
 *  Gerät, oder ein neuer Lauf. Einträge ohne Gutschrift (vor 1.065.0) zählen als 0 s, ohne Art (vor 1.092.0) als Bonus. */
export function mergeTimedBests(...lists: readonly (readonly EndlessTimedBest[] | null | undefined)[]): EndlessTimedBest[] {
  const byKey = new Map<string, EndlessTimedBest>();
  for (const list of lists) {
    for (const b of list ?? []) {
      if (!b || !(b.timeLimitSeconds > 0)) continue;
      const inc = b.timeIncrementSeconds ?? 0;
      const mode = normalizeIncrementMode(b.timeIncrementMode, inc);
      const key = `${b.timeLimitSeconds}+${inc}${mode === 'delay' ? 'd' : ''}`;
      const cur = byKey.get(key);
      const head = { timeLimitSeconds: b.timeLimitSeconds, timeIncrementSeconds: inc, ...(mode === 'delay' ? { timeIncrementMode: mode } : {}) };
      byKey.set(key, cur
        ? { ...head, bestSolved: Math.max(cur.bestSolved, b.bestSolved || 0),
            bestMaxRating: Math.max(cur.bestMaxRating, b.bestMaxRating || 0), runs: Math.max(cur.runs, b.runs || 0) }
        : { ...head, bestSolved: b.bestSolved || 0, bestMaxRating: b.bestMaxRating || 0, runs: b.runs || 0 });
    }
  }
  const delayRank = (b: EndlessTimedBest) => (b.timeIncrementMode === 'delay' ? 1 : 0);
  return [...byKey.values()].sort((a, b) =>
    a.timeLimitSeconds - b.timeLimitSeconds || (a.timeIncrementSeconds ?? 0) - (b.timeIncrementSeconds ?? 0) || delayRank(a) - delayRank(b));
}

/** Bestwert genau dieser Kombination (Zeitlimit, Zeitgutschrift, Art) — fehlende Gutschrift = 0, fehlende Art = Bonus. */
export function findTimedBest(bests: readonly EndlessTimedBest[], limitSeconds: number | null | undefined,
                              incrementSeconds: number | null | undefined,
                              mode?: TimeIncrementMode | string | null): EndlessTimedBest | null {
  if (!limitSeconds) return null;
  const inc = incrementSeconds ?? 0;
  const m = normalizeIncrementMode(mode, inc);
  return bests.find(b => b.timeLimitSeconds === limitSeconds && (b.timeIncrementSeconds ?? 0) === inc
    && normalizeIncrementMode(b.timeIncrementMode, inc) === m) ?? null;
}
