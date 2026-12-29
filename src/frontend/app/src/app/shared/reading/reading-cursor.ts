import { computed, signal } from '@angular/core';
import type { CommentPart, ReadingArrow, ReadingLine } from './reading.util';

export interface ReadingPosition { fen: string; lastMove?: [string, string]; arrows: readonly ReadingArrow[] }

const EMPTY: ReadingLine = { parent: null, at: 0, startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', intro: '', introArrows: [], moves: [], loose: [] };

/**
 * Wo man in einer Partie mit Varianten steht. Blättern bleibt in der Linie; nur vom ersten Zug einer Variante führt „zurück“
 * dorthin, wo sie abzweigt.
 */
export class ReadingCursor {
  readonly lines = signal<readonly ReadingLine[]>([EMPTY]);
  readonly lineId = signal(0);
  /** Halbzug in der Linie; -1 = vor dem ersten Zug (nur Hauptlinie). */
  readonly index = signal(-1);
  /** Angetippter Zug aus einem Kommentar: nur auf dem Brett, der Platz in der Linie bleibt. */
  readonly preview = signal<ReadingPosition | null>(null);

  /** Der angetippte Zug im Kommentar, für die Hervorhebung. */
  readonly part = signal<CommentPart | null>(null);
  /** Alle Teile des Kommentars, aus dem {@link part} stammt. */
  readonly parts = signal<readonly CommentPart[]>([]);

  readonly line = computed(() => this.lines()[this.lineId()] ?? EMPTY);
  readonly move = computed(() => this.line().moves[this.index()] ?? null);
  readonly atStart = computed(() => this.lineId() === 0 && this.index() < 0);
  readonly atEnd = computed(() => this.index() >= this.line().moves.length - 1);
  /** Der Weg von der Hauptlinie bis zur aktuellen Variante, ohne die Hauptlinie. */
  readonly trail = computed(() => {
    const ids: number[] = [];
    for (let id: number | null = this.lineId(); id; id = this.lines()[id].parent) ids.unshift(id);
    return ids;
  });
  /** Zug der Hauptlinie, bei dem man steht; in einer Variante der, den sie ersetzt. */
  readonly mainIndex = computed(() => {
    let line = this.line(), index = this.index();
    while (line.parent !== null) { index = line.at; line = this.lines()[line.parent]; }
    return index;
  });
  readonly position = computed<ReadingPosition>(() => {
    const preview = this.preview();
    if (preview) return preview;
    const m = this.move();
    if (!m) return { fen: this.line().startFen, arrows: this.line().introArrows };
    return { fen: m.fen, lastMove: m.from ? [m.from, m.to] : undefined, arrows: m.arrows };
  });

  load(lines: readonly ReadingLine[], index = -1): void {
    this.lines.set(lines.length ? lines : [EMPTY]);
    this.goTo(0, index);
  }

  goTo(lineId: number, index: number): void {
    const line = this.lines()[lineId];
    if (!line) return;
    this.preview.set(null);
    this.part.set(null);
    this.lineId.set(lineId);
    this.index.set(Math.min(Math.max(index, lineId === 0 ? -1 : 0), line.moves.length - 1));
  }

  /** Variante öffnen, an ihrem ersten Zug. */
  open(lineId: number): void { this.goTo(lineId, 0); }

  /** Eine Ebene zurück, zu dem Zug, den die Variante ersetzt. */
  leave(): void {
    const { parent, at } = this.line();
    if (parent !== null) this.goTo(parent, at);
  }

  /** Zug aus einem Kommentar zeigen; `at` = alle Teile des Kommentars und der Zug, hinter dem er steht. */
  show(part: CommentPart, at?: { parts: readonly CommentPart[]; index: number }): void {
    if (!part.fen || !part.from || !part.to) return;
    this.preview.set({ fen: part.fen, lastMove: [part.from, part.to], arrows: part.arrows ?? [] });
    this.part.set(part);
    this.parts.set(at?.parts ?? []);
  }

  next(): void { this.goTo(this.lineId(), this.index() + 1); }
  previous(): void {
    if (this.lineId() !== 0 && this.index() <= 0) this.leave();
    else this.goTo(this.lineId(), this.index() - 1);
  }
  /** Anfang der Linie; steht man dort schon, der Anfang der Partie. */
  first(): void {
    if (this.lineId() !== 0 && this.index() > 0) this.goTo(this.lineId(), 0);
    else this.goTo(0, -1);
  }
  last(): void { this.goTo(this.lineId(), this.line().moves.length - 1); }
}
