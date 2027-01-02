import { computed, inject, Injectable, InjectionToken, signal } from '@angular/core';
import { PuzzleDto, PuzzleService } from './puzzle.service';
import { EndlessStorageService } from './endless-storage.service';
import { EndlessChainService } from './endless-chain.service';
import {
  clampTimeIncrement, clampTimeLimit, ENDLESS_CHAIN_BLOCK, incrementCredit, normalizeIncrementMode, TIMED_FIRST_BLOCK,
  TIMED_REFILL_AHEAD, timedAllowance, TimeIncrementMode,
} from './endless-prefetch.util';
import {
  EndlessGameOverSnapshot, EndlessPuzzleAttempt, EndlessRunSnapshot, EndlessSessionRecorder, restoreSessionPuzzles,
  openPuzzleOfActiveGame, SavedPuzzleAttempt,
} from './endless-session-recorder';
import { AuthService } from '../../core/auth.service';
import { EndlessProfile } from './endless-profile';
import { EndlessRunClock, EndlessRunTimer, realRunClock } from './endless-run-timer';

/** Austauschbare Uhr des {@link EndlessRunStore} (Tests: `ManualClock` + `now`). */
export const ENDLESS_RUN_CLOCK = new InjectionToken<EndlessRunClock>('ENDLESS_RUN_CLOCK', {
  providedIn: 'root', factory: () => realRunClock,
});

/** Bildschirm-Zustände, die der Lauf selbst setzt (die übrigen setzt der Löser). */
export type EndlessRunScreen = 'LOADING' | 'CONFIG' | 'WON' | 'GAME_OVER';

/** Was der Lauf von der Seite braucht: Bildschirm umschalten, aktuelles Ketten-Puzzle aufsetzen, Hinweis zeigen,
 *  Puzzle-Sekunden anzeigen. Die Komponente verdrahtet das mit Löser und Snackbar. */
export interface EndlessRunHost {
  setState(state: EndlessRunScreen): void;
  loadCurrent(): void;
  notice(key: string, duration: number): void;
  /** Fehlgeschlagene Nutzeraktion melden (Snackbar `warn`). */
  warn(key: string): void;
  tick(puzzleSeconds: number): void;
  /** Lauf auf Zeit: die Uhr ist abgelaufen — Löser anhalten; der Lauf ist schon beendet ({@link EndlessRunStore.finish}). */
  timeUp(): void;
}

const NO_HOST: EndlessRunHost = {
  setState: () => undefined, loadCurrent: () => undefined, notice: () => undefined, warn: () => undefined, tick: () => undefined,
  timeUp: () => undefined,
};

/** Offener Lauf, wie er lokal bzw. am Server liegt (Spielstände älterer Builds: Felder können fehlen). */
export type StoredEndlessGame = Partial<EndlessRunSnapshot> & { mistakes?: number[]; puzzleAttempts?: SavedPuzzleAttempt[] };

/**
 * Lauf-Zustand des Endlos-Modus (Zerlegung A4, PD-007): Kennzahlen (Leben, Serie, Kettenposition, Ratings, Zeit),
 * Kette + Seed + Offline-Vorrat, Start/Fortsetzen/Weiterrücken/Ergebnis, Sync des Spielstands und die einmalige
 * Aufzeichnung des beendeten Laufs. Je Seite in `providers` (Lebensdauer wie die Komponente); die Komponente hält
 * nur Löser, Brett und Dialoge und meldet sich über {@link attach} als {@link EndlessRunHost} an.
 */
@Injectable()
export class EndlessRunStore {
  readonly lives = signal(3);
  readonly level = signal(0);
  readonly solved = signal(0);
  /** Position des aktuell gespielten Puzzles in der Kette; Lösen UND Fehler rücken eine Stelle weiter. */
  readonly chainIndex = signal(0);
  /** Rating des aktuellen Puzzles (Anzeige, Fehler-Logging). */
  readonly currentMinRating = signal(0);
  readonly maxRatingReached = signal(0);
  readonly isNewHighscore = signal(false);
  readonly sessionSeconds = signal(0);
  /** Offener Lauf (lokal bzw. vom Server) — Grundlage für „Fortsetzen". */
  readonly activeGameState = signal<StoredEndlessGame | null>(null);
  readonly lastSessionId = signal<number | null>(null);
  readonly lastSessionArchived = signal(false);
  readonly archiving = signal(false);
  /** Die Game-Over-Ansicht zeigt einen abgeschlossenen Lauf aus der History (?session=ID), keinen gerade beendeten. */
  readonly historyView = signal(false);
  /** Lauf auf Zeit (1.049.0): Zeitlimit in Sekunden; `null` = klassischer Lauf ohne Uhr. Gilt für den LAUF (aus der
   *  Konfiguration beim Start bzw. aus dem Spielstand beim Fortsetzen). */
  readonly timeLimit = signal<number | null>(null);
  /** Start-Elo der linearen Kette des laufenden Laufs auf Zeit. */
  readonly timedStartElo = signal<number | null>(null);
  /** Zeitgutschrift je GELÖSTEM Puzzle des laufenden Laufs auf Zeit (Sekunden, 1.065.0); 0 = ohne. Falsche Puzzles
   *  bringen keine Zeit. Gilt für den LAUF (Spielstand älterer Builds ohne das Feld → 0, die Uhr bleibt wie damals). */
  readonly timeIncrement = signal(0);
  /** Art der Gutschrift des laufenden Laufs (1.092.0): `bonus` = fest je gelöstem Puzzle, `delay` = Bronstein (die für
   *  das gelöste Puzzle verbrauchte Zeit zurück, höchstens {@link timeIncrement}). Gilt für den LAUF. */
  readonly timeIncrementMode = signal<TimeIncrementMode>('bonus');
  /** Bronstein-Delay: bisher gutgeschriebene Sekunden (Summe der Rückgaben); reist im Spielstand mit. */
  readonly timeCredit = signal(0);
  /** Gesamte Zeit des Laufs auf Zeit bis jetzt: Zeitlimit + Gutschrift × gelöste Puzzles (Bonus) bzw. + Summe der
   *  Rückgaben (Bronstein); `null` ohne Uhr. */
  readonly timeAllowance = computed(() => {
    const limit = this.timeLimit();
    if (limit == null) return null;
    return this.timeIncrementMode() === 'delay'
      ? limit + this.timeCredit()
      : timedAllowance(limit, this.timeIncrement(), this.solved());
  });
  /** Die Uhr des Laufs auf Zeit ist abgelaufen (Ende durch Zeit, nicht durch drei Fehler). */
  readonly timeUp = signal(false);
  /** Der beendete Lauf auf Zeit hat den Bestwert dieses Zeitlimits verbessert. */
  readonly isNewTimedBest = signal(false);
  /** Restzeit (Sekunden) des Laufs auf Zeit; `null` ohne Uhr. Signal → die OnPush-/Eager-Ansicht zeichnet je Takt neu. */
  readonly timeLeft = computed(() => {
    const total = this.timeAllowance();
    return total == null ? null : Math.max(0, total - this.sessionSeconds());
  });
  /** Gerade gutgeschriebene Sekunden („+5 s“ neben der Uhr); 0 = nichts anzeigen. Verschwindet nach
   *  {@link BONUS_FLASH_SECONDS} Takten. */
  readonly bonusFlash = signal(0);
  private bonusFlashUntil = 0;
  /** So viele Sekunden (Takte) bleibt „+N s“ sichtbar. */
  static readonly BONUS_FLASH_SECONDS = 2;
  /** Läuft gerade das Nachladen eines Blocks im Hintergrund (Lauf auf Zeit)? */
  private refilling = false;
  /** Die Seite ist verlassen ({@link leave}). */
  private left = false;

