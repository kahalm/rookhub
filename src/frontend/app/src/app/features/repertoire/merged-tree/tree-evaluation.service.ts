import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { Chess } from 'chess.js';
import { switchMap, timer } from 'rxjs';
import { PositionEvaluation, PositionEvaluationService } from '../../../core/position-evaluation.service';
import { LatestRequest } from '../../../shared/latest-request.util';
import { StockfishService } from '../../puzzles/stockfish.service';
import { normalizeFen } from '../position-filter.util';
import { canonSan } from '../repertoire-tree-arrows.util';

/** Erst alle Züge auf die erste Tiefe, dann alle auf die nächste. */
export const EVALUATION_DEPTHS = [20, 24, 28];
/** Höchstens so lange je Zug und Durchgang, auch wenn die Tiefe nicht erreicht ist. */
export const EVALUATION_TIME_MS = 60_000;
/** So lange muss eine Stellung stehen, bevor beim Server nachgeschlagen wird: beim Blättern fragt sonst jede (dort höchstens 30 je Minute). */
export const EVALUATION_DELAY_MS = 400;
/** Der Kern aus `StockfishService`. */
const ENGINE = 'Stockfish 18';

interface Child { san: string; fen: string; key: string; }

/**
 * Bewertungen der Züge im Gesamtbaum. Zuerst zählt, was der Server kennt (fertige Partie-Analysen, Lichess-Download, früher Gerechnetes), den Rest
 * rechnet Stockfish hier im Browser, Zug für Zug, und nur solange die Seite sichtbar ist. Ergebnisse gehen an den Server.
 *
 * Je Komponente eine Instanz, ebenso `StockfishService`: verlässt man die Seite, endet die Rechnung.
 */
@Injectable()
export class TreeEvaluationService implements OnDestroy {
  private readonly api = inject(PositionEvaluationService);
  private readonly engine = inject(StockfishService);
  private readonly request = new LatestRequest();
  private readonly known = new Map<string, PositionEvaluation>();
  /** Bis zu dieser Tiefe versucht, auch wenn die Zeit vorher um war. */
  private readonly tried = new Map<string, number>();
  private children: readonly Child[] = [];
  private shown = '';
  private asked = false;
  private run: AbortController | null = null;
  private paused = false;
  private readonly onVisibility = () => { if (document.hidden) this.run?.abort(); else this.calculate(); };

  /** Je Zug (`canonSan`) die Bewertung, `null` = kommt noch. Fehlt ein Zug, gibt es keine. */
  readonly evaluations = signal<ReadonlyMap<string, PositionEvaluation | null>>(new Map());

  constructor() { document.addEventListener('visibilitychange', this.onVisibility); }

  /** Die Züge der gezeigten Liste, in dieser Reihenfolge; leer = nichts mehr rechnen. */
  show(fen: string, sans: readonly string[]): void {
    // Eine andere Reihenfolge oder dieselbe Liste noch einmal fängt nicht von vorn an.
    const shown = sans.length ? [normalizeFen(fen), ...sans.map(canonSan).sort()].join(' ') : '';
    if (shown === this.shown) return;
    this.shown = shown;
    this.run?.abort();
    this.request.cancel();
    this.children = childrenOf(fen, sans);
    this.asked = this.children.length === 0;
    this.publish(true);
    const missing = this.children.filter(c => !this.known.has(c.key));
    if (missing.length === 0) { this.asked = true; this.calculate(); return; }
    const start = () => { this.asked = true; this.calculate(); };
    this.request.run(timer(EVALUATION_DELAY_MS).pipe(switchMap(() => this.api.lookup(missing.map(c => c.fen)))), {
      next: found => {
        for (const { fen: at, ...value } of found) this.known.set(keyOf(at), value);
        start();
      },
      error: start,   // auch 429: dann rechnet der Browser selbst
    });
  }

  /** Die Engine-Ansicht läuft: hier rechnet nichts, es gilt nur, was der Server oder diese Seite schon kennt. */
  setPaused(on: boolean): void {
    if (on === this.paused) return;
    this.paused = on;
    this.calculate();
    if (on) this.engine.destroy();
  }

  /** Ausgeschaltet: der Kern gibt seinen Speicher frei. */
  release(): void {
    this.show('', []);
    this.engine.destroy();
  }

  private publish(pending: boolean): void {
    const map = new Map<string, PositionEvaluation | null>();
    for (const c of this.children) {
      const value = this.known.get(c.key);
      if (value || (pending && !(this.paused && this.asked) && !this.tried.has(c.key))) map.set(canonSan(c.san), value ?? null);
    }
    this.evaluations.set(map);
  }

  private calculate(): void {
    this.run?.abort();
    this.publish(true);
    if (!this.asked || this.paused || document.hidden || this.children.length === 0) return;
    const run = this.run = new AbortController();
    void this.calculateAll(this.children, run.signal);
  }

  private async calculateAll(children: readonly Child[], signal: AbortSignal): Promise<void> {
    for (const depth of EVALUATION_DEPTHS) {
      for (const c of children) {
        const before = this.known.get(c.key);
        // Partie-Analyse und Lichess rechneten mit dem großen Netz, der kleine Kern hier verbessert sie nicht.
        if ((before && before.source !== 'browser') || (before?.depth ?? 0) >= depth || (this.tried.get(c.key) ?? 0) >= depth) continue;
        let result: Awaited<ReturnType<StockfishService['evaluate']>>;
        try {
          result = await this.engine.evaluate(c.fen, depth, EVALUATION_TIME_MS, signal);
        } catch {
          // Abgebrochen macht der nächste Durchgang weiter. Sonst läuft der Kern hier nicht: bis zur nächsten Stellung aufgeben.
          if (!signal.aborted) this.publish(false);
          return;
        }
        if (signal.aborted) return;
        this.tried.set(c.key, depth);
        if (result && result.depth > (before?.depth ?? 0)) {
          const value: PositionEvaluation = { ...result, source: 'browser', engine: ENGINE };
          this.known.set(c.key, value);
          this.api.save(c.fen, value).subscribe({ error: () => { /* dann rechnet sie das nächste Mal neu */ } });
        }
        this.publish(true);
      }
    }
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.run?.abort();
    this.request.cancel();
  }
}

/** Mit dem En-passant-Feld: chess.js setzt es nur, wenn der Zug geht, und dann ist es eine andere Stellung mit eigenem Wert. */
function keyOf(fen: string): string { return fen.split(' ').slice(0, 4).join(' '); }

/** Stellungen nach den Zügen; ohne Matt und Remis, dort gibt es nichts zu rechnen. */
function childrenOf(fen: string, sans: readonly string[]): Child[] {
  return sans.flatMap(san => {
    try {
      const board = new Chess(fen);
      board.move(san);
      return board.isGameOver() ? [] : [{ san, fen: board.fen(), key: keyOf(board.fen()) }];
    } catch { return []; }
  });
}
