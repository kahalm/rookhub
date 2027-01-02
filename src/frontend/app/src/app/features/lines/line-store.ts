import { Signal, computed, signal } from '@angular/core';
import { NO_OWN_MOVES, OwnMoves, OwnNote, addOwnPath, pathKey, placeOf, removeOwnPath, withOwnMoves } from '../../shared/reading/own-moves';
import type { ReadingLine } from '../../shared/reading/reading.util';
import type { LineStudyState } from '../analysis/line-study-session';

/**
 * Eigene Züge und Notizen zu EINER Linie. Die Ansicht spielt und schreibt hier hinein und zeigt {@link lines}; wohin gespeichert wird,
 * entscheidet die Unterklasse. Diese hier merkt sie sich nur, solange die Linie offen ist.
 */
export class LineStore {
  readonly own = signal<OwnMoves>(NO_OWN_MOVES);
  readonly lines: Signal<readonly ReadingLine[]> = computed(() => withOwnMoves(this.base, this.own()));
  /** `null` = nichts davon wird gespeichert. */
  readonly state = signal<LineStudyState | null>(null);
  /** Wohin gespeichert wird, als Textschlüssel für den Kopf der Zugliste. */
  readonly target: string | null = null;
  /** Gibt es auch zur Ausgangsstellung eine Notiz? */
  readonly startNote: boolean = true;

  constructor(readonly base: readonly ReadingLine[]) {}

  /** Gehört dieser Zug zur Linie selbst? Dann lässt er sich nicht entfernen. */
  inBase(path: readonly string[]): boolean { return !!placeOf(this.base, path); }

  play(path: readonly string[]): void {
    if (placeOf(this.lines(), path)) return;
    this.own.update(o => ({ ...o, paths: addOwnPath(o.paths, path) }));
    this.played(path);
  }

  note(path: readonly string[]): OwnNote | null { return this.own().notes.get(pathKey(path)) ?? null; }

  setNote(path: readonly string[], note: OwnNote): void {
    const notes = new Map(this.own().notes), key = pathKey(path);
    if (note.sign || note.evaluation || note.comment) notes.set(key, note); else notes.delete(key);
    this.own.update(o => ({ ...o, notes }));
    this.noted(path, note);
  }

  /** Ab diesem Zug weg; liefert das Rückgängig. */
  remove(path: readonly string[]): () => void {
    const before = this.own(), key = pathKey(path);
    this.own.set({
      paths: removeOwnPath(before.paths, path, rest => !this.inBase(rest)),
      notes: new Map([...before.notes].filter(([k]) => k !== key && !k.startsWith(key + ' '))),
    });
    this.removed(path);
    return () => this.restore(before);
  }

  retry(): void { /* nichts gespeichert */ }
  flush(): void { /* nichts gespeichert */ }
  destroy(): void { this.flush(); }

  protected played(_path: readonly string[]): void { /* bleibt hier */ }
  protected noted(_path: readonly string[], _note: OwnNote): void { /* bleibt hier */ }
  protected removed(_path: readonly string[]): void { /* bleibt hier */ }

  private restore({ paths, notes }: OwnMoves): void {
    for (const p of paths) this.play(p);
    for (const [key, n] of notes) if (!this.own().notes.has(key)) this.setNote(key.split(' '), n);
  }
}

/** Ohne Netz oder Konto: vorhandene eigene Züge zeigen, neue nur merken. */
export class OfflineLines extends LineStore {
  constructor(base: readonly ReadingLine[], own: OwnMoves) { super(base); this.own.set(own); }
}