  private readonly storage = inject(EndlessStorageService);
  private readonly chainService = inject(EndlessChainService);
  private readonly puzzleService = inject(PuzzleService);
  private readonly auth = inject(AuthService);

  /** Konfiguration, Rekord, History, Themen (Spieler-Seite). */
  readonly profile = new EndlessProfile(this.storage, this.puzzleService, this.auth);
  /** Session-/Puzzle-Zeit (Uhr austauschbar über {@link ENDLESS_RUN_CLOCK}). */
  readonly timer = new EndlessRunTimer(seconds => this.onTick(seconds), inject(ENDLESS_RUN_CLOCK));
  /** Lauf-Protokoll (Fehler-Ratings, gespielte Puzzles, einmalige Aufzeichnung) — Zerlegung Z19. */
  readonly recorder = new EndlessSessionRecorder(this.storage);

  /**
   * Gauntlet-Kette: die beim Run-Start (serverseitig per getRandomBatch) generierte, vollständig
   * vordefinierte Puzzle-Folge entlang der ~logarithmischen Kurve. Die Kette liegt lokal (Offline/Refresh →
   * exakt dasselbe Puzzle); `chainIndex`/`seed` werden zusätzlich im (synchronisierten) Spielstand abgelegt,
   * der Seed + die Ketten-IDs zusätzlich beim Session-Record am Server (für ein späteres Replay).
   */
  chain: PuzzleDto[] = [];
  /** Eindeutiger Run-Seed (crypto.randomUUID) — identifiziert die Kette lokal + am Server. */
  seed = '';
  /** Lokal gecachte Kette (Offline-Start / Resume); identisch zu {@link chain} während eines Runs. */
  offlinePool: PuzzleDto[] = [];
  /** Wird bei jedem Run-Start (startGame/resumeGame) erhöht. Ein im Hintergrund laufender
   *  prefetchRun darf den Pool/Seed eines inzwischen gestarteten Runs NICHT überschreiben →
   *  späte Prefetch-Antwort wird verworfen, wenn die Generation nicht mehr passt. */
  runGeneration = 0;
  /** Wie oft das Nachladen der Kette in Folge gescheitert ist — Riegel gegen die Endlos-Schleife
   *  aus handleChainEnd → generateChainBlock → Fehler → handleChainEnd. */
  chainFailures = 0;
  /** Nach so vielen Fehlversuchen in Folge wird nicht mehr nachgeneriert. */
  static readonly MaxChainFailures = 3;
  /** Am aktuellen Puzzle ging schon ein Leben verloren (ein Puzzle kostet höchstens eines). */
  puzzleLifeLost = false;
  /** Zuletzt aufs Brett gekommenes Puzzle, solange es noch kein Ergebnis hat (gelöst/verfehlt); sonst `null`. Endet
   *  der Lauf so (Uhr abgelaufen), wird es als „nicht beendet“ festgehalten (1.086.0, „Fehler nachspielen“). */
  private openPuzzle: PuzzleDto | null = null;
  private host: EndlessRunHost = NO_HOST;

  attach(host: EndlessRunHost): void { this.host = host; }

  /** Kurzform: aktuelle Konfiguration (zwei-Wege an Start-Bildschirm und Tiefen-Regler). */
  get config() { return this.profile.config; }

  /** Läuft (bzw. lief) ein Lauf auf Zeit? */
  get timed(): boolean { return this.timeLimit() != null; }

  /** Start-Elo der linearen Kette, falls Lauf auf Zeit — sonst `null` (= adaptive Kurve). */
  private timedChainStart(): number | null {
    return this.timed ? (this.timedStartElo() ?? this.config.timedStartElo ?? this.config.startElo) : null;
  }

  /** Uhr-Felder aus Konfiguration (Start) bzw. Spielstand (Fortsetzen) übernehmen. */
  private setTimedRun(limit: number | null | undefined, startElo: number | null | undefined,
                      increment: number | null | undefined = 0, mode: string | null | undefined = 'bonus',
                      credit: number | null | undefined = 0): void {
    this.timeLimit.set(limit ? clampTimeLimit(limit) : null);
    this.timeIncrement.set(limit ? clampTimeIncrement(increment, 0) : 0);
    this.timeIncrementMode.set(normalizeIncrementMode(limit ? mode : null, this.timeIncrement()));
    this.timeCredit.set(Math.max(0, Math.floor(Number(credit) || 0)));
    this.timedStartElo.set(limit ? (startElo ?? this.config.timedStartElo ?? this.config.startElo) : null);
    this.timeUp.set(false);
    this.isNewTimedBest.set(false);
    this.bonusFlash.set(0);
    this.refilling = false;
  }

