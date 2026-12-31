import { parsePgnText } from '../../../shared/pgn-viewer/pgn-parser';
import { NO_DECISIONS, positionKey } from '../decisions/repertoire-decisions';
import { TakeContent, choiceFor, departure } from './take-moves';
import { withTaken } from './taken-line';
import { isOwnLine } from '../../../shared/own-line-tag';

const game = (moves: string, black = 'Offen') => `[Event "T"]\n[White "L"]\n[Black "${black}"]\n\n${moves} *\n`;
const content = (choices: Record<string, string> = {}, ...games: string[]): TakeContent =>
  ({ lines: parsePgnText(games.join('\n')), colorOf: () => 'w', decisions: { ...NO_DECISIONS, choices } });
const ITALIAN = game('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5'), VIENNA = game('1. e4 e5 2. Nc3 Nf6');
const KEY = positionKey(content({}, ITALIAN).lines[0].fens[4], 'w');

describe('Züge übernehmen', () => {
  it('fragt nur, wenn ein eigener neuer Zug neben einem eigenen steht', () => {
    const c = content({}, ITALIAN);
    const own = departure(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'], 'w', c);
    expect([own.ply, own.fork?.key, own.fork?.move, own.fork?.others]).toEqual([4, KEY, 'f1b5', [{ move: 'f1c4', san: 'Bc4' }]]);
    expect(departure(['e4', 'c5', 'Nf3'], 'w', c)).withContext('der Gegner weicht ab').toEqual({ ply: 1, fork: null });
    expect(departure(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O'], 'w', c)).withContext('verlängert').toEqual({ ply: 6, fork: null });
    expect(departure(['e4', 'e5', 'Nf3'], 'w', c)).withContext('steht schon da').toEqual({ ply: 3, fork: null });
  });

  it('andere Farbe zählt nicht, Zugumstellungen schon', () => {
    expect(departure(['e4', 'e5'], 'b', content({}, ITALIAN)).ply).toBe(0);
    expect(departure(['Nf3', 'Nc6', 'e4', 'e5', 'Bb5'], 'w', content({}, ITALIAN)).ply).toBe(0);
    expect(departure(['e4', 'Nc6', 'Nf3', 'e5', 'Bb5'], 'w', content({}, ITALIAN, game('1. e4 Nc6 2. Nf3 e5'))).fork?.others.map(o => o.san)).toEqual(['Bc4']);
  });

  it('Alternative behält das Bisherige, beide lernen nimmt dazu, künftig wählt den neuen', () => {
    const fork = (choice?: string) => ({ key: 'k', move: 'c', ply: 4, others: [{ move: 'a', san: 'A' }, { move: 'b', san: 'B' }], choice });
    expect([choiceFor('alternative', fork()), choiceFor('both', fork()), choiceFor('play', fork())]).toEqual(['a b', '', 'c']);
    expect([choiceFor('alternative', fork('a')), choiceFor('both', fork('a')), choiceFor('play', fork('a'))]).toEqual(['a', 'a c', 'c']);
  });

  it('die übernommene Linie steht im Kapitel der gelesenen und gilt als eigene', () => {
    const { lines } = content({}, ITALIAN, VIENNA), all = withTaken(lines, lines[0], ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    expect([all.length, all[2].headers['Black'], all[2].moves.at(-1)?.san, isOwnLine(all[2]), isOwnLine(all[0])]).toEqual([3, 'Offen', 'Bb5', true, false]);
  });
});
