import { DestroyRef, Injectable, Signal, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from './auth.service';
import { Observable, Subject, catchError, distinctUntilChanged, map, of, shareReplay, skip, tap } from 'rxjs';

import { ThemeMode } from './theme-mode';
import {
  UiPrefEntry, collectUiPrefChanges, commitUiPrefChanges, mergeUiPrefsFromProfile,
} from './ui-prefs-sync';
import { localStore, readRaw, writeRaw } from './local-json-store';
import { registerLogoutFlush } from './logout-flush';
import { MoveNotation, isMoveNotation, sanNotation, setSanNotation } from '../shared/chess/san-notation';
import { loadChosenKeys } from '../shared/shortcuts/shortcut-storage';

const BOARD_THEME_KEY = 'rookhub_board_theme';
const PIECE_SET_KEY = 'rookhub_piece_set';
const MOVE_NOTATION_KEY = 'rookhub_move_notation';
const PUZZLE_CONFIG_KEY = 'rookhub_puzzle_config';
const BOOK_PUZZLE_CONFIG_KEY = 'rookhub_book_puzzle_config';
const THEME_MODE_KEY = 'rookhub_theme_mode';
const VISUALIZATION_KEY = 'rookhub_visualization';
const VIZ_ARROW_KEY = 'rookhub_viz_arrow';
const OFFPATH_WARN_KEY = 'rookhub_offpath_warn_moves';
const EN_PASSANT_FORCED_KEY = 'rookhub_en_passant_forced';

/** Gemerkte Wahl mit Zeitstempel (ms) — Server und Gerät führen je Schlüssel zusammen, der jüngere gewinnt. */
export interface SolveModeChoice { mode: 'training' | 'easy'; at: number; }
export interface CourseLanguageChoice { lang: string; at: number; }

export interface ProfilePreferences {
  boardTheme: string | null;
  pieceSet: string | null;
  stockfishDepth: number | null;
  puzzleDifficulty: string | null;
  bookStockfishDepth: number | null;
  /** Spielweise je Puzzle-Bereich (`SolveModeService`). Beim PUT: nur die geänderten Einträge. */
  solveModes?: Record<string, SolveModeChoice> | null;
  /** Sprachwahl je Kurs (`CourseLanguageService`, Schlüssel `b<bookId>`). Beim PUT: nur die geänderten. */
  courseLanguages?: Record<string, CourseLanguageChoice> | null;
  /** Anzeige-Vorlieben der Oberflächen (`ui-prefs-sync.ts`): Speicher-Schlüssel → roher Wert. */
  uiPrefs?: Record<string, UiPrefEntry> | null;
  /** Sprache der Partie-Zusammenfassungen (1.150.0, `SummaryLanguageService`): `null` = wie die Oberfläche; beim PUT `''` = zurücksetzen. */
  summaryLanguage?: string | null;
  /** Zugschreibweise: `figurine`, `english`; `null` = wie die Sprache (beim PUT `language` = zurücksetzen). */
  moveNotation?: string | null;
}

/** Aussehen des Bretts (Brett-Design + Figurensatz), gilt für jedes Brett der Oberfläche. */
export interface BoardLook { boardTheme: string; pieceSet: string; }

/** Ein geladenes Profil samt Konto, zu dem es gehört. */
export interface LoadedProfile { userId: number; profile: ProfilePreferences; }

@Injectable({ providedIn: 'root' })
export class PreferencesService {
  /** Brett-Design + Figurensatz als Signal: `app-chess-board` (und die anderen Bretter) folgen damit SOFORT einer
   *  Änderung über die Brett-Einstellung (`shared/board-look/`), auch unter OnPush-Eltern (1.090.0). */
  private readonly lookState = signal<BoardLook>({ boardTheme: 'brown', pieceSet: 'cburnett' });
  readonly boardLook: Signal<BoardLook> = this.lookState.asReadonly();

  get boardTheme(): string { return this.lookState().boardTheme; }
  set boardTheme(v: string) { this.lookState.update(l => ({ ...l, boardTheme: v })); }
  get pieceSet(): string { return this.lookState().pieceSet; }
  set pieceSet(v: string) { this.lookState.update(l => ({ ...l, pieceSet: v })); }
  /** Zugschreibweise: der Zustand ist das Modul-Signal `sanNotation`; geschrieben wird es nur hier. */
  get moveNotation(): MoveNotation { return sanNotation(); }
  stockfishDepth = 16;
  puzzleDifficulty = 'normal';
  bookStockfishDepth = 16;
  themeMode: ThemeMode = 'fixed';
  /** Visualisierungs-Level 0-4 (nur lokal, geräteabhängig — kein Server-Sync). */
  visualization = 1;
  /** Standard-Puzzle: „5 schwächste Themen trainieren" (nur lokal, geräteabhängig). */
  puzzleWorstTags = false;
  /** Standard-Puzzle: „Gelöste ausschließen" (nur lokal, geräteabhängig — wie puzzleWorstTags). */
  puzzleExcludeSolved = false;
  /** Gegnerzug-Pfeil im Viz-Modus anzeigen (nur lokal). */
  vizArrow = true;
  /** Nach wie vielen off-path-Zügen (gegen Stockfish) gewarnt wird, wenn die Eval nicht mind. +2
   *  für den Spieler ist. 0 = nie warnen. Default 3. Nur lokal (geräteabhängig). */
  offPathWarnMoves = 3;
  /** Anarchy/Crazy-Brett: „en passant forciert" (wenn möglich, ist e.p. Pflicht). Default an;
   *  in den Einstellungen abwählbar. Nur lokal (geräteabhängig). */
  enPassantForced = true;

  /**
   * Profil des Kontos geladen (nach dem Anmelden, Kontowechsel, Impersonation …). Daran hängen sich die Dienste,
   * deren Wahl im Profil liegt (Spielweise, Kurs-Sprache), und führen ihren Gerätestand damit zusammen.
   */
  readonly profileLoaded$ = new Subject<LoadedProfile>();

  /** Es gilt ein anderes Konto (oder keins): im Speicher Gehaltenes neu vom Gerät lesen. */
  readonly accountChanged$ = new Subject<void>();

  /** Eine Anfrage je Konto, geteilt — auch die gerade laufende (siehe {@link serverProfile}). */
  private profileCache: { userId: number; profile$: Observable<ProfilePreferences | null> } | null = null;

  constructor(private http: HttpClient, private authService: AuthService) {
    this.loadFromLocalStorage();
    // Optional: Specs ersetzen den AuthService oft durch ein schlichtes Objekt.
    this.authService.currentUser$?.pipe(map(u => u?.userId ?? null), distinctUntilChanged(), skip(1),
      takeUntilDestroyed()).subscribe(() => { this.loadFromLocalStorage(); this.accountChanged$.next(); });
    // Anzeige-Vorlieben: geänderte hochladen, wenn der Tab in den Hintergrund geht (Gerätewechsel, App zu) und beim
    // Abmelden (mit dem Token der endenden Sitzung, vor dem Räumen).
    if (typeof document !== 'undefined') {
      const onHide = () => { if (document.visibilityState === 'hidden') this.flushUiPrefs(); };
      document.addEventListener('visibilitychange', onHide);
      inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', onHide));
    }
    const unregister = registerLogoutFlush(token => this.flushUiPrefs(token));
    inject(DestroyRef).onDestroy(unregister);
  }

  /** Geänderte Anzeige-Vorlieben ins Profil (nur angemeldet bzw. mit dem übergebenen Token; nie beim Ansehen eines
   *  anderen Kontos). */
  flushUiPrefs(token?: string): void {
    if (this.authService.isImpersonating) return;
    if (!token && !this.authService.isLoggedIn) return;
    const changes = collectUiPrefChanges();
    if (!Object.keys(changes).length) return;
    const options = token ? { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) } : {};
    const userId = this.accountId();
    this.http.put('/api/profile', { uiPrefs: changes }, options).pipe(catchError(() => of(null)))
      .subscribe(r => { if (r !== null && this.accountId() === userId) commitUiPrefChanges(changes); });
  }

  /** Anzeige-Vorlieben aus dem Profil einarbeiten (Profil gewinnt, jüngerer gewinnt), Fehlendes hochladen. */
  private mergeUiPrefs(profile: ProfilePreferences): void {
    const { upload, changed } = mergeUiPrefsFromProfile(profile.uiPrefs);
    if (changed) this.loadFromLocalStorage();
    if (Object.keys(upload).length) this.saveToServer({ uiPrefs: upload });
  }

  /** Read all preferences from localStorage (synchronous, instant). */
  private loadFromLocalStorage(): void {
    // Erst die Vorgaben: was am Gerät nicht (mehr) steht, darf nicht vom vorigen Konto stehen bleiben.
    this.themeMode = 'fixed';
    this.stockfishDepth = 16;
    this.puzzleDifficulty = 'normal';
    this.puzzleWorstTags = false;
    this.puzzleExcludeSolved = false;
    this.bookStockfishDepth = 16;
    this.visualization = 1;
    this.vizArrow = true;
    this.offPathWarnMoves = 3;
    this.enPassantForced = true;
    try { this.boardTheme = localStorage.getItem(BOARD_THEME_KEY) || 'brown'; } catch {}
    try { this.pieceSet = localStorage.getItem(PIECE_SET_KEY) || 'cburnett'; } catch {}
    const n = readRaw(localStore(), MOVE_NOTATION_KEY);
    setSanNotation(isMoveNotation(n) ? n : 'language');
    loadChosenKeys();
    try {
      const tm = localStorage.getItem(THEME_MODE_KEY);
      if (tm === 'fixed' || tm === 'random' || tm === 'crazy') this.themeMode = tm;
    } catch {}
    try {
      const raw = localStorage.getItem(PUZZLE_CONFIG_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved.stockfishDepth) this.stockfishDepth = this.clampDepth(saved.stockfishDepth);
        if (saved.difficulty) this.puzzleDifficulty = saved.difficulty;
        if (typeof saved.worstTags === 'boolean') this.puzzleWorstTags = saved.worstTags;
        if (typeof saved.excludeSolved === 'boolean') this.puzzleExcludeSolved = saved.excludeSolved;
      }
    } catch {}
    try {
      const raw = localStorage.getItem(BOOK_PUZZLE_CONFIG_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved.stockfishDepth) this.bookStockfishDepth = this.clampDepth(saved.stockfishDepth);
      }
    } catch {}
    try {
      const viz = localStorage.getItem(VISUALIZATION_KEY);
      if (viz !== null) {
        // Backward-compat: '0'→0, '1'→1, other→parseInt clamped 0-4
        const n = parseInt(viz, 10);
        this.visualization = isNaN(n) ? 1 : Math.max(0, Math.min(4, n));
      }
    } catch {}
    try {
      const arrow = localStorage.getItem(VIZ_ARROW_KEY);
      if (arrow !== null) this.vizArrow = arrow !== 'false';
    } catch {}
    try {
      const w = localStorage.getItem(OFFPATH_WARN_KEY);
      if (w !== null) { const n = parseInt(w, 10); if (!isNaN(n)) this.offPathWarnMoves = Math.max(0, Math.min(20, n)); }
    } catch {}
    try {
      const ep = localStorage.getItem(EN_PASSANT_FORCED_KEY);
      if (ep !== null) this.enPassantForced = ep !== 'false';
    } catch {}
  }

  setOffPathWarnMoves(n: number): void {
    this.offPathWarnMoves = Math.max(0, Math.min(20, Math.round(n) || 0));
    try { localStorage.setItem(OFFPATH_WARN_KEY, String(this.offPathWarnMoves)); } catch {}
  }

  setEnPassantForced(val: boolean): void {
    this.enPassantForced = val;
    try { localStorage.setItem(EN_PASSANT_FORCED_KEY, String(val)); } catch {}
  }

  setVisualization(level: number): void {
    this.visualization = Math.max(0, Math.min(4, level));
    try { localStorage.setItem(VISUALIZATION_KEY, String(this.visualization)); } catch {}
  }

  setVizArrow(val: boolean): void {
    this.vizArrow = val;
    try { localStorage.setItem(VIZ_ARROW_KEY, String(val)); } catch {}
  }

  /** Konto-Id der angemeldeten Sitzung (`null` = Gast). */
  accountId(): number | null {
    return this.authService.currentUser?.userId ?? null;
  }

  /**
   * Das Profil des angemeldeten Kontos, je Konto höchstens EINMAL geholt und geteilt (eine laufende Anfrage
   * eingeschlossen) — so warten mehrere Dienste auf dieselbe Antwort. `force` holt neu (nach dem Anmelden).
   * `null` = Gast oder Fehler; ein Fehler wird nicht gemerkt, der nächste Aufruf versucht es wieder.
   */
  serverProfile(force = false): Observable<ProfilePreferences | null> {
    if (!this.authService.isLoggedIn) return of(null);
    const userId = this.accountId() ?? 0;
    if (!force && this.profileCache?.userId === userId) return this.profileCache.profile$;
    const notation = this.moveNotation;
    const profile$ = this.http.get<ProfilePreferences>('/api/profile').pipe(
      catchError(() => of(null)),
      // Kam die Antwort erst nach einem Kontowechsel, gehört sie zu niemandem mehr.
      map(profile => (this.accountId() ?? 0) === userId ? profile : null),
      tap(profile => {
        if (profile) {
          this.mergeUiPrefs(profile);
          // `null` heißt „wie die Sprache" und überschreibt auch einen alten Gerätewert; wer während der Anfrage
          // umgestellt hat, behält seine Wahl.
          if (profile.moveNotation !== undefined && this.moveNotation === notation) {
            this.storeMoveNotation(isMoveNotation(profile.moveNotation) ? profile.moveNotation : 'language');
          }
          this.profileLoaded$.next({ userId, profile });
        }
        else if (this.profileCache?.profile$ === profile$) this.profileCache = null;
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    this.profileCache = { userId, profile$ };
    return profile$;
  }

  /** Fetch preferences from server profile and overwrite localStorage. Called after login. */
  loadFromServer(): void {
    if (!this.authService.isLoggedIn) return;
    this.serverProfile(true).subscribe(profile => {
      if (!profile) return;
      if (profile.boardTheme) {
        this.boardTheme = profile.boardTheme;
        try { localStorage.setItem(BOARD_THEME_KEY, profile.boardTheme); } catch {}
      }
      if (profile.pieceSet) {
        this.pieceSet = profile.pieceSet;
        try { localStorage.setItem(PIECE_SET_KEY, profile.pieceSet); } catch {}
      }
      if (profile.stockfishDepth != null) {
        this.stockfishDepth = this.clampDepth(profile.stockfishDepth);
        this.savePuzzleConfigLocal();
      }
      if (profile.puzzleDifficulty) {
        this.puzzleDifficulty = profile.puzzleDifficulty;
        this.savePuzzleConfigLocal();
      }
      if (profile.bookStockfishDepth != null) {
        this.bookStockfishDepth = this.clampDepth(profile.bookStockfishDepth);
        this.saveBookConfigLocal();
      }
    });
  }

  setBoardTheme(theme: string): void {
    this.boardTheme = theme;
    try { localStorage.setItem(BOARD_THEME_KEY, theme); } catch {}
    this.saveToServer({ boardTheme: theme });
  }

  setPieceSet(set: string): void {
    this.pieceSet = set;
    try { localStorage.setItem(PIECE_SET_KEY, set); } catch {}
    this.saveToServer({ pieceSet: set });
  }

  setMoveNotation(notation: MoveNotation): void {
    this.storeMoveNotation(notation);
    this.saveToServer({ moveNotation: notation });
  }

  private storeMoveNotation(notation: MoveNotation): void {
    setSanNotation(notation);
    writeRaw(localStore(), MOVE_NOTATION_KEY, notation);
  }

  setThemeMode(mode: ThemeMode): void {
    this.themeMode = mode;
    try { localStorage.setItem(THEME_MODE_KEY, mode); } catch {}
  }

  setStockfishDepth(depth: number): void {
    this.stockfishDepth = this.clampDepth(depth);
    this.savePuzzleConfigLocal();
    this.saveToServer({ stockfishDepth: this.stockfishDepth });
  }

  setPuzzleDifficulty(difficulty: string): void {
    this.puzzleDifficulty = difficulty;
    this.savePuzzleConfigLocal();
    this.saveToServer({ puzzleDifficulty: difficulty });
  }

  setPuzzleWorstTags(enabled: boolean): void {
    this.puzzleWorstTags = enabled;
    this.savePuzzleConfigLocal();
  }

  setPuzzleExcludeSolved(enabled: boolean): void {
    this.puzzleExcludeSolved = enabled;
    this.savePuzzleConfigLocal();
  }

  setBookStockfishDepth(depth: number): void {
    this.bookStockfishDepth = this.clampDepth(depth);
    this.saveBookConfigLocal();
    this.saveToServer({ bookStockfishDepth: this.bookStockfishDepth });
  }

  private savePuzzleConfigLocal(): void {
    try {
      localStorage.setItem(PUZZLE_CONFIG_KEY, JSON.stringify({
        stockfishDepth: this.stockfishDepth,
        difficulty: this.puzzleDifficulty,
        worstTags: this.puzzleWorstTags,
        excludeSolved: this.puzzleExcludeSolved
      }));
    } catch {}
  }

  private saveBookConfigLocal(): void {
    try {
      localStorage.setItem(BOOK_PUZZLE_CONFIG_KEY, JSON.stringify({
        stockfishDepth: this.bookStockfishDepth
      }));
    } catch {}
  }

  /** Fire-and-forget PUT to server (only when logged in, never while viewing another account). Auch für die Dienste mit Wahl im Profil (Spielweise,
   *  Kurs-Sprache) — der Server führt deren Einträge je Schlüssel zusammen. */
  saveToServer(partial: Partial<ProfilePreferences>): void {
    if (!this.authService.isLoggedIn || this.authService.isImpersonating) return;
    this.http.put('/api/profile', partial).pipe(
      catchError(() => of(null))
    ).subscribe();
  }

  private clampDepth(d: number): number {
    return Math.max(1, Math.min(24, d));
  }
}