  // ===== Laden + Abgleich =====

  /** Lokaler Stand sofort (ohne Latenz): Konfiguration, Rekord, History, Run-Cache, offener Lauf. */
  loadLocal(): void {
    this.profile.loadLocal();
    this.offlinePool = this.storage.loadOfflinePool();   // evtl. vorhandener Run-Cache (Offline/Resume)
    this.profile.computeFasttrackSteps();

    const localGame = this.storage.loadActiveGameLocal();
    if (localGame) this.activeGameState.set(localGame as StoredEndlessGame);
    // Defensiv: ein resumebarer Run mit 0 Lives existiert nicht — entweder
    // Zombie-State aus aelterer Logik oder Race vor endGame(). Aufraeumen.
    if (this.activeGameState() && (this.activeGameState()!.lives ?? 0) <= 0) {
      this.activeGameState.set(null);
      this.storage.saveActiveGameLocal(null);
    }
  }

  /** Server-Stand (async) einmischen. `onConfigScreen` = die Seite zeigt noch den Start-Bildschirm. */
  syncFromServer(onConfigScreen: () => boolean): void {
    this.storage.loadFromServer().subscribe(serverData => {
      if (!serverData) return;
      if (serverData.progress || serverData.sessions.length > 0) {
        this.profile.mergeServer(serverData, onConfigScreen());

        // Der Server-Spielstand hat Vorrang — außer ein lokal jüngerer (offline gespielt oder beendet) wartet noch in
        // der Offline-Warteschlange auf den Server: dann bleibt der lokale, der Nachlauf bringt ihn hinauf (G3-002).
        if (serverData.progress?.activeGameState && !this.storage.hasPendingProgress()) {
          try { this.activeGameState.set(JSON.parse(serverData.progress.activeGameState)); } catch {}
        }
        // Auch Server-State auf 0-Lives-Zombie pruefen (Legacy aus aelteren Builds).
        if (this.activeGameState() && (this.activeGameState()!.lives ?? 0) <= 0) {
          this.activeGameState.set(null);
          this.storage.saveActiveGameLocal(null);
          this.storage.saveProgressImmediate(this.config, this.profile.highscore(), null);
        }
      } else {
        // Server empty: migrate localStorage data up (one-time)
        this.storage.migrateLocalToServer(this.config, this.profile.highscore(), this.profile.sessionHistory());
      }
    });
  }

  /** Rating-Spanne der Puzzle-DB laden; danach (online, ohne Cache) eine Kette vorab holen und `then` rufen.
   *  Scheitert das Laden (offline, Server weg), läuft `then` trotzdem — mit der bisherigen Spanne; sonst hinge der
   *  Autostart über `?start=1` an diesem GET, obwohl der Offline-Pool den Lauf tragen kann (F1-009). */
  loadRatingRange(then: () => void): void {
    this.puzzleService.getRatingRange().subscribe({
      next: r => {
        this.profile.puzzleRange = r;
        this.profile.clampConfig();
        // Schon beim Öffnen der Config einen Run vorab laden, damit Endless später
        // auch offline gestartet werden kann (nur online + wenn noch kein Cache da ist).
        if (navigator.onLine && this.offlinePool.length === 0) this.prefetchRun();
        then();
      },
      error: () => then(),
    });
  }

  /** Konfiguration sichern. `runInProgress`: den zuletzt gesicherten Spielstand mitschicken — null heißt für den
   *  Server „kein offener Lauf" und löschte das geräteübergreifende Fortsetzen (über den Debounce sogar einen
   *  gerade geplanten Spielstand). Der lokale Stand ist der, den {@link syncActiveGame} zuletzt geschrieben hat
   *  (samt richtiger Fortsetz-Position) bzw. den {@link resume} beim Fortsetzen festgeschrieben hat. */
  saveConfig(runInProgress: boolean): void {
    this.profile.saveConfig(runInProgress ? this.storage.loadActiveGameLocal() : null);
  }

  // ===== Lauf starten / fortsetzen =====

  /** Frischer Lauf (nach Klemmen + Sichern der Konfiguration durch die Seite). */
  start(): void {
    this.setTimedRun(this.config.timed ? this.config.timeLimitSeconds : null, this.config.timedStartElo,
      clampTimeIncrement(this.config.timeIncrementSeconds), this.config.timeIncrementMode);
    const startElo = this.timedChainStart() ?? this.config.startElo;
    this.lives.set(3);
    this.level.set(0);
    this.solved.set(0);
    this.chainIndex.set(0);
    this.seed = this.newSeed();
    this.currentMinRating.set(startElo);
    this.maxRatingReached.set(startElo);
    this.isNewHighscore.set(false);
    this.sessionSeconds.set(0);
    this.timer.resumePuzzleSeconds = 0;   // frischer Run → keine fortzusetzende Puzzle-Zeit
    this.recorder.startFresh();     // leeres Protokoll, noch nicht aufgezeichnet
    this.openPuzzle = null;
    this.activeGameState.set(null);
    this.lastSessionId.set(null);
    this.lastSessionArchived.set(false);
    this.profile.computeFasttrackSteps();   // avgFirst/avgSecond = T1/T2 für die Ketten-Kurve

    if (this.timed) {
      // Auf Zeit: die lineare Kette kommt vom Server (der Offline-Vorrat folgt der klassischen Kurve), und die Uhr
      // läuft erst ab dem ersten Puzzle — das Laden der Kette kostet keine Spielzeit.
      if (!navigator.onLine) { this.abortToConfig('endless.timed.offline', 5000); return; }
      this.host.setState('LOADING');
      this.chain = [];
      this.generateChainBlock(0, () => { this.startSessionTimer(); this.host.loadCurrent(); }, TIMED_FIRST_BLOCK);
      return;
    }
    this.startSessionTimer();

    if (navigator.onLine) {
      // Volle Kette serverseitig generieren (ein Batch) und beim Client ablegen.
      this.host.setState('LOADING');
      this.chain = [];
      this.generateChainBlock(0, () => this.host.loadCurrent());
    } else if (!this.startFromOfflinePool()) {
      this.abortToConfig('endless.offlineNoCache', 5000);
    }
  }

