import { computed, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { BoardArrow, UserBoardMove } from '../../shared/pgn-viewer/chess-board.component';
import { AnalysisEngineService, AnalysisLine, RemoteAnalyseTransport, RemoteEngine } from '../analysis/analysis-engine.service';
import { EngineDisplayLine, toDisplayLines, uciLineToSan } from '../analysis/engine-lines.util';
import { isLc0Engine } from '../analysis/external-engine.service';

/** Ein eigener Zug in der Nebenvariante: SAN fürs Lesen, UCI für die Zugnummern-Kette, FEN für Brett und Engine. */
export interface LiveMove { san: string; uci: string; fen: string; from: string; to: string; }

/** So viele Linien rechnet die Live-Engine — wie der Vorgabewert des Analysebretts. */
export const LIVE_LINES = 3;
/** So viele Halbzüge je Linie werden gezeigt. */
export const LIVE_LINE_PLIES = 10;

/**
 * Live-Engine auf der Partieseite (seit 0.525.0, gewünscht 2026-09-24): eine Engine rechnet die Stellung auf dem
 * Brett, und man kann selbst ziehen — eine Nebenvariante ab dem aktuellen Zug der Partie. Rein bis auf die Engine
 * (per Fabrik hereingereicht, in Tests ersetzbar) — wie `MistakesSession` hält sie ihren Zustand in Signalen, die
 * Seite bindet ihr Brett daran.
 *
 * Die Engine ist eine EIGENE Instanz (`AnalysisEngineService` hat keinen Konstruktor und läuft per `new` ein
 * zweites Mal, siehe Vergleichsmodus des Analysebretts) — sie gehört dieser Seite, und `destroy()` beendet sie.
 *
 * Wer in der Partie blättert, verlässt die Nebenvariante: `sync` sieht einen anderen Partiezug und wirft sie weg.
 */
export class LiveEngineSession {
  private readonly engine: AnalysisEngineService;
  private readonly sub: Subscription;
  /** Fehlt bei Test-Engines ohne externe Anbindung — daher optional. */
  private readonly fallbackSub?: Subscription;
  private analyzedFen = '';
  /** Stellung, an der die Nebenvariante abzweigt (Partie-FEN beim ersten eigenen Zug). */
  private baseFen = '';

  /** Partiezug, an dem die Nebenvariante hängt (`currentMoveIndex`, −1 = Start). */
  readonly baseIndex = signal(-1);
  /** Alle Züge der Nebenvariante — auch die, hinter die man mit ← zurückgegangen ist (→ holt sie wieder). */
  private readonly moves = signal<LiveMove[]>([]);
  /** Wie viele davon gerade auf dem Brett stehen. */
  private readonly cursor = signal(0);
  /** Die Züge, die gerade auf dem Brett stehen. */
  readonly variation = computed(() => this.moves().slice(0, this.cursor()));
  /** Gibt es hinter der Stellung noch eigene Züge (→ / „Zug vor")? */
  readonly canRedo = computed(() => this.cursor() < this.moves().length);
  /** Woher die Variante stammt (1.107.0): `own` = selbst gezogen bzw. aus einer Erklärung, `engine` = eine angeklickte
   *  Engine-Linie, `saved` = eine Variante der gespeicherten eigenen Analyse — bei beiden zeigt die Seite die Zeile unter dem Brett
   *  mit allen Zügen und „Zurück zur Partie". */
  readonly source = signal<'own' | 'engine' | 'saved'>('own');
  /** Wie viele Halbzüge VOR dem Partiezug die Variante abzweigt (0 = an ihm; 1 = eine Linie der Fehler-Erklärung, die ab
   *  der Stellung vor dem Fehler läuft). Für „+"/Analyseraum, die den Abzweig als Halbzug der Partie brauchen. */
  readonly branchBack = signal(0);
  /** Alle gemerkten Züge der Variante (auch hinter dem Zeiger) und der Zeiger — für die Zugzeile der Engine-Linie. */
  readonly allMoves = computed(() => this.moves());
  readonly at = computed(() => this.cursor());
  /** Stellung, an der die Variante abzweigt (nur gültig, solange es Züge gibt). */
  get branchFen(): string { return this.baseFen; }
  /** Angeklickte Engine-Linie auf dem Brett: Kennung ihrer Züge + Zeiger — markiert den Zug in der Linienliste. */
  readonly activeLine = computed(() => this.source() === 'engine' && this.moves().length
    ? { key: this.moves().map(m => m.uci).join(' '), at: this.cursor() } : null);
  readonly lines = signal<EngineDisplayLine[]>([]);
  /** Dieselben Linien mit Zahlen und die Stellung, zu der sie gehören; `null` = noch keine. */
  readonly rated = signal<{ fen: string; lines: AnalysisLine[] } | null>(null);
  readonly depth = signal(0);
  /** Bester Zug der gerechneten Stellung (UCI) — für den Pfeil. */
  private readonly bestUci = signal<string | null>(null);
  /** Bewertung der besten Linie (Weiß-Sicht, cp ODER mate) — für einen Balken neben dem Brett (Live-Bretter, 1.036.0). */
  readonly topEval = signal<{ cp: number | null; mate: number | null } | null>(null);
  /** Zahl der Linien, die gerechnet werden — {@link setLineCount} ändert sie (Live-Bretter im Vollbild, 1.036.0). */
  readonly lineSlots = signal(LIVE_LINES);
  /** Angehalten (Engine aus, Nebenvariante bleibt bedienbar) — {@link setPaused}. */
  readonly paused = signal(false);
  /** Name der externen Engine; `null` = Stockfish im Browser. */
  readonly engineName = signal<string | null>(null);
  /** Kennung der externen Engine; `null` = Stockfish im Browser — fuer das Haekchen in der Engine-Wahl. */
  readonly engineId = signal<string | null>(null);
  /** Knoten der gerechneten Stellung. Bei Lc0 das eigentliche Mass: seine „Tiefe" ist ein Mittelwert ueber den
   *  Suchbaum und waechst kaum, waehrend die Knoten zeigen, wie viel er schon gerechnet hat. */
  readonly nodes = signal(0);
  /** Die gewaehlte externe Engine antwortet nicht, gerechnet wird ersatzweise im Browser. Ohne dieses Signal stand in
   *  der Leiste weiter der Name der externen Engine ueber Linien, die in Wahrheit Stockfish im Browser lieferte —
   *  am 2026-10-06 als „Lc0 kommt nie ueber Tiefe 12" gemeldet, waehrend die Spark gar nicht lief. */
  readonly fallback = signal(false);
  /** Rechnet Lc0? Dann zeigt die Leiste die Knoten neben der Tiefe — aber nur, solange er wirklich rechnet. */
  readonly isLc0 = computed(() => !this.fallback() && isLc0Engine(this.engineName()));

  readonly lastMove = computed<[string, string] | undefined>(() => {
    const v = this.variation();
    return v.length ? [v[v.length - 1].from, v[v.length - 1].to] : undefined;
  });
  readonly arrows = computed<BoardArrow[]>(() => {
    const u = this.bestUci();
    return u && u.length >= 4 ? [{ from: u.slice(0, 2), to: u.slice(2, 4), brush: 'blue' }] : [];
  });
  /** Die eigene Nebenvariante mit Zugnummern („23. Qe3 Qd6 24. Bxa8"). */
  readonly variationSan = computed(() => {
    const v = this.variation();
    return v.length ? uciLineToSan(this.baseFen, v.map(m => m.uci), v.length) : '';
  });

  /** `lineCount`: Zahl der Linien (Vorgabe {@link LIVE_LINES}; die Formular-Prüfseite will 10, 0.738.0). */
  constructor(engineFactory: () => AnalysisEngineService = () => new AnalysisEngineService(), depthCap = 22,
    readonly lineCount = LIVE_LINES) {
    this.engine = engineFactory();
    this.lineSlots.set(lineCount);
    this.engine.setMultiPv(lineCount);
    this.engine.setDepth(depthCap);
    this.sub = this.engine.analysis$.subscribe(s => {
      if (!s.fen || s.fen !== this.analyzedFen) return;
      this.depth.set(s.depth);
      this.nodes.set(s.nodes ?? 0);
      this.rated.set({ fen: s.fen, lines: s.lines });
      this.lines.set(toDisplayLines(s.fen, s.lines, LIVE_LINE_PLIES));
      this.bestUci.set(s.lines[0]?.pvUci[0] ?? null);
      const top = s.lines[0];
      this.topEval.set(top ? (top.scoreType === 'mate' ? { cp: null, mate: top.score } : { cp: top.score, mate: null }) : null);
    });
    this.fallbackSub = this.engine.remoteFallback$?.subscribe(f => this.fallback.set(f));
  }

  /** Stellung auf dem Brett: das Ende der Nebenvariante, sonst die Partie. */
  fen(gameFen: string): string {
    const v = this.variation();
    return v.length ? v[v.length - 1].fen : gameFen;
  }

  /**
   * Mit der Partie abgleichen (die Seite ruft das bei jeder Prüfung): anderer Partiezug → Nebenvariante weg;
   * neue Stellung → rechnen. Billig, solange sich nichts geändert hat.
   */
  sync(gameIndex: number, gameFen: string): void {
    if (gameIndex !== this.baseIndex()) {
      this.baseIndex.set(gameIndex);
      if (this.moves().length) { this.moves.set([]); this.cursor.set(0); }
      this.source.set('own');
      this.branchBack.set(0);
    }
    this.analyze(this.fen(gameFen));
  }

  /** Eigener Zug auf dem Brett — hängt sich an die Stelle der Nebenvariante, an der man gerade steht (was dahinter
   *  lag, fällt weg, wie beim Analysebrett ohne Varianten-Baum). */
  play(move: UserBoardMove, gameFen: string): void {
    const uci = move.from + move.to + (move.promotion ?? '');   // gewählte Umwandlungsfigur (Brett-Wähler)
    // Den nächsten Zug der gemerkten Variante gezogen: einfach weiter (wie →) — die Engine-Linie bleibt, was sie ist.
    if (this.canRedo() && this.moves()[this.cursor()].uci === uci) { this.redo(gameFen); return; }
    if (this.cursor() === 0) { this.baseFen = gameFen; this.branchBack.set(0); }
    this.source.set('own');
    this.moves.set([...this.variation(), { san: move.san, uci, fen: move.fen, from: move.from, to: move.to }]);
    this.cursor.update(c => c + 1);
    this.analyze(move.fen);
  }

  /** Eine ganze Zugfolge auf einmal (klickbarer Zug einer Fehler-Erklärung, 0.915.0): ab `gameFen`, man steht nach
   *  `cursor` Zügen; → läuft weiter durch die Folge. Gerechnet wird nur die eine Stellung. */
  load(gameFen: string, moves: LiveMove[], cursor: number,
    opts: { source?: 'own' | 'engine' | 'saved'; branchBack?: number } = {}): void {
    this.baseFen = gameFen;
    this.source.set(opts.source ?? 'own');
    this.branchBack.set(opts.branchBack ?? 0);
    this.moves.set([...moves]);
    this.cursor.set(Math.max(0, Math.min(cursor, moves.length)));
    this.analyze(this.fen(gameFen));
  }

  /** Eine Engine-Linie der Stellung AUF DEM BRETT anhängen (Linie der Live-Leiste, 1.107.0): die Variante bis zum Zeiger
   *  plus die Linie, man steht nach `at` Zügen der Linie. Ohne Variante beginnt sie an der Partie (`gameFen`). */
  extend(gameFen: string, line: LiveMove[], at: number): void {
    const head = this.variation();
    if (!head.length) this.load(gameFen, line, at, { source: 'engine' });
    else this.load(this.baseFen, [...head, ...line], head.length + at, { source: 'engine', branchBack: this.branchBack() });
  }

  /** Zu einem Zug der gemerkten Variante springen (0 = Abzweig). */
  goTo(at: number, gameFen: string): void {
    const c = Math.max(0, Math.min(at, this.moves().length));
    if (c === this.cursor()) return;
    this.cursor.set(c);
    this.analyze(this.fen(gameFen));
  }

  /** Einen eigenen Zug zurück (←) — er bleibt gemerkt, → holt ihn wieder. */
  undo(gameFen: string): void {
    if (this.cursor() === 0) return;
    this.cursor.update(c => c - 1);
    this.analyze(this.fen(gameFen));
  }

  /** Einen eigenen Zug wieder vor (→). */
  redo(gameFen: string): void {
    if (!this.canRedo()) return;
    this.cursor.update(c => c + 1);
    this.analyze(this.fen(gameFen));
  }

  /** An den Anfang der Nebenvariante (Abzweig) — die Züge bleiben gemerkt, → holt sie wieder. */
  toStart(gameFen: string): void {
    if (this.cursor() === 0) return;
    this.cursor.set(0);
    this.analyze(this.fen(gameFen));
  }

  /** Ans Ende der gemerkten Nebenvariante. */
  toEnd(gameFen: string): void {
    if (!this.canRedo()) return;
    this.cursor.set(this.moves().length);
    this.analyze(this.fen(gameFen));
  }

  /** Zurück zur Partie. */
  reset(gameFen: string): void {
    this.moves.set([]);
    this.cursor.set(0);
    this.source.set('own');
    this.branchBack.set(0);
    this.analyze(gameFen);
  }

  /** Externe Engine (Lichess-Anbindung) statt Stockfish im Browser; die laufende Stellung rechnet neu. */
  useRemote(info: RemoteEngine, transport: RemoteAnalyseTransport): void {
    this.engine.setRemoteEngine(info, transport);
    this.engineName.set(info.name);
    this.engineId.set(info.id);
    this.restart();
  }

  /** Zurueck zu Stockfish im Browser (Engine-Wahl im ⋮ der Partieseite); die laufende Stellung rechnet neu. */
  useBrowser(): void {
    this.engine.setRemoteEngine(null);
    this.engineName.set(null);
    this.engineId.set(null);
    this.restart();
  }

  /** Zahl der Linien ändern (1–5); die Stellung auf dem Brett rechnet neu. */
  setLineCount(n: number): void {
    const c = Math.max(1, Math.min(5, Math.round(n)));
    if (c === this.lineSlots()) return;
    this.lineSlots.set(c);
    this.engine.setMultiPv(c);
    this.restart();
  }

  /** Engine anhalten bzw. weiterrechnen lassen. Angehalten bleibt die Nebenvariante bedienbar (eigene Züge ohne Engine);
   *  gerechnet wird erst wieder beim Fortsetzen — dann die Stellung, die gerade auf dem Brett steht. */
  setPaused(on: boolean): void {
    if (on === this.paused()) return;
    this.paused.set(on);
    if (on) {
      this.engine.stop();
      this.lines.set([]); this.rated.set(null); this.depth.set(0); this.nodes.set(0); this.bestUci.set(null); this.topEval.set(null);
    } else {
      this.restart();
    }
  }

  /** Dieselbe Stellung mit der neuen Engine noch einmal — ohne das hiesse ein Wechsel „erst beim naechsten Zug". */
  private restart(): void {
    const fen = this.analyzedFen;
    this.analyzedFen = '';
    if (fen) this.analyze(fen);
  }

  destroy(): void {
    this.sub.unsubscribe();
    this.fallbackSub?.unsubscribe();
    this.engine.stop();
    this.engine.destroy();
  }

  private analyze(fen: string): void {
    if (!fen || fen === this.analyzedFen) return;
    this.analyzedFen = fen;
    this.lines.set([]);
    this.rated.set(null);
    this.depth.set(0);
    this.nodes.set(0);
    this.bestUci.set(null);
    this.topEval.set(null);
    if (this.paused()) return;   // gemerkt: setPaused(false) rechnet genau diese Stellung (restart)
    void this.engine.analyze(fen);
  }
}
