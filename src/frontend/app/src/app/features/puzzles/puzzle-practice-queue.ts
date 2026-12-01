import { PuzzleDto } from './puzzle.service';
import { readJson, sessionStore, writeJson } from '../../core/local-json-store';

/**
 * „Fehler nachspielen“ eines Endless-Laufs (1.081.0): die verfehlten Puzzles nacheinander als Übung im Standard-Löser
 * (`/puzzles/:id?practice=1&queue=…`). Zählt nur, was in DIESER Übungsrunde passiert — keine Wertung, keine Statistik,
 * kein Endless-Bestwert (der Standard-Löser meldet Übungs-Versuche nicht, siehe `PuzzleComponent.recordAttempt`).
 *
 * Ergebnis je Puzzle = der ERSTE Ausgang: ein Fehlzug (oder Aufgeben) macht es zum Fehler, auch wenn man danach
 * mit „Nochmal“ noch zur Lösung findet — genau wie im Lauf selbst.
 */
export class PracticeQueue {
  private index = 0;
  private readonly results = new Map<number, boolean>();

  constructor(readonly ids: readonly number[]) {}

  /** Puzzle, das gerade dran ist (`null` = Runde vorbei). */
  get currentId(): number | null { return this.index < this.ids.length ? this.ids[this.index] : null; }
  /** 1-basierte Position des aktuellen Puzzles. */
  get position(): number { return Math.min(this.index + 1, this.ids.length); }
  get total(): number { return this.ids.length; }
  get done(): boolean { return this.index >= this.ids.length; }

  /** Ausgang eines Puzzles merken — nur der erste zählt. */
  record(id: number, solved: boolean): void {
    if (!this.results.has(id) && this.ids.includes(id)) this.results.set(id, solved);
  }

  /** Zum nächsten Puzzle; liefert dessen Id oder `null`, wenn die Runde damit vorbei ist. */
  advance(): number | null {
    if (this.index < this.ids.length) this.index++;
    return this.currentId;
  }

  get solvedCount(): number { return this.ids.filter(id => this.results.get(id) === true).length; }

  /** Wieder (oder gar nicht) gelöste Puzzles in der ursprünglichen Reihenfolge — Stoff für „Verbliebene Fehler“. */
  get failedIds(): number[] { return this.ids.filter(id => this.results.get(id) !== true); }
}

/** `?queue=12,34,56` → Ids (nur positive ganze Zahlen, ohne Doppelte, Reihenfolge bleibt). */
export function parsePracticeQueue(raw: string | null): number[] {
  if (!raw) return [];
  const ids: number[] = [];
  for (const part of raw.split(',')) {
    const n = Number(part.trim());
    if (Number.isInteger(n) && n > 0 && !ids.includes(n)) ids.push(n);
  }
  return ids;
}

const STASH_KEY = 'rookhub_practice_puzzles';

/**
 * Die Puzzles der Übungsrunde vorab ablegen (sessionStorage): der Endless-Lauf hat sie schon geladen, so geht
 * „Fehler nachspielen“ auch ohne Netz. Fehlt ein Puzzle (Lauf aus dem Verlauf), lädt der Löser es normal.
 */
export function stashPracticePuzzles(puzzles: readonly PuzzleDto[]): void {
  writeJson(sessionStore(), STASH_KEY, puzzles);   // scheitert es (voll/gesperrt), lädt der Löser die Puzzles online
}

/** Abgelegtes Puzzle zu einer Id (oder `null`). */
export function stashedPracticePuzzle(id: number): PuzzleDto | null {
  const list = readJson<PuzzleDto[]>(sessionStore(), STASH_KEY);
  return Array.isArray(list) ? list.find(p => p?.id === id && !!p.fen) ?? null : null;
}