  /** Offenen Lauf ({@link activeGameState}) fortsetzen. */
  resume(): void {
    const g = this.activeGameState()!;
    // Fortgesetzten Stand lokal festschreiben: der Server-Stand hat Vorrang, ohne lokal abgelegt zu sein.
    // saveConfig (Tiefen-Regler) schickt den lokalen Stand mit — ohne das hier wäre das bis zum ersten
    // Ergebnis ein älterer Stand dieses Geräts (Gerätewechsel-Ping-Pong).
    this.storage.saveActiveGameLocal(g);
    this.setTimedRun(g.timeLimitSeconds, g.timedStartElo, g.timeIncrementSeconds, g.timeIncrementMode, g.timeCreditSeconds);
    this.lives.set(g.lives ?? 3);
    this.solved.set(g.solved ?? 0);
    this.chainIndex.set(g.chainIndex ?? 0);
    this.level.set(g.level ?? this.chainIndex());
    this.seed = g.seed ?? '';
    this.currentMinRating.set(g.currentMinRating ?? this.config.startElo);
    this.maxRatingReached.set(g.maxRatingReached ?? this.currentMinRating());
    this.sessionSeconds.set(g.sessionSeconds ?? 0);
    // Der sekündlich persistierte Live-Zeitstand ist i. d. R. jünger als der letzte Sync-Punkt
    // des Spielstands: Session-Zeit auf den größeren Wert anheben und — wenn der Refresh mitten
    // im SELBEN Puzzle passierte — dessen Zwischenzeit fortsetzen. Nur für denselben Lauf (Seed).
    const live = this.storage.loadLiveElapsed();
    if (live && live.seed && live.seed === this.seed) {
      this.sessionSeconds.set(Math.max(this.sessionSeconds(), Math.floor(live.session) || 0));
      if (live.chainIndex === this.chainIndex() && live.puzzle > 0)
        this.timer.resumePuzzleSeconds = Math.floor(live.puzzle);
    }
    this.recorder.resumeFrom(g);   // fortgesetzter Run läuft weiter → noch nicht aufgezeichnet
    this.openPuzzle = null;
    this.isNewHighscore.set(false);
    this.lastSessionId.set(null);
    this.lastSessionArchived.set(false);
    this.profile.computeFasttrackSteps();
    // Timer dort fortsetzen, wo er aufgehört hat (gewertet wird ab jetzt nur aktive Tab-Zeit).
    this.startSessionTimer(this.sessionSeconds());
    // Auf Zeit und die Uhr stand schon auf 0 (Neuladen in der letzten Sekunde): Lauf gleich werten statt fortsetzen.
    if (this.timed && (this.timeLeft() ?? 1) <= 0) { this.expire(); return; }

    // Kette wiederherstellen: lokal nur, wenn der Token zu DIESEM Run passt (Refresh auf demselben
    // Gerät → exakt dasselbe Puzzle). Sonst (anderes Gerät / Cache überschrieben) die Kette von vorne
    // bis über die aktuelle Position neu generieren, damit chainIndex weiterhin korrekt zeigt.
    // Steht der Zeiger direkt HINTER der lokalen Kette (Ergebnis am letzten Puzzle eines Blocks),
    // passt sie trotzdem: loadCurrent verlängert sie (offline: Sieg) wie ohne Neuladen.
    const idx = this.chainIndex();
    const localOk = !!this.seed && this.storage.loadChainSeed() === this.seed
      && (this.offlinePool.length > idx || (idx > 0 && this.offlinePool.length === idx));
    if (localOk) {
      this.chain = this.offlinePool;
      this.host.loadCurrent();
    } else if (navigator.onLine) {
      this.host.setState('LOADING');
      this.chain = [];
      this.seed = this.seed || this.newSeed();
      this.generateChainBlock(0, () => this.host.loadCurrent(), idx + (this.timed ? TIMED_REFILL_AHEAD * 2 : ENDLESS_CHAIN_BLOCK));
    } else if (this.offlinePool.length > idx) {
      // Offline ohne passenden Token, aber genug Puzzles vorhanden → bestmöglich fortsetzen.
      this.chain = this.offlinePool;
      this.host.loadCurrent();
    } else {
      this.abortToConfig('endless.offlineNoCache', 5000);
    }
  }

  /** Offenen Lauf als Session ablegen (und archivieren), danach `then` (= neuen Lauf starten). */
  archiveOpenRun(then: () => void): void {
    const g = this.activeGameState()!;
    // Seed aus dem Spielstand; die Kette liegt hier nur lokal (offlinePool), falls Token passt.
    const timedLimit = g.timeLimitSeconds ? clampTimeLimit(g.timeLimitSeconds) : null;
    const session = EndlessSessionRecorder.session(
      timedLimit ? { ...this.config, startElo: g.timedStartElo ?? this.config.startElo } : this.config,
      g.solved ?? 0, g.maxRatingReached ?? 0,
      g.sessionSeconds ?? 0, g.mistakes ?? [], g.seed ?? this.seed,
      this.offlinePool.length && this.storage.loadChainSeed() === (g.seed ?? this.seed)
        ? this.offlinePool.map(p => p.id).join(',') : undefined, timedLimit,
      timedLimit ? clampTimeIncrement(g.timeIncrementSeconds, 0) : 0,
      timedLimit ? normalizeIncrementMode(g.timeIncrementMode, clampTimeIncrement(g.timeIncrementSeconds, 0)) : 'bonus');
    // Stand das Puzzle an der Fortsetz-Position schon (ohne Ergebnis) auf dem Brett, kommt es mit (1.086.0).
    const openId = openPuzzleOfActiveGame(g);
    if (openId) session.unfinishedPuzzleId = openId;
    // Die bisher gespielten Puzzles gehören mit in den gespeicherten Lauf (Detail-Ansicht der History).
    this.storage.recordSessionToServer(session, restoreSessionPuzzles(g.puzzleAttempts)).subscribe(id => {
      if (id && this.auth.isLoggedIn) {
        this.storage.archiveSession(id).subscribe();
      }
      this.activeGameState.set(null);
      this.storage.saveActiveGameLocal(null);
      this.storage.saveProgressImmediate(this.config, this.profile.highscore(), null);
      // Ein Lauf auf Zeit gehört nicht in die klassische Historie (adaptive Kurve).
      if (!timedLimit) this.profile.sessionHistory.set(this.storage.recordSession(this.profile.sessionHistory(), session));
      then();
    });
  }

