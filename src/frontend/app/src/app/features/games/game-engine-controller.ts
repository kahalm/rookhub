import { computed, signal } from '@angular/core';
import { ExternalEngineInfo, ExternalEngineService } from '../analysis/external-engine.service';
import { UserBoardMove } from '../../shared/pgn-viewer/chess-board.component';
import { ANALYSIS_PROVIDER_KEY } from '../analysis/analysis-settings';
import { LiveEngineSession, LiveMove } from './live-engine-session';
import { MistakesSession } from './mistakes-session';
import { storedEngineDepth, useStoredEngine } from './stored-engine';

/** Was die Engine-Steuerung von der Partieseite braucht. */
export interface GameEngineHost {
  /** Eigene Engine-Instanz je Seite — über die Seite, damit Tests keinen echten Stockfish starten müssen. */
  createSession(): LiveEngineSession;
  currentFen(): string;
  currentMoveIndex(): number;
  /** Laufendes Fehler-Training (`null` = die Seite zeigt die Partie). */
  training(): MistakesSession | null;
  loggedIn(): boolean;
  /** Bleibt eine Variante stehen, wenn die Live-Engine ausgeschaltet wird? (Eigene Partie: sie ist gespeichert.) */
  keepLine?(): boolean;
}

/** „Analysieren" im Fehler-Training: Sitzung, Ausgangsstellung und die Aufgabe, zu der sie gehört. */
export interface TrainingAnalysis {
  session: LiveEngineSession; base: string; index: number; side: string;
  /** Zug, der auf dem Brett markiert bleibt, solange die Variante leer ist (der eigene Fehlversuch). */
  lastMove?: [string, string];
}

/**
 * Engine der Partieseite (Zerlegung Z26, aus `SharedGameComponent`): die Live-Engine mit eigener Nebenvariante
 * (0.525.0), ihre Engine-Wahl im ⋮ (0.681.0) und „Analysieren" im Fehler-Training (0.526.2). Hält den Zustand als
 * Signale; die Seite reicht Stellung, Training und die Sitzungs-Fabrik herein und ruft {@link sync} je Prüflauf.
 */
export class GameEngineController {
  /** Live-Engine + eigene Züge (0.525.0) — im Fehler-Training aus, dort verriete sie die Lösung. */
  readonly live = signal<LiveEngineSession | null>(null);

  /**
   * „Analysieren" im Fehler-Training (seit 0.526.2): das Brett wird frei, die Live-Engine rechnet. Gilt bis zur nächsten
   * Aufgabe: {@link sync} beendet die Analyse, sobald die Aufgabe, die Seite oder die Phase („nochmal") wechselt.
   *
   * WO die Analyse anfängt, hängt daran, ob die Lösung schon bekannt ist (seit 0.527.2, gemeldet 2026-09-24):
   * - gefunden/gezeigt: ab der Stellung VOR dem Fehler, der Zug steht schon drauf — ← darf dorthin zurück;
   * - nach einem Fehlversuch: ab der Stellung NACH dem eigenen Zug, und das ist der Anfang der Variante. Wer ← dahinter
   *   zurückkönnte, stünde in der Aufgabenstellung, und die Engine zeigte dort Pfeil und Linien des gesuchten Zugs.
   */
  readonly trainingAnalysis = signal<TrainingAnalysis | null>(null);

  /** Externe Engines fuer die Live-Wahl im ⋮ (0.681.0) — ohne die Hintergrund-Engines, die gehoeren den Auftraegen
   *  (dieselbe Regel wie beim Uebernehmen der gemerkten Wahl). */
  readonly liveEngines = signal<ExternalEngineInfo[]>([]);

  /**
   * Die Sitzung trägt NUR Züge — eine angeklickte Engine-Linie (1.107.0) oder eigene: die Live-Engine war aus, also rechnet nichts (angehalten),
   * und die Live-Leiste bleibt weg. Zurück zur Partie bzw. Blättern in der Partie beendet die Sitzung wieder; wer die
   * Live-Engine einschaltet, übernimmt die Linie in die normale Live-Engine.
   */
  readonly lineOnly = signal(false);
  /** Live-Engine wirklich an (nicht nur als Träger einer Engine-Linie). */
  readonly liveOn = computed(() => !!this.live() && !this.lineOnly());

  constructor(private readonly host: GameEngineHost, private readonly externalEngines: ExternalEngineService) {}

