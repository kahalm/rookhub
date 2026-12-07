import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Chess } from 'chess.js';
import { Observable, Subscription, map, throttleTime, timeout } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { EinkService } from '@rh/core/eink.service';
import { AnalysisEngineService, AnalysisLine } from '@rh/features/analysis/analysis-engine.service';
import { EngineDisplayLine, mapBrokerLine, toDisplayLines } from '@rh/features/analysis/engine-lines.util';
import { ExternalEngineInfo, ExternalEngineService, isEngineOffline, isLc0Engine } from '@rh/features/analysis/external-engine.service';
import { BROWSER_ENGINE, LivePin, LivePinTarget, LivePins, pinFor, readPins, withPin, writePins } from './live-pins';

/** Linien je Brett (die Karte ist schmal). */
export const PIN_LINES = 2;
/** Zieltiefe: externe Engine / Stockfish im Browser. Danach ruht die Engine bis zum nächsten Zug. */
export const PIN_DEPTH_REMOTE = 30;
export const PIN_DEPTH_BROWSER = 22;
/** Höchste Rechenzeit je Stellung — auch wenn die Zieltiefe nicht erreicht ist. */
export const PIN_BUDGET_MS = 5 * 60_000;
/** Erster Zeitanteil je Stellung, wenn ein anderes Brett auf dieselbe Engine wartet; verdoppelt sich je Runde. */
export const PIN_SLICE_MS = 20_000;
/** Gleichzeitige externe Suchen dieser Seite. Der Server erlaubt 4 Ströme je Konto — einer bleibt fürs Analysebrett. */
export const PIN_MAX_REMOTE = 3;
/** Erste Zeile bleibt so lange aus → belegt/nicht erreichbar (der Broker selbst gibt nach 15 s auf). */
export const PIN_FIRST_LINE_MS = 20_000;
/** Neuer Versuch nach einem Fehlschlag: 15 s, verdoppelt bis 2 min. */
export const PIN_RETRY_MS = 15_000;
const PIN_RETRY_MAX_MS = 120_000;
/** Engine offline/abgemeldet oder Liste nicht ladbar: so oft wird die Liste neu geholt. */
export const PIN_RELOAD_MS = 60_000;
/** Darunter wackelt die Bewertung zu stark für den Balken (gilt nicht für Lc0, dessen Tiefe klein bleibt). */
const PIN_BAR_MIN_DEPTH = 8;

/**
 * `waiting` = die Engine rechnet gerade an einem anderen Brett dieser Seite; `busy` = anderswo belegt oder keine Antwort
 * (neuer Versuch folgt); `offline` = nicht (mehr) in der Liste bzw. Rechner aus; `login` = eigene Engine ohne Anmeldung;
 * `failed` = Stockfish im Browser startet nicht.
 */
export type PinStatus = 'off' | 'loading' | 'waiting' | 'running' | 'done' | 'busy' | 'offline' | 'login' | 'failed';

/** Ein Brett mit fester Engine: was die Karte zeigt (Signale) und was der Verteiler sich merkt. */
export class PinnedBoard {
  readonly status = signal<PinStatus>('off');
  readonly lines = signal<EngineDisplayLine[]>([]);
  readonly depth = signal(0);
  /** Bewertung und bester Zug der AKTUELLEN Stellung; `null`, bis die Engine dafür etwas Brauchbares hat. */
  readonly eval = signal<{ cp: number | null; mate: number | null } | null>(null);
  readonly best = signal<string | null>(null);

  readonly session = 'rhl-' + Math.random().toString(36).slice(2, 12);
  pin: LivePin | null = null;
  fen = '';
  /** Fortschritt in dieser Stellung (Tiefe, bei Lc0 Knoten) — ein neuer Anlauf zeigt nichts Flacheres. */
  reached = 0;
  spentMs = 0;
  sliceMs = PIN_SLICE_MS;
  fails = 0;
  retryAt = 0;
  /** Seit wann es auf einen Platz wartet (0 = wartet nicht). */
  waitSince = 0;
  /** Linienzahl dieses Bretts (Karte 2, großes Brett/Vollbild nach Wahl). */
  lineCount = PIN_LINES;
  /** Großes Brett/Vollbild: eine neue Stellung kommt sofort dran, wenn sich Bretter eine Engine teilen. */
  priority = false;