  archiveLastSession(): void {
    const id = this.lastSessionId();
    if (!id || this.archiving()) return;
    this.archiving.set(true);
    // Nur ein bestätigtes Archivieren zeigt „Archiviert“; sonst Warnung, der Knopf bleibt (F1-003).
    this.storage.archiveSession(id).subscribe(ok => {
      this.archiving.set(false);
      if (ok) this.lastSessionArchived.set(true);
      else this.host.warn('endless.gameOver.archiveFailed');
    });
  }

  /** Beendeten Run vollständig verwerfen (in-memory + Speicher), damit der Config-Screen ihn nicht erneut zum
   *  Fortsetzen anbietet — sonst „Resume → Aufgeben → Nochmal → wieder fortsetzbar"-Schleife. */
  discardFinishedRun(): void {
    this.activeGameState.set(null);
    this.storage.saveActiveGameLocal(null);
    this.host.setState('CONFIG');
    this.lastSessionId.set(null);
    this.lastSessionArchived.set(false);
    this.profile.computeFasttrackSteps();
  }

  /** Abgeschlossenen Lauf aus der History im Game-Over-Layout zeigen; `onMissing`, wenn es ihn nicht gibt. */
  loadHistorySession(id: number, onMissing: () => void): void {
    this.historyView.set(true);
    this.host.setState('LOADING');
    this.storage.getSessionDetail(id).subscribe(detail => {
      if (!detail) { onMissing(); return; }
      this.setTimedRun(detail.timeLimitSeconds ?? null, null, detail.timeIncrementSeconds, detail.timeIncrementMode);
      this.maxRatingReached.set(detail.maxRating);
      this.solved.set(detail.totalSolved);
      this.sessionSeconds.set(detail.durationSeconds);
      this.recorder.showDetail(detail);   // reine History-Ansicht → nie (neu) aufzeichnen
      // „Level" = Anzahl gespielter Puzzles (Kettenposition); fällt auf TotalSolved zurück,
      // falls für einen Altlauf keine Einzel-Puzzles persistiert sind.
      this.level.set(this.recorder.puzzles.length || detail.totalSolved);
      this.isNewHighscore.set(false);
      this.lastSessionId.set(detail.id);
      this.lastSessionArchived.set(detail.isArchived);
      this.host.setState('GAME_OVER');
    });
  }

  /** Rückkehr aus der Analyse nach dem letzten Herz (?gameover=1): Zusammenfassung wiederherstellen. Der Lauf
   *  wurde vor dem Absprung schon aufgezeichnet → nicht erneut posten (Doppel-Eintrag durchs Sicherheitsnetz). */
  restoreGameOver(s: EndlessGameOverSnapshot | null, pendingSessionId: number | null | undefined): void {
    if (s) {
      this.maxRatingReached.set(s.maxRatingReached ?? 0);
      this.solved.set(s.solved ?? 0);
      this.level.set(s.level ?? 0);
      this.lives.set(s.lives ?? 0);
      this.sessionSeconds.set(s.sessionSeconds ?? 0);
      this.isNewHighscore.set(s.isNewHighscore ?? false);
      this.recorder.mistakes = s.currentSessionMistakes ?? [];
      this.recorder.puzzles = s.currentSessionPuzzles ?? [];
      this.recorder.unfinished = s.unfinishedPuzzle ?? null;
      this.setTimedRun(s.timeLimitSeconds ?? null, null, s.timeIncrementSeconds, s.timeIncrementMode);
      this.timeUp.set(s.timeUp ?? false);
      this.isNewTimedBest.set(s.isNewTimedBest ?? false);
    }
    // lastSessionId könnte inzwischen asynchron eingetroffen sein (recordSession-Subscribe)
    if (pendingSessionId !== undefined) this.lastSessionId.set(pendingSessionId);
    else if (s?.lastSessionId) this.lastSessionId.set(s.lastSessionId);
    this.recorder.recorded = true;
  }

  /** Zusammenfassung des beendeten Laufs für die Rückkehr aus der Analyse (?gameover=1). */
  gameOverSnapshot(): EndlessGameOverSnapshot {
    return {
      maxRatingReached: this.maxRatingReached(),
      solved: this.solved(),
      level: this.level(),
      lives: this.lives(),
      sessionSeconds: this.sessionSeconds(),
      isNewHighscore: this.isNewHighscore(),
      currentSessionMistakes: [...this.recorder.mistakes],
      currentSessionPuzzles: [...this.recorder.puzzles],
      unfinishedPuzzle: this.recorder.unfinished,
      timeLimitSeconds: this.timeLimit(),
      timeIncrementSeconds: this.timeIncrement(),
      timeIncrementMode: this.timeIncrementMode(),
      timeUp: this.timeUp(),
      isNewTimedBest: this.isNewTimedBest(),
      lastSessionId: this.lastSessionId(),
    };
  }

  // ===== Kette =====

  /**
   * Lauf aus der vorab geladenen Kette starten; `false`, wenn keine vorliegt.
   *
   * <p>Zwei Wege führen hierher: das Gerät ist offline, ODER es gilt als online, aber der Server
   * antwortet nicht (Funkloch, VPN, Server weg). Den zweiten gab es früher nicht — `navigator.onLine`
   * blieb `true`, die Kette scheiterte, und der Lauf brach mit „keine neuen Puzzles" ab, obwohl die
   * Kette fertig im Speicher lag (2026-09-15 mit abgeschaltetem Server nachgestellt).</p>
   */
  private startFromOfflinePool(): boolean {
    if (this.offlinePool.length === 0) return false;
    this.chain = this.offlinePool;
    this.storage.saveOfflinePool(this.chain);
    this.storage.saveChainSeed(this.seed);
    this.syncActiveGame();
    this.host.loadCurrent();
    return true;
  }