  toggleLive(): void {
    const current = this.live();
    if (current && this.lineOnly()) {
      // Nur die Engine-Linie stand: Engine zuschalten, die Linie bleibt auf dem Brett.
      this.lineOnly.set(false);
      current.setPaused(false);
      this.useStoredRemoteEngine(current);
      return;
    }
    if (current && this.host.keepLine?.() && this.inVariation()) {
      current.setPaused(true);
      this.lineOnly.set(true);
      return;
    }
    if (current) { this.stopLive(); return; }
    const session = this.host.createSession();
    this.live.set(session);
    session.sync(this.host.currentMoveIndex(), this.host.currentFen());
    this.useStoredRemoteEngine(session);
  }

  stopLive(): void {
    this.live()?.destroy();
    this.live.set(null);
    this.lineOnly.set(false);
  }

  /**
   * Klick auf einen Zug einer Engine-Linie (1.107.0): die Linie ab `base` auf das Brett, man steht nach `at` Zügen; ← → ⏮ ⏭
   * laufen durch sie. `branchBack` = 1, wenn die Linie ab der Stellung VOR dem Partiezug läuft (Fehler-Erklärung).
   * Ist die Live-Engine aus, trägt eine angehaltene Sitzung die Linie ({@link lineOnly}) — es startet keine Engine.
   */
  showEngineLine(base: string, moves: LiveMove[], at: number, branchBack = 0, source: 'engine' | 'saved' = 'engine'): void {
    if (!moves.length || this.host.training()) return;
    const session = this.carrier();
    // Der Aufrufer kann eben in der Partie gesprungen sein: sonst hielte der nächste Abgleich das für Blättern und verwürfe die Linie.
    session.sync(this.host.currentMoveIndex(), this.host.currentFen());
    session.load(base, moves, at, { source, branchBack });
  }

  /** Eigener Zug auf dem Brett. Er schaltet die Live-Engine NIE ein; läuft sie, rechnet sie mit. */
  play(move: UserBoardMove): void {
    this.carrier().play(move, this.host.currentFen());
  }

  /** Die laufende Sitzung, sonst eine angehaltene, die nur die Züge trägt ({@link lineOnly}). */
  private carrier(): LiveEngineSession {
    const current = this.live();
    if (current) return current;
    const session = this.host.createSession();
    session.setPaused(true);
    session.sync(this.host.currentMoveIndex(), this.host.currentFen());
    this.live.set(session);
    this.lineOnly.set(true);
    return session;
  }

  /** „Zurück zur Partie" / Esc: Variante weg; trug die Sitzung nur die Engine-Linie, endet sie ganz. */
  backToGame(): void {
    const session = this.live();
    if (!session) return;
    if (this.lineOnly()) { this.stopLive(); return; }
    session.reset(this.host.currentFen());
  }

  /** Partiezug angeklickt. Hängt die Variante auf dem Brett an genau diesem Zug, blättert niemand, und {@link sync} ließe sie
   *  stehen. Wer mit ← schon dort steht, behält sie für →. */
  leaveLineAt(index: number): void {
    if (index === this.host.currentMoveIndex() && this.live()?.variation().length) this.backToGame();
  }

  /** Die Stellung auf dem Brett — in der Nebenvariante der Live-Engine deren Ende, sonst der Partiezug. */
  positionFen(): string {
    return this.live()?.fen(this.host.currentFen()) ?? this.host.currentFen();
  }

  /** Steht man in einer eigenen Variante (Live-Engine, mindestens ein eigener Zug auf dem Brett oder dahinter)? */
  inVariation(): LiveEngineSession | null {
    const l = this.live();
    return l && (l.variation().length > 0 || l.canRedo()) ? l : null;
  }

  loadLiveEngines(): void {
    if (!this.host.loggedIn()) return;
    this.externalEngines.listEngines().subscribe({
      next: r => {
        const background = r.backgroundEngineIds ?? [];
        this.liveEngines.set(r.engines.filter(e => !background.includes(e.id)));
      },
      error: () => this.liveEngines.set([]),
    });
  }

  /** Die gerade gewaehlte Live-Engine: die der laufenden Sitzung, sonst die gemerkte Wahl; `null` = Browser. */
  currentEngineId(): string | null {
    const session = this.live();
    if (session && !this.lineOnly()) return session.engineId();
    try {
      const stored = localStorage.getItem(ANALYSIS_PROVIDER_KEY);
      return stored && stored !== 'wasm' ? stored : null;
    } catch { return null; }
  }