  clear(): void {
    this.lines.set([]); this.depth.set(0); this.eval.set(null); this.best.set(null);
    this.reached = 0; this.spentMs = 0; this.sliceMs = PIN_SLICE_MS;
  }
}

interface Progress { depth: number; nodes: number; lines: AnalysisLine[]; }
interface Search { board: PinnedBoard; engineId: string; startedAt: number; sub: Subscription; budget?: ReturnType<typeof setTimeout>; slice?: ReturnType<typeof setTimeout>; }

/**
 * Feste Engines der Live-Bretter: verteilt die Bretter mit gewählter Engine auf die Engines. Eine externe Engine rechnet
 * immer nur EINE Stellung — wollen mehrere Bretter dieselbe, wechseln sie sich ab ({@link PIN_SLICE_MS}). Stockfish im
 * Browser läuft je nach Prozessor an 1–3 Brettern zugleich. Keine Dauerlast: Zieltiefe und Zeitdeckel je Stellung, und es
 * rechnet nichts, solange der Tab verdeckt ist oder ein Brett im Vollbild die anderen verdeckt ({@link focusOn}).
 *
 * Wählbar sind wie am Analysebrett nur die EIGENEN externen Engines ohne die Hintergrund-Engines; Gäste haben den Browser.
 */
@Injectable({ providedIn: 'root' })
export class LiveBoardEnginesService implements OnDestroy {
  private readonly external = inject(ExternalEngineService);
  private readonly auth = inject(AuthService);
  private readonly eink = inject(EinkService);

  private readonly pins = signal<LivePins>(readPins());
  /** Eigene externe Engines; `null` = noch nicht geladen. */
  readonly engines = signal<ExternalEngineInfo[] | null>(null);
  /** Wie viele Bretter eine Engine gerade gewählt haben (Hinweis im Menü). */
  readonly usage = signal<Readonly<Record<string, number>>>({});

  /** Bretter mit Engine, in der Reihenfolge, in der sie drankommen. */
  private queue: PinnedBoard[] = [];
  private running: Search[] = [];
  private focus: PinnedBoard | null = null;
  private loadSub?: Subscription;
  private wake?: ReturnType<typeof setTimeout>;
  private readonly idleWorkers: AnalysisEngineService[] = [];
  private readonly busyWorkers = new Set<AnalysisEngineService>();
  private readonly onVisibility = () => this.pump();

  /** Nahtstellen für Tests. */
  createWorkerEngine: () => AnalysisEngineService = () => new AnalysisEngineService();
  isHidden: () => boolean = () => document.hidden;
  browserSlots = Math.max(1, Math.min(3, Math.floor((navigator.hardwareConcurrency || 4) / 4)));