  /**
   * Generiert (online) einen Ketten-Block für die absoluten Indizes [startIndex, startIndex+count)
   * via getRandomBatch entlang der Kurven-Fenster und hängt ihn an die Kette an (bzw. ersetzt sie
   * bei startIndex 0). `then` wird nach dem Eintreffen aufgerufen. Bleibt leer/leerer Block:
   * Run-Start → zurück zur Config; Verlängerung → „You win".
   */
  private generateChainBlock(startIndex: number, then?: () => void, count = ENDLESS_CHAIN_BLOCK): void {
    this.profile.ensureWorstThemes(() => {
    if (this.left) return;
    const { themes, themesAny } = this.profile.batchThemes();
    this.chainService.fetchBlock(this.profile.chainRequest(startIndex, count, this.timedChainStart()), themes, themesAny).subscribe({
      next: pool => {
        // Uhr während des Ladens abgelaufen: der Lauf ist schon gewertet. Seite verlassen: kein unsichtbares Puzzle, keine Uhr (K39).
        if (this.left || this.timeUp()) return;
        const block = pool || [];
        if (block.length === 0) {
          if (startIndex === 0) this.abortToConfig('endless.offlineNoCache', 5000);
          else this.finish('WON');   // online, aber keine weiteren Puzzles mehr → Kette durchgespielt
          return;
        }
        this.chainFailures = 0;
        this.chain = startIndex === 0 ? block : this.chain.concat(block);
        this.offlinePool = this.chain;
        this.storage.saveOfflinePool(this.chain);
        this.storage.saveChainSeed(this.seed);
        this.syncActiveGame();
        if (then) then();
      },
      error: () => {
        if (this.left) return;
        // FALLE: einfach `then()` (= loadCurrent) rufen führte bei einem SERVER-Fehler in eine
        // unbegrenzte Schleife — loadCurrent findet keine Kette, landet in handleChainEnd, das
        // generiert erneut, der Request scheitert wieder … Das Frontend feuerte dauerhaft Requests
        // (und verstärkte damit die Störung), die Karte blieb für immer auf „lädt" und nannte keinen
        // Grund. Der ursprüngliche Kommentar galt nur für den OFFLINE-Fall; bei 5xx, Proxy-Fehler
        // oder Rate-Limit ist `navigator.onLine` weiter true.
        this.chainFailures++;
        const canContinue = this.chainIndex() < this.chain.length;
        if (canContinue) { if (then) then(); return; }   // vorhandene Kette weiterspielen
        // Lauf-START ohne Antwort vom Server: die vorab geladene Kette nehmen, falls es sie gibt.
        if (startIndex === 0 && this.chain.length === 0 && this.startFromOfflinePool()) return;
        if (!navigator.onLine) { this.finish('WON'); return; } // wirklich offline: Lauf als Sieg beenden
        // Kein Nachschub und online → ehrlich abbrechen statt endlos zu drehen.
        this.host.notice('endless.loadFailed', 4000);
        this.host.setState('CONFIG');
      }
    });
    });
  }

  /** Abbruch vor dem ersten Puzzle: Uhr anhalten, Hinweis, zurück zum Start-Bildschirm. */
  private abortToConfig(key: string, duration: number): void {
    this.stopSessionTimer();
    this.host.notice(key, duration);
    this.host.setState('CONFIG');
  }

  /**
   * Lädt im Hintergrund eine Kette vorab und legt sie im Storage ab, damit Endless auch offline
   * gestartet werden kann. Invalidiert den Ketten-Token (dieser Cache gehört zu keinem Run).
   */
  prefetchRun(): void {
    const gen = this.runGeneration;
    this.profile.computeFasttrackSteps();
    const windows = this.chainService.chainWindows(this.profile.chainRequest(0));
    if (!windows.length) return;
    this.profile.ensureWorstThemes(() => {
      const { themes, themesAny } = this.profile.batchThemes();
      this.chainService.fetchBatch(windows, themes, themesAny).subscribe({
        next: pool => {
          // Inzwischen ein Run gestartet? Dann gehört dessen Pool/Seed ihm — Prefetch verwerfen.
          if (gen !== this.runGeneration) return;
          this.offlinePool = pool || [];
          this.storage.saveOfflinePool(this.offlinePool);
          this.storage.saveChainSeed('');   // Prefetch gehört zu keinem laufenden Run
        },
        error: () => { /* offline/Fehler: bestehenden Pool behalten */ }
      });
    });
  }

  /** Aktuelles Ketten-Puzzle; `null` am Kettenende. */
  currentPuzzle(): PuzzleDto | null {
    return this.chainIndex() < this.chain.length ? this.chain[this.chainIndex()] : null;
  }

  /** Kettenende erreicht: online → nächsten Block nachgenerieren; offline → „You win". */
  handleChainEnd(): void {
    if (navigator.onLine && this.chainFailures < EndlessRunStore.MaxChainFailures) {
      this.host.setState('LOADING');
      this.generateChainBlock(this.chain.length, () => this.host.loadCurrent());
    } else {
      this.finish('WON');
    }
  }

  /** Eine Stelle in der Kette weiterrücken (nach Lösen ODER Fehler) und das nächste Puzzle laden. */
  advance(): void {
    this.chainIndex.update(i => i + 1);
    this.level.set(this.chainIndex());
    this.syncActiveGame();
    this.refillTimedChain();
    this.host.loadCurrent();
  }

  /** Lauf auf Zeit: rechtzeitig den nächsten Block im Hintergrund holen, damit kein „lädt …“ die Uhr frisst. Fehler
   *  bleiben still — am Kettenende greift das normale Nachladen ({@link handleChainEnd}). */
  private refillTimedChain(): void {
    if (!this.timed || this.refilling || this.timeUp() || !navigator.onLine) return;
    if (this.chain.length - this.chainIndex() > TIMED_REFILL_AHEAD) return;
    this.refilling = true;
    const gen = this.runGeneration;
    const startIndex = this.chain.length;
    const { themes, themesAny } = this.profile.batchThemes();
    this.chainService.fetchBlock(this.profile.chainRequest(startIndex, ENDLESS_CHAIN_BLOCK, this.timedChainStart()), themes, themesAny)
      .subscribe({
        next: pool => {
          this.refilling = false;
          if (gen !== this.runGeneration || this.chain.length !== startIndex || !pool?.length) return;
          this.chain = this.chain.concat(pool);
          this.offlinePool = this.chain;
          this.storage.saveOfflinePool(this.chain);
        },
        error: () => { this.refilling = false; },
      });
  }