  /**
   * Live-Engine waehlen (⋮ → Live-Engine). Gemerkt wird sie unter DEMSELBEN Schluessel wie am Analysebrett, die Wahl
   * gilt also auf beiden Seiten. Laeuft die Live-Engine schon, wechselt sie sofort; sonst startet sie mit der Wahl.
   */
  chooseLiveEngine(e: ExternalEngineInfo | null): void {
    try { localStorage.setItem(ANALYSIS_PROVIDER_KEY, e?.id ?? 'wasm'); } catch { /* kein Speicher: gilt nur jetzt */ }
    const session = this.live();
    if (!session || this.lineOnly()) {
      if (!e) session?.useBrowser();   // die angehaltene Sitzung kann noch an einer externen Engine hängen
      this.toggleLive();
      return;
    }
    if (e) session.useRemote(e, (id, work) => this.externalEngines.analyse(id, work));
    else session.useBrowser();
  }

  toggleTrainingAnalysis(): void {
    if (this.trainingAnalysis()) { this.stopTrainingAnalysis(); return; }
    const t = this.host.training();
    const m = t?.current();
    if (!t || !m) return;
    const session = this.host.createSession();
    const move = t.lastMove();
    if (t.phase() === 'wrong') {
      const base = t.boardFen();
      session.sync(-2, base);
      this.useStoredRemoteEngine(session);
      this.trainingAnalysis.set({ session, base, index: t.index(), side: t.side(), lastMove: move ?? undefined });
      return;
    }
    session.sync(-2, m.fenBefore);
    const san = t.phase() === 'right' ? t.foundSan() : m.bestSan;
    if (move && t.boardFen() !== m.fenBefore) {
      session.play({ from: move[0], to: move[1], san, fen: t.boardFen() }, m.fenBefore);
    }
    this.useStoredRemoteEngine(session);
    this.trainingAnalysis.set({ session, base: m.fenBefore, index: t.index(), side: t.side() });
  }

  /**
   * Klick auf einen Zug der Fehler-Erklärung (0.915.0): die ganze Zugfolge ab der Aufgabe in die Trainings-Analyse
   * laden, das Brett steht nach dem geklickten Zug, ← und → laufen durch die Folge, die Live-Engine rechnet mit.
   */
  showTrainingLine(base: string, moves: LiveMove[], at: number): void {
    const t = this.host.training();
    if (!t?.current()) return;
    let a = this.trainingAnalysis();
    if (!a || a.base !== base) {
      this.stopTrainingAnalysis();
      const session = this.host.createSession();
      session.sync(-2, base);
      this.useStoredRemoteEngine(session);
      a = { session, base, index: t.index(), side: t.side() };
      this.trainingAnalysis.set(a);
    }
    a.session.load(base, moves, at);
  }

  stopTrainingAnalysis(): void {
    this.trainingAnalysis()?.session.destroy();
    this.trainingAnalysis.set(null);
  }

  /**
   * Mit der Partie abgleichen (aus `ngDoCheck` der Seite): geblättert → Nebenvariante weg, neue Stellung → rechnen
   * (billig ohne Änderung); die Trainings-Analyse endet, sobald Aufgabe, Seite oder Phase nicht mehr passen.
   */
  sync(): void {
    this.live()?.sync(this.host.currentMoveIndex(), this.host.currentFen());
    // In der Partie geblättert: die Engine-Linie ist weg — dann braucht es auch ihre Sitzung nicht mehr.
    if (this.lineOnly() && !this.inVariation()) this.stopLive();
    const a = this.trainingAnalysis();
    if (a) {
      const t = this.host.training();
      const phase = t?.phase();
      if (!t || t.index() !== a.index || t.side() !== a.side || phase === 'ask' || phase === 'checking' || phase === 'done') {
        this.stopTrainingAnalysis();
      } else {
        a.session.sync(-2, a.base);
      }
    }
  }

  /** Beim Verlassen der Seite: beide Sitzungen beenden. */
  destroy(): void { this.stopLive(); this.stopTrainingAnalysis(); }

  storedDepth(): number { return storedEngineDepth(); }

  /** Die am Analysebrett gewählte externe Engine, solange die Session noch läuft: die Live-Engine ODER die „Analysieren"-Leiste
   *  des Fehler-Trainings (dort ist live() immer null, trainMistakes beendet sie — F4-008). */
  private useStoredRemoteEngine(session: LiveEngineSession): void {
    if (!this.host.loggedIn()) return;
    useStoredEngine(session, this.externalEngines, () => this.live() === session || this.trainingAnalysis()?.session === session);
  }
}
