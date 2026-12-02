import { signal } from '@angular/core';
import { PuzzleRatingRange, PuzzleService } from './puzzle.service';
import {
  EndlessConfig, EndlessSession, EndlessStorageService, EndlessSyncResponse, EndlessTimedBest, findTimedBest, mergeTimedBests,
} from './endless-storage.service';
import { ChainBlockRequest } from './endless-chain.service';
import { EndlessFasttrackState } from './endless-fasttrack-state';
import { buildBatchThemes, ENDLESS_CHAIN_BLOCK, TIMED_DEFAULT_START_ELO, TimeIncrementMode } from './endless-prefetch.util';
import { AuthService } from '../../core/auth.service';
import { isEndlessShareLink, sharedConfigFromQuery } from './endless-share-link';

/**
 * Spieler-Seite des Endlos-Modus (Zerlegung A4): Konfiguration (Start-Rating, Themen, Tiefe, Schwellen), Rekord,
 * abgeschlossene Läufe, Rating-Spanne der Puzzle-DB und die daraus abgeleiteten Ketten-Parameter. Gehört zum
 * {@link EndlessRunStore}; reine Klasse ohne DI (Signals für die Anzeige).
 */
export class EndlessProfile {
  config: EndlessConfig = { startElo: 700, themes: '', stockfishDepth: 16 };
  readonly highscore = signal(0);
  readonly sessionHistory = signal<EndlessSession[]>([]);
  /** Bestwerte der Läufe auf Zeit je Zeitlimit (Gerät + Server zusammengeführt); getrennt von Highscore/History. */
  readonly timedBests = signal<EndlessTimedBest[]>([]);
  puzzleRange: PuzzleRatingRange = { min: 100, max: 3000 };
  /** Konfigurationswerte aus dem Deep-Link (?themes/?elo). Gelten für diesen Aufruf und werden nach dem
   *  asynchronen Server-Abgleich erneut angewendet, statt vom gespeicherten Server-Stand überschrieben zu werden. */
  readonly urlConfigOverrides: Partial<EndlessConfig> = {};
  /** Schwächste Themen des Users (für „5 schwächste Themen trainieren"). */
  worstThemes: string[] = [];
  /** Manuell eingegebene Themen, gemerkt während „schwächste Themen" aktiv ist (Wiederherstellung beim Abschalten). */
  private savedManualThemes = '';
  /** Fasttrack-Schwellen (T1/T2) der Ketten-Kurve. */
  readonly fasttrack = new EndlessFasttrackState();

  constructor(
    private readonly storage: EndlessStorageService,
    private readonly puzzleService: PuzzleService,
    private readonly auth: AuthService,
  ) {}

  /** Erster Lauf des Users (keine abgeschlossene Session in der Historie) → bewusst steile, schnell tödliche
   *  Kurve (2000 nach 15, 3000 nach 30 Puzzles), bis genug Daten für die adaptive Kurve vorliegen. */
  isFirstRun(): boolean { return !this.sessionHistory().some(s => !s.timeLimitSeconds); }

  /** Bestwert für dieses Zeitlimit mit dieser Zeitgutschrift je gelöstem Puzzle; `null` = noch kein Lauf damit. */
  timedBest(seconds: number, increment = 0, mode: TimeIncrementMode = 'bonus'): EndlessTimedBest | null {
    return findTimedBest(this.timedBests(), seconds, increment, mode);
  }

  /** Beendeten Lauf auf Zeit in die Bestwerte aufnehmen (lokal sofort, auch offline). `true` = neuer Bestwert
   *  (mehr gelöst als bisher mit diesem Limit und dieser Gutschrift; der erste Lauf zählt, sobald er mindestens ein
   *  Puzzle löst). */
  recordTimedRun(seconds: number, increment: number, solved: number, maxRating: number,
                 mode: TimeIncrementMode = 'bonus'): boolean {
    const prev = this.timedBest(seconds, increment, mode);
    const run: EndlessTimedBest = {
      timeLimitSeconds: seconds, timeIncrementSeconds: increment, timeIncrementMode: mode, bestSolved: solved, bestMaxRating: maxRating,
      runs: (prev?.runs ?? 0) + 1,
    };
    const next = mergeTimedBests(this.timedBests(), [run]);
    this.timedBests.set(next);
    this.storage.saveTimedBests(next);
    return solved > (prev?.bestSolved ?? 0);
  }

  /** Lokaler Stand sofort (ohne Latenz). */
  loadLocal(): void {
    this.config = this.storage.loadConfig(this.config);
    this.highscore.set(this.storage.loadHighscore());
    this.sessionHistory.set(this.storage.loadSessionHistory());
    this.timedBests.set(this.storage.loadTimedBests());
  }

  /** Server-Stand einmischen. Basis ist der gespeicherte Stand: Deep-Link-Werte gehören nicht in den Speicher
   *  (sonst wäre z. B. „schwächste Themen" nach einem geteilten Themen-Link dauerhaft aus). Ein schon laufender
   *  Lauf (?start=1/?resume=1 vor der Antwort) behält seine Konfiguration — Kettenblöcke und Stockfish-Tiefe lesen
   *  `config`; im Config-Screen (`onConfigScreen`) gelten die Link-Werte weiter. */
  mergeServer(serverData: EndlessSyncResponse, onConfigScreen: boolean): void {
    const merged = this.storage.mergeServerData(
      this.storage.loadConfig(this.config), this.highscore(), this.sessionHistory(), serverData
    );
    if (onConfigScreen) {
      this.config = { ...this.storage.loadConfig(merged.config), ...this.urlConfigOverrides };
    }
    this.highscore.set(merged.highscore);
    this.sessionHistory.set(merged.history);
    if (serverData.timedBests?.length) {
      const bests = mergeTimedBests(this.timedBests(), serverData.timedBests);
      this.timedBests.set(bests);
      this.storage.saveTimedBests(bests);
    }
    this.computeFasttrackSteps();
  }

