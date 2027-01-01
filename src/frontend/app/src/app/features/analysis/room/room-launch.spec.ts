import { registerFormatLocaleData } from '../../../core/locale-data';
import { mainline } from '../analysis-tree';
import { uciPath } from './analysis-room-state';
import { gameRoomTitle, joinRoomTitle, pgnDateText, pgnHeaders, pgnRoomTitle, seedFromLaunch } from './room-launch';

const round = (r: string) => `Runde ${r}`;
const PGN = `[Event "Bundesliga"]
[White "Anna"]
[Black "Ben"]
[Date "2026.12.05"]
[Round "3"]

1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6 *`;

describe('room-launch (1.103.0)', () => {
  beforeAll(() => registerFormatLocaleData());

  it('PGN: ganzer Baum samt Varianten, Stelle per ply (ohne = Ende), eigene Züge dahinter', () => {
    const s = seedFromLaunch({ title: null, pgn: PGN, ply: 1 })!;
    expect(mainline(s.root).length).toBe(4);
    expect(s.root.children[0].children.map(c => c.uci)).toEqual(['e7e5', 'c7c5']);
    expect(uciPath(s.current)).toEqual(['e2e4']);
    expect(uciPath(seedFromLaunch({ title: null, pgn: PGN })!.current).length).toBe(4);
    expect(uciPath(seedFromLaunch({ title: null, pgn: PGN, ply: 2, extraUci: ['b1c3'] })!.current)).toEqual(['e2e4', 'e7e5', 'b1c3']);
    expect(uciPath(seedFromLaunch({ title: null, pgn: PGN, path: ['e2e4', 'c7c5'] })!.current)).toEqual(['e2e4', 'c7c5']);
  });

  it('Stellung + Züge (UCI oder SAN): ganze Folge im Baum, Stelle bei ply; ungültig = null', () => {
    const s = seedFromLaunch({ title: null, fen: null, moves: ['e2e4', 'e7e5', 'g1f3'], ply: 1 })!;
    expect(mainline(s.root).length).toBe(3);
    expect(uciPath(s.current)).toEqual(['e2e4']);
    expect(uciPath(seedFromLaunch({ title: null, sanMoves: ['d4', 'd5'] })!.current)).toEqual(['d2d4', 'd7d5']);
    expect(seedFromLaunch({ title: null, fen: 'kaputt' })).toBeNull();
    expect(seedFromLaunch({ title: null, pgn: '1. Zz9' })).toBeNull();
  });

  it('Namensvorschläge: Partie „Weiß – Schwarz, Datum · Turnier, Runde“, Teile, Platzhalter fallen weg', () => {
    expect(pgnDateText('2026.12.05', 'de')).toBe('05.12.2026');
    expect(pgnDateText('2026.12.05', 'en')).withContext('Monat als Wort (DESIGN 5.13)').toBe('Dec 5, 2026');
    expect(pgnDateText('2026.12.05', 'fr')).withContext('Teilübersetzung: englisches Format').toBe('Dec 5, 2026');
    expect(pgnDateText('2026.??.??', 'de')).toBe('2026');
    expect(pgnDateText('????.??.??', 'de')).toBeNull();
    expect(pgnRoomTitle(PGN, 'de', round)).toBe('Anna – Ben, 05.12.2026 · Bundesliga, Runde 3');
    expect(gameRoomTitle({ white: 'Anna', black: '?', event: '?', round: '?' }, 'de', round)).toBe('Anna');
    expect(gameRoomTitle({}, 'de', round)).toBeNull();
    expect(pgnHeaders(PGN)['Round']).toBe('3');
    expect(joinRoomTitle('Buch', null, '', 'Diagramm 12')).toBe('Buch · Diagramm 12');
    expect(joinRoomTitle('x'.repeat(200))!.length).toBe(120);
  });
});