  constructor() { document.addEventListener('visibilitychange', this.onVisibility); }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.stopAll();
    this.queue = [];
    this.dropWorkers();
    this.loadSub?.unsubscribe();
    clearTimeout(this.wake);
  }

  pinOf(target: LivePinTarget): LivePin | null { return pinFor(this.pins(), target); }

  setPin(target: LivePinTarget, pin: LivePin | null): void {
    // Frisch lesen: ein zweiter Tab kann inzwischen andere Bretter belegt haben.
    const stored = readPins();
    const next = withPin(Object.keys(stored).length ? stored : this.pins(), target, pin);
    this.pins.set(next);
    writePins(next);
  }

  /** Engine-Liste (neu) holen — beim Öffnen des Menüs und wenn eine gemerkte Engine fehlt. */
  loadEngines(): void {
    if (!this.auth.isLoggedIn || (this.loadSub && !this.loadSub.closed)) return;
    this.loadSub = this.external.listEngines().subscribe({
      next: r => {
        const background = r.backgroundEngineIds ?? [];
        this.engines.set(r.engines.filter(e => !background.includes(e.id)));
        this.pump();
      },
      error: () => this.pump(),
    });
  }

  /** Die gewählte externe Engine, wie sie jetzt angemeldet ist (Kennung, sonst eindeutiger Name); Browser/unbekannt = `null`. */
  resolve(pin: LivePin): ExternalEngineInfo | null {
    const list = this.engines() ?? [];
    const byId = list.find(e => e.id === pin.id);
    if (byId) return byId;
    const named = list.filter(e => !!pin.name && e.name === pin.name);
    return named.length === 1 ? named[0] : null;
  }

  /** Stand eines Bretts: gewählte Engine und Stellung. `pin` null = keine Engine bzw. Partie zu Ende. */
  update(board: PinnedBoard, pin: LivePin | null, fen: string, lineCount = PIN_LINES, priority = false): void {
    board.priority = priority;
    const same = board.pin?.id === pin?.id && board.fen === fen && board.lineCount === lineCount;
    if (same && (pin === null || this.queue.includes(board))) return;
    const engineChanged = board.pin?.id !== pin?.id;
    this.cancel(board);
    this.queue = this.queue.filter(b => b !== board);
    board.pin = pin;
    board.fen = fen;
    board.lineCount = lineCount;
    board.clear();
    board.waitSince = 0;
    if (engineChanged) { board.fails = 0; board.retryAt = 0; }
    board.status.set(pin ? (hasMoves(fen) ? 'waiting' : 'done') : 'off');
    if (pin) { if (priority) this.queue.unshift(board); else this.queue.push(board); }
    this.countUsage();
    if (!this.queue.some(b => b.pin?.id === BROWSER_ENGINE)) this.dropWorkers();
    this.pump();
  }

  release(board: PinnedBoard): void { this.update(board, null, ''); }

  /** Nur noch dieses Brett rechnen lassen (sein Vollbild verdeckt die anderen); die Rückgabe gibt sie wieder frei. */
  focusOn(board: PinnedBoard): () => void {
    this.focus = board;
    this.pump();
    return () => { if (this.focus === board) { this.focus = null; this.pump(); } };
  }

  /** Verteilen: wer kann, rechnet; wer warten muss, bekommt über den Zeitanteil des anderen Bretts seinen Platz. */
  private pump(): void {
    clearTimeout(this.wake);
    if (this.isHidden()) { this.stopAll(); return; }
    if (this.focus) this.stopAll(this.focus);
    const now = Date.now();
    let wakeAt = Infinity;
    const waiting: { board: PinnedBoard; engineId: string }[] = [];
    for (const board of [...this.queue]) {
      if (this.focus && board !== this.focus) continue;
      if (board.status() === 'done' || board.status() === 'failed' || this.running.some(s => s.board === board)) continue;
      const target = this.targetOf(board);
      if (typeof target === 'string') {
        board.status.set(target);
        if (target === 'offline') wakeAt = Math.min(wakeAt, now + PIN_RELOAD_MS);
        if (target === 'loading') {
          if (this.loadSub?.closed) wakeAt = Math.min(wakeAt, now + PIN_RELOAD_MS); else this.loadEngines();
        }
        continue;
      }
      if (board.retryAt > now) { board.status.set('busy'); wakeAt = Math.min(wakeAt, board.retryAt); continue; }
      const engineId = target.engine?.id ?? BROWSER_ENGINE;
      if (this.hasRoom(engineId)) this.start(board, target.engine);
      else { board.status.set('waiting'); board.waitSince ||= now; waiting.push({ board, engineId }); }
    }
    // Je wartendem Brett macht EINE Suche Platz: die auf seiner Engine, sonst (Deckel) die älteste externe. Gibt es mehrere
    // Plätze, wartet es einen vollen Anteil — sonst räumten alle lange laufenden Suchen auf einmal.
    const yielding = new Map<Search, number>();
    for (const w of waiting) {
      const s = this.running.find(r => r.engineId === w.engineId) ?? this.running.find(r => r.engineId !== BROWSER_ENGINE);
      if (!s) continue;
      const single = s.engineId === w.engineId && w.engineId !== BROWSER_ENGINE;
      const at = single && w.board.priority && !w.board.spentMs ? now : Math.max(s.startedAt + s.board.sliceMs, single ? 0 : w.board.waitSince + PIN_SLICE_MS);
      yielding.set(s, Math.min(at, yielding.get(s) ?? Infinity));
    }
    for (const s of this.running) {
      clearTimeout(s.slice);
      const at = yielding.get(s);
      if (at !== undefined) s.slice = setTimeout(() => this.yieldSearch(s), Math.max(0, at - now));
    }
    if (wakeAt < Infinity) this.wake = setTimeout(() => this.onWake(), Math.max(0, wakeAt - now));
  }

  private onWake(): void {
    if (this.queue.some(b => b.status() === 'offline' || b.status() === 'loading')) this.loadEngines();
    this.pump();
  }

  /** Womit das Brett rechnen kann — oder warum (noch) nicht. */
  private targetOf(board: PinnedBoard): { engine: ExternalEngineInfo | null } | 'login' | 'loading' | 'offline' {
    if (board.pin!.id === BROWSER_ENGINE) return { engine: null };
    if (!this.auth.isLoggedIn) return 'login';
    if (this.engines() === null) return 'loading';
    const engine = this.resolve(board.pin!);
    return !engine || isEngineOffline(engine) ? 'offline' : { engine };
  }

  private hasRoom(engineId: string): boolean {
    const same = this.running.filter(s => s.engineId === engineId).length;
    if (engineId === BROWSER_ENGINE) return same < this.browserSlots;
    return same === 0 && this.running.filter(s => s.engineId !== BROWSER_ENGINE).length < PIN_MAX_REMOTE;
  }

  private start(board: PinnedBoard, engine: ExternalEngineInfo | null): void {
    board.status.set('running');
    board.waitSince = 0;
    const search: Search = { board, engineId: engine?.id ?? BROWSER_ENGINE, startedAt: Date.now(), sub: new Subscription() };
    this.running.push(search);
    search.budget = setTimeout(() => this.finish(search), Math.max(0, PIN_BUDGET_MS - board.spentMs));
    const lc0 = isLc0Engine(engine?.name);
    const source = engine ? this.remote(board, engine, lc0) : this.local(board.fen, board.lineCount);
    let got = false;
    search.sub.add(source.pipe(
      // Bildtakt: E-Ink soll nicht bei jeder Zeile auffrischen (DESIGN 3.6).
      throttleTime(this.eink.enabled() ? 5000 : 300, undefined, { leading: true, trailing: true }),
    ).subscribe({
      next: p => {
        if (!p.lines.length) return;
        got = true;
        board.fails = 0;
        this.show(board, p, lc0);
      },
      complete: () => got ? this.finish(search) : this.fail(search),
      error: (err: unknown) => this.fail(search, err),
    }));
  }

  private show(board: PinnedBoard, p: Progress, lc0: boolean): void {
    const progress = lc0 ? p.nodes : p.depth;
    if (progress < board.reached) return;
    board.reached = progress;
    const top = p.lines[0];
    board.depth.set(p.depth);
    board.lines.set(toDisplayLines(board.fen, p.lines, 10));
    if (!lc0 && p.depth < PIN_BAR_MIN_DEPTH && top.scoreType !== 'mate') return;
    board.eval.set(top.scoreType === 'mate' ? { cp: null, mate: top.score } : { cp: top.score, mate: null });
    board.best.set(top.pvUci[0] ?? null);
  }

  private remote(board: PinnedBoard, engine: ExternalEngineInfo, lc0: boolean): Observable<Progress> {
    const { fen, lineCount } = board;
    return this.external.analyse(engine.id, {
      sessionId: board.session, initialFen: fen, moves: [], multiPv: lineCount,
      ...(lc0 ? { nodes: AnalysisEngineService.Lc0LiveNodes } : { depth: PIN_DEPTH_REMOTE }),
      threads: engine.maxThreads, hash: Math.min(engine.maxHash, AnalysisEngineService.MaxRemoteHashMb),
    }).pipe(
      timeout({ first: PIN_FIRST_LINE_MS }),
      map(l => ({ depth: l.depth ?? 0, nodes: l.nodes ?? 0, lines: mapBrokerLine(fen, l, lineCount) })),
    );
  }

  /** Stockfish im Browser als Strom; die Worker werden zwischen den Brettern weitergereicht (je ~7 MB WASM). */
  private local(fen: string, lineCount: number): Observable<Progress> {
    return new Observable<Progress>(out => {
      const engine = this.idleWorkers.pop() ?? this.createWorkerEngine();
      this.busyWorkers.add(engine);
      engine.setMultiPv(lineCount);
      engine.setDepth(PIN_DEPTH_BROWSER);
      let started = false;
      const sub = engine.analysis$.subscribe(s => {
        if (s.fen !== fen || (!started && !s.running)) return;   // Rest der vorigen Suche
        started = true;
        out.next(s);
        if (!s.running) out.complete();
      });
      engine.analyze(fen)
        // Während des WASM-Starts abgebrochen: `stop()` kam zu früh, die Suche liefe sonst für niemanden.
        .then(() => { if (this.idleWorkers.includes(engine)) engine.stop(); })
        .catch((e: unknown) => out.error(e));
      return () => {
        sub.unsubscribe();
        engine.stop();
        if (this.busyWorkers.delete(engine)) this.idleWorkers.push(engine);
      };
    });
  }

  /** Suche beenden, ohne über das Brett zu entscheiden. */
  private end(s: Search): void {
    clearTimeout(s.budget);
    clearTimeout(s.slice);
    this.running = this.running.filter(r => r !== s);
    s.board.spentMs += Date.now() - s.startedAt;
    s.sub.unsubscribe();
  }

  private finish(s: Search): void {
    if (!this.running.includes(s)) return;
    this.end(s);
    s.board.status.set('done');
    this.pump();
  }

  /** Zeitanteil um: hinten anstellen, beim nächsten Mal doppelt so lange (sonst käme keine Stellung je tiefer). */
  private yieldSearch(s: Search): void {
    if (!this.running.includes(s)) return;
    this.end(s);
    s.board.sliceMs *= 2;
    s.board.status.set('waiting');
    this.queue = [...this.queue.filter(b => b !== s.board), s.board];
    this.pump();
  }

  private fail(s: Search, err?: unknown): void {
    if (!this.running.includes(s)) return;
    this.end(s);
    const board = s.board;
    if (s.engineId === BROWSER_ENGINE) {
      board.status.set('failed');
    } else {
      board.status.set('busy');
      board.retryAt = Date.now() + Math.min(PIN_RETRY_MAX_MS, PIN_RETRY_MS * 2 ** board.fails++);
      // Engine abgemeldet (neue Kennung nach Provider-Neustart): die Liste sagt, womit es weitergeht.
      if (err instanceof HttpErrorResponse && err.status === 404) this.loadEngines();
    }
    this.pump();
  }

  private cancel(board: PinnedBoard): void {
    const s = this.running.find(r => r.board === board);
    if (s) this.end(s);
  }

  private stopAll(except: PinnedBoard | null = null): void {
    for (const s of this.running.filter(r => r.board !== except)) { this.end(s); s.board.status.set('waiting'); }
  }

  private countUsage(): void {
    const n: Record<string, number> = {};
    for (const b of this.queue) n[b.pin!.id] = (n[b.pin!.id] ?? 0) + 1;
    this.usage.set(n);
  }

  private dropWorkers(): void {
    for (const e of [...this.idleWorkers, ...this.busyWorkers]) e.destroy();
    this.idleWorkers.length = 0;
    this.busyWorkers.clear();
  }
}

/** Matt/Patt am Brett (Ergebnis noch nicht gemeldet) oder unlesbare Stellung: nichts zu rechnen. */
function hasMoves(fen: string): boolean {
  try { return new Chess(fen).moves().length > 0; } catch { return false; }
}