  /** Deep-Link-Werte (?themes/?elo) für diesen Aufruf übernehmen (siehe {@link urlConfigOverrides}). */
  applyUrlOverrides(overrides: Partial<EndlessConfig>): void {
    Object.assign(this.urlConfigOverrides, overrides);
    Object.assign(this.config, this.urlConfigOverrides);
    // Teilen-Link mit eigenen Ketten-Schwellen (oder „automatisch“) → Kurve neu rechnen (loadLocal rechnete vorher).
    if ('fasttrackThreshold1' in overrides || 'fasttrackThreshold2' in overrides) this.computeFasttrackSteps();
  }

  clampConfig(): void {
    const clamp = (v: number) => Math.max(this.puzzleRange.min, Math.min(this.puzzleRange.max, v));
    this.config.startElo = clamp(this.config.startElo);
    this.config.timedStartElo = clamp(this.config.timedStartElo || TIMED_DEFAULT_START_ELO);
  }

  /** Konfiguration lokal + am Server sichern; `activeGame` = mitzuschickender Spielstand (null = kein offener Lauf). */
  saveConfig(activeGame: object | null): void {
    this.storage.saveConfig(this.config);
    this.storage.saveProgressToServer(this.config, this.highscore(), activeGame);
  }

  /** Aktive Themen-Filter für die Sichtbar-Anzeige (Config + Run). Leer = kein Filter. */
  activeFilterThemes(): string[] {
    const src = (this.config.worstTags ? this.worstThemes.join(' ') : this.config.themes) || '';
    return src.trim().split(/\s+/).filter(Boolean);
  }

  /** Toggle „5 schwächste Themen trainieren": schwächste Themen laden und in die Editbox schreiben (sichtbar).
   *  `save` sichert die Konfiguration (die Seite kennt den Lauf-Zustand dafür). */
  toggleWorstTags(enabled: boolean, save: () => void): void {
    if (enabled) {
      this.savedManualThemes = this.config.themes;
      this.ensureWorstThemes(() => { this.config.themes = this.worstThemes.join(' '); save(); });
    } else {
      this.config.themes = this.savedManualThemes;
      this.worstThemes = [];   // beim nächsten Aktivieren frisch laden
      save();
    }
  }

  /** Lädt die schwächsten Themen (nur eingeloggt + Option aktiv), ruft danach cb. */
  ensureWorstThemes(cb: () => void): void {
    if (!this.config.worstTags || !this.auth.isLoggedIn || this.worstThemes.length) { cb(); return; }
    this.puzzleService.getWorstThemes().subscribe({
      next: t => { this.worstThemes = t; cb(); },
      error: () => cb(),
    });
  }

  /** Themen-Filter für die Ketten-Generierung: „schwächste Themen" (ODER) hat Vorrang vor dem manuellen Themenfeld (UND). */
  batchThemes(): { themes?: string; themesAny?: string } {
    return buildBatchThemes(this.config.worstTags ?? false, this.worstThemes, this.config.themes);
  }

  computeFasttrackSteps(): void { this.fasttrack.compute(this.config, this.sessionHistory()); }

  /** Parameter eines Ketten-Blocks [startIndex, startIndex+count) entlang der aktuellen Kurve. `timedStartElo`
   *  gesetzt = Lauf auf Zeit: lineare Kette ab dieser Elo (die adaptive Kurve gilt dann nicht). */
  chainRequest(startIndex: number, count = ENDLESS_CHAIN_BLOCK, timedStartElo: number | null = null): ChainBlockRequest {
    if (timedStartElo != null) {
      return {
        startElo: timedStartElo, avgFirst: 0, avgSecond: 0, ratingMax: this.puzzleRange.max, startIndex,
        firstRun: false, count, timed: true,
      };
    }
    return {
      startElo: this.config.startElo, avgFirst: this.fasttrack.avgFirst, avgSecond: this.fasttrack.avgSecond,
      ratingMax: this.puzzleRange.max, startIndex, firstRun: this.isFirstRun(), count,
    };
  }
}

/** Konfigurationswerte aus einem Deep-Link (z. B. geteilter Endless-Link): `?themes=fork,pin` (oder `?tags=…`) belegt den
 *  Themenfilter vor (Komma/Leerzeichen, schaltet „schwächste Themen" für diesen Aufruf aus), `?elo=1500` das Start-Rating. */
export function configOverridesFromQuery(get: (key: string) => string | null): Partial<EndlessConfig> {
  // Teilen-Link im vollen Format (`ev=1`, 1.087.0): beschreibt den ganzen Lauf, siehe endless-share-link.ts.
  if (isEndlessShareLink(get)) return sharedConfigFromQuery(get);
  const overrides: Partial<EndlessConfig> = {};
  const themesParam = get('themes') ?? get('tags');
  if (themesParam) {
    const themes = themesParam.split(/[,\s]+/).map(t => t.trim()).filter(Boolean);
    if (themes.length) {
      overrides.worstTags = false;
      overrides.themes = [...new Set(themes)].join(' ');
    }
  }
  const eloParam = parseInt(get('elo') ?? '', 10);
  if (Number.isFinite(eloParam) && eloParam > 0) overrides.startElo = eloParam;
  return overrides;
}