  /** Neues Ketten-Puzzle steht: Leben-Sperre lösen, Puzzle-Uhr auf „nicht begonnen“, Rating übernehmen. */
  enterPuzzle(puzzle: PuzzleDto): void {
    this.puzzleLifeLost = false;
    this.openPuzzle = puzzle;
    this.timer.clearPuzzle();   // Uhr läuft erst ab dem Setup-Zug (beginPuzzle)
    this.currentMinRating.set(puzzle.rating);   // Anzeige/Fehler-Logging am tatsächlichen Puzzle-Rating
    if (puzzle.rating > this.maxRatingReached()) this.maxRatingReached.set(puzzle.rating);
  }

  // ===== Ergebnisse =====

  /** Gelöst: Serie zählen, Puzzle protokollieren, Spielstand mit Fortsetzen beim NÄCHSTEN Puzzle sichern. Auf Zeit
   *  bringt das gelöste Puzzle die Zeitgutschrift ({@link timeAllowance} hängt an `solved`); die Seite zeigt „+N s“. */
  markSolved(puzzle: PuzzleDto | null): void {
    // Bronstein (1.092.0): die am Puzzle verbrauchte Zeit zurück, höchstens die Gutschrift — VOR dem Zählen buchen,
    // damit timeAllowance in einem Schritt wechselt.
    const credit = this.timed ? incrementCredit(this.timeIncrement(), this.timeIncrementMode(), this.timer.puzzleSeconds()) : 0;
    if (this.timed && this.timeIncrementMode() === 'delay') this.timeCredit.update(c => c + credit);
    this.solved.update(n => n + 1);
    if (credit > 0) {
      this.bonusFlash.set(credit);
      this.bonusFlashUntil = this.sessionSeconds() + EndlessRunStore.BONUS_FLASH_SECONDS;
    }
    if (puzzle) this.pushPuzzle(puzzle, true);
  }

  /** Leben verloren am aktuellen Puzzle — höchstens einmal je Puzzle; `false`, wenn es schon eines kostete.
   *  Danach meldet die Seite den Versuch und ruft {@link saveAfterLoss}. */
  registerLoss(puzzle: PuzzleDto | null): boolean {
    if (this.puzzleLifeLost) return false;
    this.puzzleLifeLost = true;
    this.recorder.addMistake(this.currentMinRating());
    if (puzzle) this.pushPuzzle(puzzle, false);
    this.lives.update(l => l - 1);
    return true;
  }

  /** Nach einem Fehler: Spielstand mit Fortsetzen beim NÄCHSTEN Puzzle — bei 0 Leben stattdessen räumen (kein
   *  „Unfinished run | 0 lives"-Zombie am Server, falls der User die Seite vor „Weiter" verlässt). */
  saveAfterLoss(): void {
    if (this.lives() > 0) this.syncActiveGame(this.chainIndex() + 1);
    else this.clearActiveGame();
  }

  /** Lauf beenden (Game Over bzw. Kette durch = Sieg): Uhr, Rekord, Aufzeichnung, Spielstand räumen. */
  finish(screen: 'WON' | 'GAME_OVER'): void {
    this.stopSessionTimer();
    // Auf Zeit: eigener Bestwert je Zeitlimit statt des klassischen Highscores (nicht vermischen).
    if (this.recorder.unscored) { /* präsentiert: kein Rekord */ }
    else if (this.timed) this.checkTimedBest();
    else this.checkHighscore();
    // Endet der Lauf mitten in einem Puzzle (Uhr abgelaufen), gehört es als „nicht beendet“ zum Lauf (1.086.0).
    if (!this.recorder.recorded) this.recorder.unfinished = this.openAttempt();
    this.ensureSessionRecorded();
    this.clearActiveGame();
    this.host.setState(screen);
    // Der Vorrat am Gerät ist jetzt die lineare Kette dieses Laufs; für einen klassischen Offline-Start wieder die
    // klassische Kurve vorab holen.
    if (this.timed && navigator.onLine && !this.historyView()) this.prefetchRun();
  }

  /** Sicherheitsnetz: Ein beendeter Lauf (0 Leben), den der User verlässt, BEVOR er im Game-Over „Weiter"
   *  geklickt hat, würde sonst nirgends landen — bei 0 Leben ist der aktive Lauf bereits vom Server gelöscht
   *  und endGame() lief nie. Reine History-Ansichten (?session=ID) sind ausgenommen; idempotent. */
  rescueUnrecordedRun(): void {
    if (this.historyView()) return;
    if (this.lives() <= 0 && !this.recorder.recorded) this.ensureSessionRecorded();
  }

  /** Aufgabe wurde präsentiert: der ganze Lauf zählt nicht. */
  leaveUnscored(): void { this.recorder.unscored = true; }

  /** Offenen Lauf lokal und am Server löschen. */
  clearActiveGame(): void {
    this.storage.saveActiveGameLocal(null);
    this.storage.saveProgressImmediate(this.config, this.profile.highscore(), null);
  }

  /** Sichert den Spielstand (lokal + Server); `resumeAt` siehe {@link EndlessSessionRecorder.activeGame}. */
  syncActiveGame(resumeAt = this.chainIndex()): void {
    this.recorder.sync(this.snapshot(), this.config, this.profile.highscore(), resumeAt);
  }

  /** Kennzahlen des laufenden Laufs für den Spielstand. */
  snapshot(): EndlessRunSnapshot {
    return {
      lives: this.lives(), solved: this.solved(), level: this.level(), chainIndex: this.chainIndex(), seed: this.seed,
      currentMinRating: this.currentMinRating(), maxRatingReached: this.maxRatingReached(), sessionSeconds: this.sessionSeconds(),
      timeLimitSeconds: this.timeLimit(), timedStartElo: this.timedStartElo(), timeIncrementSeconds: this.timeIncrement(),
      timeIncrementMode: this.timeIncrementMode(), timeCreditSeconds: this.timeCredit(),
      openPuzzleId: this.currentPuzzle()?.id ?? null,
    };
  }

