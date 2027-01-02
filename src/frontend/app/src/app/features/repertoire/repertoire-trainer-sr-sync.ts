import { Observable } from 'rxjs';
import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { MoveAnswer, PackedPositions, PositionBook } from './repertoire-position-book';
import { lineKeyOf } from './repertoire-trainer-queue.util';
import type { LineReviewRequest, LineStateDto, SrLevel } from './repertoire-training.service';
import { DEFAULT_SR_LEVELS, applyPause, applyPromote, applySrReview } from './repertoire-sr.util';
import { isOfflineMode } from '../../core/offline-mode';
import { getRepertoireOffline, updateRepertoireOfflineStates } from './repertoire-offline.util';

/** Die Server-Aufrufe, die der Abgleich braucht (`RepertoireTrainingService`). */
export interface SrSyncTraining {
  promote(repertoireId: number, lineKeys: string[], learned?: boolean): Observable<unknown>;
  reviewLine(repertoireId: number, req: LineReviewRequest): Observable<LineStateDto>;
  setPaused(repertoireId: number, lineKeys: string[], paused: boolean): Observable<unknown>;
}

/** Offline-Queue (`OfflineQueueService.enqueue`). */
export interface SrSyncQueue {
  enqueue(method: 'POST' | 'PUT', url: string, body: unknown): unknown;
}

export interface SrSyncDeps {
  repertoireId: () => number;
  training: () => SrSyncTraining;
  queue: () => SrSyncQueue;
  /** Vorgabe: das Gerät ist offline oder der Offline-Modus ist an. */
  isOffline?: () => boolean;
  now?: () => number;
}

/** Im Offline-Modus gilt dasselbe wie ohne Netz: sofort lokal verbuchen, die Queue sendet nach. Auf eine hängende Antwort zu
 *  warten hieße, das Ergebnis beim Schließen der App zu verlieren. */
const browserOffline = () => (typeof navigator !== 'undefined' && !navigator.onLine) || isOfflineMode();

/**
 * Spaced-Repetition-Abgleich des Repertoire-Trainers (Zerlegung Z21): hält die SR-Zustände je Linie, meldet
 * „gelernt" (Pool-Aufnahme) und das Linien-Urteil an den Server und rechnet offline bzw. bei einem Fehler lokal
 * (`repertoire-sr.util`, Spiegel des Backends) — Zustände werden in die Offline-Kopie gespiegelt, der Request
 * wird über die Offline-Queue nachgereicht. Ohne Angular.
 */
export class TrainerSrSync {
  private states = new Map<string, LineStateDto>();   // key = lineKey
  /** Effektive SR-Intervalle vom Server bzw. aus der Offline-Kopie — fürs lokale Fälligkeits-Rechnen und für die
   *  Reihenfolge „Wenig/Viel trainierte zuerst" (Wiederkehr bei richtiger Lösung). */
  private srLevels: SrLevel[] | null = null;
  /** Stand je Stellung; `null` = nicht zu haben, dann zählt der Stand der Linien. */
  private book: PositionBook | null = null;

  constructor(private readonly deps: SrSyncDeps) {}

  private get repId(): number { return this.deps.repertoireId(); }
  private get now(): number { return (this.deps.now ?? Date.now)(); }
  private get offline(): boolean { return (this.deps.isOffline ?? browserOffline)(); }

  /** Zustände (neu) setzen — frisch vom Server oder aus der Offline-Kopie. */
  setStates(states: LineStateDto[]): void { this.states = new Map(states.map(s => [s.lineKey, s])); this.book?.cardsChanged(); }

  setPositions(positions: PackedPositions | null): void { this.book = positions && new PositionBook(positions, () => this.states); }

  get byPosition(): boolean { return !!this.book; }

  /** Die Linien, um deren Stellungen es geht; `startOf` = Halbzug, bei dem eine beginnt. */
  setLines(lines: readonly ParsedGame[], colorOf: (line: ParsedGame) => TrainColor, startOf: (line: ParsedGame) => number): void {
    this.book?.setLines(lines, lineKeyOf, colorOf, startOf);
  }

  /** Siehe {@link PositionBook.uncounted}. */
  uncounted(): string[] { return this.book?.uncounted() ?? []; }

  duePlies(line: ParsedGame): Set<number> { return this.book?.duePlies(lineKeyOf(line), this.now) ?? new Set(); }

  knowsMove(line: ParsedGame, ply: number): boolean { return !!this.book?.knows(line, ply); }

  setSrLevels(levels: SrLevel[] | null): void { this.srLevels = levels; }

  stateOf(lineKey: string): LineStateDto | undefined { return this.book ? this.book.lineState(lineKey) : this.states.get(lineKey); }

  clear(): void { this.states.clear(); this.book?.clear(); }

