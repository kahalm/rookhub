import { computed, signal } from '@angular/core';
import { Chess } from 'chess.js';
import { CommentLine, commentLines, startOf } from './comment-lines';
import { CommentPart, CommentSplitter, ReadingArrow, ReadingLine, moveLabel, ucisTo } from './reading.util';
import type { VariationView } from './variation-board.component';

export interface ReadingPosition { fen: string; lastMove?: [string, string]; arrows: readonly ReadingArrow[] }

/** Ein Zug, dessen Kommentar oder Varianten gemeint sind; `index` -1 = vor dem ersten. */
interface Place { line: number; index: number }
/** Eine Variante an einer Stelle: aus dem Kommentar oder eine eigene Linie. */
type Variant = { moves: CommentLine; parts: readonly CommentPart[] } | { id: number };

const EMPTY: ReadingLine = { parent: null, at: 0, startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', intro: '', introArrows: [], moves: [], loose: [] };

function splitAt(lines: readonly ReadingLine[], by: CommentSplitter, line: number, index: number): CommentPart[] {
  const l = lines[line], text = (index < 0 ? l?.intro : l?.moves[index]?.comment) ?? '', ucis = text ? ucisTo(lines, line) : [];
  return text ? by(text, lines[0].startFen, ucis, ucis.length - l.moves.length + index + 1) : [];
}

/** Hat die Partie oder Linie irgendwo eine Variante, als eigene Linie oder im Kommentar? */
export function hasVariants(lines: readonly ReadingLine[], by: CommentSplitter): boolean {
  return lines.length > 1 || [-1, ...(lines[0]?.moves.keys() ?? [])].some(i => splitAt(lines, by, 0, i).some(p => p.move));
}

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
  /** Wo dieser Kommentar steht. */
  private readonly place = signal<Place | null>(null);
  /** Zugfolge im Kommentar, in der man steht. */
  private readonly inComment = computed(() => { const p = this.part(); return p ? commentLines(this.parts()).find(l => l.includes(p)) ?? null : null; });

  /** Selbst ausprobierte Züge, siehe {@link explore}. */
  private readonly ownParts = signal<readonly CommentPart[] | null>(null);
  readonly own = computed(() => this.parts() === this.ownParts() ? this.inComment() : null);

  /** Weitere Kommentare vor dem ersten Zug, die außerhalb des Lesetextes stehen; ihre Varianten kommen dort zuerst. */
  readonly lead = signal<readonly (readonly CommentPart[])[]>([]);
  /** Man steht nicht in der Hauptlinie. */
  readonly away = computed(() => !!this.preview() || this.lineId() !== 0);

  readonly line = computed(() => this.lines()[this.lineId()] ?? EMPTY);
  readonly move = computed(() => this.line().moves[this.index()] ?? null);
  readonly atStart = computed(() => this.lineId() === 0 && this.index() < 0);
  readonly atEnd = computed(() => this.inComment() ? this.inComment()!.at(-1) === this.part() : this.index() >= this.line().moves.length - 1);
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

  /** Stellung der Hauptlinie, egal wo man in einer Variante steht. */
  readonly mainPosition = computed<ReadingPosition>(() => {
    const main = this.lines()[0], m = main.moves[this.mainIndex()];
    return m ? { fen: m.fen, lastMove: m.from ? [m.from, m.to] : undefined, arrows: m.arrows } : { fen: main.startFen, arrows: main.introArrows };
  });

  private split: { lines: readonly ReadingLine[]; by: CommentSplitter; parts: Map<string, readonly CommentPart[]> } | null = null;
  /** Der Kommentar hinter einem Zug, zerlegt; dieselbe Stelle liefert dieselben Stücke. */
  partsAt(by: CommentSplitter, line: number, index: number): readonly CommentPart[] {
    const lines = this.lines(), key = `${line}:${index}`;
    if (this.split?.lines !== lines || this.split.by !== by) this.split = { lines, by, parts: new Map() };
    let parts = this.split.parts.get(key);
    if (!parts) this.split.parts.set(key, parts = splitAt(lines, by, line, index));
    return parts;
  }

  load(lines: readonly ReadingLine[], index = -1, lead: readonly (readonly CommentPart[])[] = []): void {
    this.lead.set(lead);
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
  show(part: CommentPart, at?: { parts: readonly CommentPart[]; index: number; line?: number }): void {
    if (!part.fen || !part.from || !part.to) return;
    this.preview.set({ fen: part.fen, lastMove: [part.from, part.to], arrows: part.arrows ?? [] });
    this.part.set(part);
    this.parts.set(at?.parts ?? []);
    this.place.set(at ? { line: at.line ?? this.lineId(), index: at.index } : null);
  }

  /** Züge ab der gezeigten Stellung ausprobieren, z. B. aus der Engine-Linie; sie schließen an die Variante an, in der man steht. */
  explore(sans: readonly string[]): void {
    const line = this.inComment() ?? [], before = line.slice(0, line.indexOf(this.part()!) + 1), added: CommentPart[] = [];
    try {
      const chess = new Chess(this.position().fen);
      for (const san of sans) {
        const number = chess.moveNumber(), white = chess.turn() === 'w', m = chess.move(san), first = !before.length && !added.length;
        added.push({ move: white ? `${number}.${m.san}` : first ? `${number}…${m.san}` : m.san, fen: chess.fen(), from: m.from, to: m.to });
      }
    } catch { return; }   // die Züge gehören noch zur vorigen Stellung
    if (!added.length) return;
    // Dieselben Züge noch einmal: was dahinter schon stand, bleibt.
    const known = line.slice(before.length, before.length + added.length);
    if (known.length === added.length && known.every((p, i) => p.fen === added[i].fen)) { this.pick(known.at(-1)!); return; }
    const parts = [...before, ...added], place = (before.length ? this.place() : null) ?? { line: this.lineId(), index: this.index() };
    this.ownParts.set(parts);
    this.show(parts.at(-1)!, { parts, ...place });
  }

  /** Zu einem Zug derselben Zugfolge. */
  pick(part: CommentPart): void { if (this.inComment()?.includes(part)) this.showPart(part); }

  next(): void {
    if (this.inComment()) this.stepComment(1);
    else this.goTo(this.lineId(), this.index() + 1);
  }
  previous(): void {
    if (this.inComment()) this.stepComment(-1);
    else if (this.lineId() !== 0 && this.index() <= 0) this.leave();
    else this.goTo(this.lineId(), this.index() - 1);
  }
  /** Anfang der Linie; steht man dort schon, der Anfang der Partie. */
  first(): void {
    const comment = this.inComment();
    if (comment && comment[0] !== this.part()) this.showPart(comment[0]);
    else if (this.lineId() !== 0 && this.index() > 0) this.goTo(this.lineId(), 0);
    else this.goTo(0, -1);
  }
  last(): void {
    const comment = this.inComment();
    if (comment) this.showPart(comment.at(-1)!); else this.goTo(this.lineId(), this.line().moves.length - 1);
  }

  /** Durch die Züge im Kommentar; vor dem ersten geht es zurück in die Linie, am Ende bleibt man stehen. */
  private stepComment(by: number): void {
    const line = this.inComment()!, at = line.indexOf(this.part()!) + by;
    if (at < 0) this.out(); else if (line[at]) this.showPart(line[at]);
  }
  private showPart(part: CommentPart): void { this.show(part, { parts: this.parts(), ...this.place()! }); }

  /** Aus dem Kommentar bzw. der Variante zurück. */
  out(): boolean {
    if (this.preview()) this.goTo(this.lineId(), this.index());
    else if (this.lineId()) this.leave();
    else return false;
    return true;
  }

  private variantsAt(by: CommentSplitter, { line, index }: Place): Variant[] {
    const l = this.lines()[line], texts = [...(line === 0 && index < 0 ? this.lead() : []), this.partsAt(by, line, index)];
    return [...texts.flatMap(parts => commentLines(parts).map(moves => ({ moves, parts }))), ...(index < 0 ? l.loose : l.moves[index]?.alternatives ?? []).map(id => ({ id }))];
  }

  /** Die Variante, in der man steht, unter ihren Geschwistern; `at` -1 = in keiner. */
  private variant(by: CommentSplitter): { place: Place; all: Variant[]; at: number } {
    const comment = this.inComment(), at = this.place(), { parent, at: replaced } = this.line();
    if (comment && at) { const all = this.variantsAt(by, at); return { place: at, all, at: all.findIndex(v => 'moves' in v && v.moves === comment) }; }
    if (parent === null) { const place = { line: 0, index: this.index() }; return { place, all: this.variantsAt(by, place), at: -1 }; }
    const place = { line: parent, index: this.lines()[parent].loose.includes(this.lineId()) ? -1 : replaced }, all = this.variantsAt(by, place);
    return { place, all, at: all.findIndex(v => 'id' in v && v.id === this.lineId()) };
  }

  private enter(place: Place, v: Variant | undefined): boolean {
    if (!v) return false;
    if ('id' in v) { this.open(v.id); return true; }
    if (this.lineId() !== place.line && this.line().parent === place.line) this.goTo(place.line, place.index);
    this.show(v.moves[0], { parts: v.parts, ...place });
    return true;
  }

  /** ↓: in die erste Variante des Zugs, sonst zur nächsten; ↑: zur vorigen, vor der ersten zurück in die Linie. */
  down(by: CommentSplitter): boolean {
    if (!this.inComment() && this.lineId()) {
      const place = { line: this.lineId(), index: this.index() };
      if (this.enter(place, this.variantsAt(by, place)[0])) return true;
    }
    const { place, all, at } = this.variant(by);
    return this.enter(place, all[at + 1]);
  }
  /** Führt ↓ von hier irgendwohin? */
  canDown(by: CommentSplitter): boolean {
    if (!this.inComment() && this.lineId() && this.variantsAt(by, { line: this.lineId(), index: this.index() }).length) return true;
    const { all, at } = this.variant(by);
    return !!all[at + 1];
  }
  up(by: CommentSplitter): boolean {
    const { place, all, at } = this.variant(by);
    return at > 0 ? this.enter(place, all[at - 1]) : this.out();
  }

  /** Für das zweite Brett. */
  variation(by: CommentSplitter): VariationView {
    const { place, all, at } = this.variant(by), away = this.away(), first = all[0], m = away ? this.move() : this.lines()[0].moves[place.index];
    const main = this.lines()[0], idle = away || !first ? null : 'id' in first ? this.lines()[first.id].startFen
      : startOf(first.moves, [main.startFen, ...main.moves.map(x => x.fen)]) ?? this.position().fen;
    return { position: away ? this.position() : null, idle, count: all.length, n: at + 1, move: this.part()?.move ?? (this.preview() || !m ? '' : moveLabel(m)), atEnd: this.atEnd(), own: this.own(), part: this.part() };
  }
}