  /** Das offene Puzzle als Eintrag der Lauf-Liste (ohne Ergebnis), oder `null`. */
  private openAttempt(): EndlessPuzzleAttempt | null {
    const p = this.openPuzzle;
    if (!p) return null;
    const now = this.timer.clock.now();
    return {
      puzzleNumber: this.recorder.puzzles.length + 1, puzzleId: p.id, lichessId: p.lichessId, rating: p.rating,
      solved: false, themes: p.themes, startedAt: this.timer.puzzleStartTime || now, endedAt: now,
    };
  }

  /** Lauf auf Zeit beenden, weil die Uhr abgelaufen ist (einmalig). */
  private expire(): void {
    if (this.timeUp()) return;
    this.timeUp.set(true);
    this.finish('GAME_OVER');
    this.host.timeUp();
  }

  private checkTimedBest(): void {
    const limit = this.timeLimit();
    if (limit == null || this.recorder.recorded) return;
    if (this.profile.recordTimedRun(limit, this.timeIncrement(), this.solved(), this.maxRatingReached(), this.timeIncrementMode())) {
      this.isNewTimedBest.set(true);
    }
  }

  private checkHighscore(): void {
    const result = this.storage.checkHighscore(this.maxRatingReached(), this.profile.highscore());
    this.profile.highscore.set(result.highscore);
    if (result.isNew) this.isNewHighscore.set(true);
  }

  /** Zeichnet den beendeten Lauf genau EINMAL auf (idempotent). Egal über welchen Pfad der Run
   *  endet — „Weiter" im Game-Over, Absprung in die Analyse oder Verlassen der Seite — die Session
   *  landet so garantiert in der History. */
  private ensureSessionRecorded(): void {
    const history = this.recorder.recordOnce(
      () => EndlessSessionRecorder.session(
        this.timed ? { ...this.config, startElo: this.timedChainStart() ?? this.config.startElo } : this.config,
        this.solved(), this.maxRatingReached(), this.timed ? Math.min(this.sessionSeconds(), this.timeAllowance()!) : this.sessionSeconds(),
        [...this.recorder.mistakes], this.seed, this.chain.map(p => p.id).join(','),
        this.timeLimit(), this.timeIncrement(), this.timeIncrementMode()),
      this.profile.sessionHistory(),
      id => this.lastSessionId.set(id),
    );
    if (history) this.profile.sessionHistory.set(history);
  }

  /** Hängt das Puzzle (mit Start-/Endzeit) an die Session-Liste an. */
  private pushPuzzle(puzzle: PuzzleDto, solved: boolean): void {
    this.openPuzzle = null;   // hat jetzt ein Ergebnis
    this.recorder.pushPuzzle(puzzle, solved, this.timer.puzzleStartTime, this.timer.clock.now());
  }

  /** Eindeutiger Seed für einen neuen Lauf (crypto.randomUUID, Fallback Zeit+Zufall). */
  newSeed(): string {
    try {
      const c = (globalThis as any).crypto;
      if (c?.randomUUID) return c.randomUUID();
    } catch {}
    return `${this.timer.clock.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
  }

  // ===== Zeit =====

  /** `initialSeconds` > 0 setzt einen fortgesetzten Lauf (Resume) zeitlich korrekt fort. */
  private startSessionTimer(initialSeconds = 0): void {
    this.timer.startSession(initialSeconds);
    this.sessionSeconds.set(initialSeconds);
  }

  private onTick(sessionSeconds: number): void {
    this.sessionSeconds.set(sessionSeconds);
    const total = this.timeAllowance();
    if (total != null && sessionSeconds >= total && !this.historyView()) { this.expire(); return; }
    if (this.bonusFlash() && sessionSeconds >= this.bonusFlashUntil) this.bonusFlash.set(0);
    this.host.tick(this.timer.puzzleSeconds());
    // Live-Zeitstand mitschreiben, damit ein Refresh mitten im Puzzle die Zeit nicht verliert
    // (der Spielstand selbst wird nur an Sync-Punkten — nach jedem Puzzle-Ergebnis — geschrieben).
    this.saveLiveElapsedNow();
  }

  /** „Uhr auf 0 setzen“ (nur klassischer Lauf). Auch den Spielstand sichern: er kann die verworfene Zeit schon enthalten
   *  (Fortsetzen mitten im Puzzle), und {@link resume} nimmt den höheren der beiden Stände. */
  restartPuzzleClock(): void {
    if (this.timed || this.puzzleLifeLost) return;
    this.sessionSeconds.set(this.timer.restartPuzzle());
    this.saveLiveElapsedNow();
    this.syncActiveGame();
  }

  stopSessionTimer(): void { this.timer.stop(); }

  /** Seite verlassen: Uhr anhalten; eine noch laufende Ketten-Anfrage startet danach weder Puzzle noch Uhr (K39). */
  leave(): void {
    this.left = true;
    this.stopSessionTimer();
  }

  /** Laufender Run: finalen Live-Zeitstand sichern — der 1-s-Tick kann bis zu 1 s hinterherhängen. */
  saveLiveIfRunning(): void {
    if (this.timer.running && this.lives() > 0) this.saveLiveElapsedNow();
  }

  /** Persistiert den Live-Zeitstand (Session-/Puzzle-Sekunden) des aktiven Laufs. */
  saveLiveElapsedNow(): void {
    if (!this.seed) return;
    this.storage.saveLiveElapsed({
      seed: this.seed,
      chainIndex: this.chainIndex(),
      session: this.sessionSeconds(),
      puzzle: this.timer.puzzleSeconds(),
    });
  }

  /** Lauf-Protokoll für die Ergebnis-Bildschirme. */
  get mistakes(): number[] { return this.recorder.mistakes; }
  get puzzles(): EndlessPuzzleAttempt[] { return this.recorder.puzzles; }
}