  /** Linie oft genug gelernt → in den Pool (sofort fällig). Lokal IMMER nachziehen; offline bzw. bei einem Fehler
   *  geht der Request in die Offline-Queue. Eine Linie, die schon im Pool ist (nochmal gelernt, etwa über den
   *  Stellungsfilter), behält ihre Karte; stand sie dort noch ungeübt, zählt sie jetzt als geübt (die Fälligkeit bleibt). Eine pausierte läuft weiter. */
  promoteLearned(key: string): void {
    const state = this.states.get(key);
    const running = !!state?.inPool && !state.paused;
    if (running && state.lastReviewedAt) return;
    const card = running ? state : applyPromote(state, key, this.now);
    this.states.set(key, { ...card, lastReviewedAt: new Date(this.now).toISOString() });
    this.persist();
    const url = `/api/repertoires/${this.repId}/training/promote`;
    const body = { lineKeys: [key], learned: true };
    if (this.offline) {
      this.deps.queue().enqueue('POST', url, body);
    } else {
      this.deps.training().promote(this.repId, [key], true)
        .subscribe({ next: () => { /* Zustand steht schon lokal */ }, error: () => this.deps.queue().enqueue('POST', url, body) });
    }
  }

  /** Linie pausieren bzw. fortsetzen (Trainer-Knopf „Linie pausieren", 0.889.0). Wie {@link promoteLearned}: lokal IMMER
   *  nachziehen (Kopie spiegeln); offline bzw. bei einem Fehler geht der Request in die Offline-Queue. */
  setPaused(key: string, paused: boolean): void {
    this.states.set(key, applyPause(this.states.get(key), key, paused, this.now));
    this.persist();
    const url = `/api/repertoires/${this.repId}/training/pause`;
    const body = { lineKeys: [key], paused };
    if (this.offline) {
      this.deps.queue().enqueue('POST', url, body);
    } else {
      this.deps.training().setPaused(this.repId, [key], paused)
        .subscribe({ next: () => { /* Zustand steht schon lokal */ }, error: () => this.deps.queue().enqueue('POST', url, body) });
    }
  }

  /** Urteil über eine Linie melden; `onDue` bekommt die neue Fälligkeit (Server-Antwort oder lokal gerechnet). Mit `line` und `answers` zählt
   *  jede Stellung für sich, sofort am Gerät: die nächste Linie fragt danach. */
  review(req: LineReviewRequest, onDue: (dueAt: string) => void, line?: ParsedGame, answers?: ReadonlyMap<number, MoveAnswer>): void {
    if (this.book && line && answers) {
      const done = onDue;
      req = { ...req, positions: this.book.review(req.lineKey, line, answers, this.effectiveSrLevels(), this.now) };
      onDue = due => done(this.stateOf(req.lineKey)?.dueAt ?? due);
    }
    if (this.offline) { this.applyLocal(req, onDue); return; }
    this.deps.training().reviewLine(this.repId, req).subscribe({
      next: st => {
        // Die Pause bestimmt der Trainer selbst (ein parallel laufendes „Pausieren" darf die Antwort nicht zurückdrehen).
        const prev = this.states.get(st.lineKey);
        if (prev && prev.paused !== st.paused) st = { ...st, paused: prev.paused };
        this.states.set(st.lineKey, st);
        this.persist();
        onDue(st.dueAt);
      },
      error: () => this.applyLocal(req, onDue),
    });
  }

  /** Offline-/Fehlerpfad der Bewertung: Stufen-Übergang lokal, Kopie nachziehen, Request vormerken. */
  private applyLocal(req: LineReviewRequest, onDue: (dueAt: string) => void): void {
    const prev = this.states.get(req.lineKey);
    // Die Bewertung lässt die Pause stehen (wie der Server).
    const st = { ...applySrReview(prev, req.lineKey, req.correct, this.effectiveSrLevels(), this.now, req.hinted), paused: !!prev?.paused };
    this.states.set(st.lineKey, st);
    this.persist();
    this.deps.queue().enqueue('POST', `/api/repertoires/${this.repId}/training/line-review`, req);
    onDue(st.dueAt);
  }

  /** Die geltenden Intervalle: gesetzt (Server/Offline-Kopie) → Offline-Kopie → Client-Defaults. Liest ohne gesetzte
   *  Intervalle die Offline-Kopie aus dem Speicher — je Warteschlange EINMAL holen, nicht je Linie. */
  effectiveSrLevels(): SrLevel[] {
    if (this.srLevels?.length) return this.srLevels;
    const cached = getRepertoireOffline(this.repId);
    return cached?.config?.length ? cached.config : DEFAULT_SR_LEVELS;
  }

  /** SR-Zustände in die Offline-Kopie spiegeln (No-op, wenn nicht heruntergeladen). */
  private persist(): void {
    const book = this.book;
    book?.cardsChanged();
    updateRepertoireOfflineStates(this.repId, [...this.states.values()].map(s => {
      const now = book?.lineState(s.lineKey);
      return now ? { ...s, positionLevel: now.level, positionDueAt: now.dueAt } : s;
    }), book ? () => book.pack() : undefined);
  }
}
