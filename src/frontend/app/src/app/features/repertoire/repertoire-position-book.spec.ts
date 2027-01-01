import { parsePgnText, ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { MoveAnswer, PositionBook, packPositions } from './repertoire-position-book';
import { lineKeyOf } from './repertoire-trainer-queue.util';
import { DEFAULT_SR_LEVELS, hoursOfLevel } from './repertoire-sr.util';
import type { LineStateDto, PositionStateDto } from './repertoire-training.service';

const NOW = Date.parse('2026-10-25T10:00:00Z');
const DAY = 86_400_000;
const iso = (days: number) => new Date(NOW + days * DAY).toISOString();
const [NF3, SHORT, SICILIAN] = parsePgnText(['1. e4 e5 2. Nf3 Nc6 3. Bb5', '1. e4 e5 2. Nf3', '1. e4 c5 2. Nc3']
  .map((m, i) => `[Event "R"]\n[White "L${i}"]\n[Black "K"]\n\n${m} *\n`).join('\n'));

const card = (line: ParsedGame, level: number, days: number, extra: Partial<LineStateDto> = {}): LineStateDto => ({
  lineKey: lineKeyOf(line), level, reps: 1, lapses: 0, dueAt: iso(days), lastReviewedAt: null, inPool: true, paused: false, ...extra,
});
/** Stand des eigenen Zugs am Halbzug `ply`, wie der Server ihn liefert (FEN aus drei Teilen). */
const at = (line: ParsedGame, ply: number, level: number, days: number): PositionStateDto => {
  const m = line.moves[ply];
  return { fen: line.fens[ply].split(' ').slice(0, 3).join(' '), move: m.from + m.to, level, dueAt: iso(days) };
};

function book(positions: PositionStateDto[], cards: LineStateDto[] = [], startOf: (l: ParsedGame) => number = () => 0) {
  const map = new Map(cards.map(c => [c.lineKey, c]));
  const b = new PositionBook(packPositions(positions), () => map);
  b.setLines([NF3, SHORT, SICILIAN], lineKeyOf, () => 'w', startOf);
  return b;
}
const review = (b: PositionBook, line: ParsedGame, answers: [number, MoveAnswer][]) =>
  b.review(lineKeyOf(line), line, new Map(answers), DEFAULT_SR_LEVELS, NOW).map(r => r.result);

describe('PositionBook (Lernstand je Stellung, #7)', () => {
  it('eine Linie steht so weit wie ihre schwächste Stellung und ist mit der frühesten fällig', () => {
    const s = book([at(NF3, 0, 6, 9), at(NF3, 2, 4, 2), at(NF3, 4, 5, -1)]).lineState(lineKeyOf(NF3))!;
    expect([s.level, s.dueAt, s.inPool]).toEqual([4, iso(-1), true]);
  });

  it('kennt der Nutzer jeden eigenen Zug, ist die Linie gelernt, auch ohne eigenen Stand; fehlt einer, nicht', () => {
    const b = book([at(NF3, 0, 6, 9), at(NF3, 2, 4, 2)]);
    expect(b.lineState(lineKeyOf(SHORT))?.inPool).toBeTrue();
    expect(b.lineState(lineKeyOf(NF3))).toBeUndefined();
    expect(b.uncounted()).toEqual([lineKeyOf(SHORT)]);
    expect([b.knows(NF3, 2), b.knows(NF3, 4)]).toEqual([true, false]);
  });

  it('eine Stellung ohne eigenen Stand hat den besten der gelernten Linien', () => {
    const b = book([], [card(NF3, 2, -1), card(SICILIAN, 7, 20)]);
    expect(b.lineState(lineKeyOf(NF3))!.level).toBe(2);
    expect([...b.duePlies(lineKeyOf(NF3), NOW)]).toEqual([2, 4]);   // 1. e4 kennt er aus der anderen Linie besser
    expect(b.uncounted()).toEqual([]);
  });

  it('Pause bleibt bei der Linie', () => {
    const paused = card(SHORT, 1, -1, { paused: true });
    const b = book([at(NF3, 0, 6, 9), at(NF3, 2, 4, 2)], [paused]);
    expect(b.lineState(lineKeyOf(SHORT))!.paused).toBeTrue();
    expect(b.uncounted()).toEqual([]);
  });

  it('ein Fehler setzt nur seine Stellung zurück, eine fällige rückt vor, eine nicht fällige bleibt', () => {
    const b = book([at(NF3, 0, 6, 9), at(NF3, 2, 4, -1), at(NF3, 4, 5, -1)]);
    expect(review(b, NF3, [[0, 'correct'], [2, 'wrong'], [4, 'correct']])).toEqual(['keep', 'wrong', 'correct']);
    const levels = Object.values(b.pack()).map(([level]) => level).sort();
    expect(levels).toEqual([1, 6, 6]);
    expect(b.lineState(lineKeyOf(NF3))!.dueAt).toBe(new Date(NOW + hoursOfLevel(DEFAULT_SR_LEVELS[0]) * 3_600_000).toISOString());
  });

  it('mit Tipp bleibt die Stufe; nicht abgefragte Züge bekommen den Stand, den sie hatten', () => {
    const b = book([], [card(NF3, 3, -1)]);
    expect(review(b, NF3, [[2, 'hinted']])).toEqual(['keep', 'hinted', 'keep']);
    expect(Object.values(b.pack()).map(([level]) => level)).toEqual([3, 3, 3]);
    expect([...b.duePlies(lineKeyOf(NF3), NOW)]).toEqual([0, 4]);
  });

  it('nach einer Linie ist die gemeinsame Stellung auch in der anderen erledigt', () => {
    const b = book([at(NF3, 0, 2, -1), at(NF3, 2, 2, -1), at(SICILIAN, 2, 5, 9)]);
    review(b, NF3, [[0, 'correct'], [2, 'correct']]);
    expect(b.duePlies(lineKeyOf(SICILIAN), NOW).size).toBe(0);
  });

  it('was vor dem Beginn der Linie steht, zählt nicht', () => {
    const b = book([at(NF3, 2, 4, 2)], [], () => 2);
    expect(b.lineState(lineKeyOf(SHORT))?.level).toBe(4);
  });
});
