import { ParsedGame, parsePgnText } from '../../../shared/pgn-viewer/pgn-parser';
import { lineKeyOf } from '../repertoire-trainer-queue.util';
import { forkComments, forkFacts, forkReplies, readingFrom } from './fork-reading';
import { DecisionScope, NO_DECISIONS, RepertoireDecisions, forkSuperseded, namedAlternative, repertoireForks } from './repertoire-decisions';

const game = (white: string, moves: string, black = 'Offen') => `[Event "T"]\n[White "${white}"]\n[Black "${black}"]\n\n${moves} *\n`;
const parse = (...games: string[]) => parsePgnText(games.join('\n'));
const w = () => 'w' as const;
const by = (lines: ParsedGame[], name: string) => lines.find(l => l.headers['White'].startsWith(name))!;

const LINES = parse(
  game('Haupt', '1. e4 e5 2. Nf3 {gut} Nc6 3. Nc3 Nf6 4. Bb5'),
  game('Philidor', '1. e4 e5 2. Nf3 {sehr gut} d6 3. d4'),
  game('Wien Nc6 [Alternative 2.Nc3 #1]', '1. e4 e5 2. Nc3 Nc6 3. Nf3 Nf6 4. d4'),
  game('Wien Bc5 [Alternative 2.Nc3 #2]', '1. e4 e5 2. Nc3 Bc5 3. f4 d6 4. Nf3'),
  game('Wien d6 [Alternative 2.Nc3 #3]', '1. e4 e5 2. Nc3 d6 3. Nf3 f5 4. d4'),
  game('Ende [Alternative 2.Nc3 #4]', '1. e4 e5 2. Nc3 Be7 3. Nf3'),
);
const FORKS = repertoireForks(LINES, w), ROOT = FORKS[0];
const scope = (d: Partial<RepertoireDecisions>, lines = FORKS) => new DecisionScope(lines, w, { ...NO_DECISIONS, ...d });
const starts = (s: DecisionScope) => LINES.map(l => s.startOf(l));

describe('Entscheidungen zwischen eigenen Zügen', () => {
  it('findet nur eigene Gabelungen, auch über Zugumstellung', () => {
    expect(FORKS.map(f => f.options.map(o => `${o.san} ${o.lines.length}`))).toEqual([['Nf3 2', 'Nc3 4'], ['Bb5 1', 'd4 1']]);
    expect(repertoireForks(LINES, () => 'b').length).withContext('für Schwarz: 2…Nc6 oder 2…d6').toBeGreaterThan(0);
  });

  it('empfohlen ist der Zug, der nicht „Alternative“ heißt; genau mit Zugnummer', () => {
    expect(ROOT.recommended).toEqual({ move: 'g1f3', why: 'title' });
    expect(FORKS[1].recommended).withContext('kein Titel nennt 4.Bb5 oder 4.d4').toBeNull();
    const [l] = parse(game('QGD 1.Nf3 Alternative [Alternative 3.Bg2+]', '1. Nf3 d5 2. g3 c5 3. Bg2'));
    expect([0, 2, 4].map(ply => namedAlternative({ line: l, ply }))).toEqual([true, false, true]);
  });

  it('sonst der einzige Zug aus dem Quickstarter', () => {
    const lines = parse(game('a', '1. e4 e5', 'Quickstarter'), game('b', '1. d4 d5', 'Rest'), game('c', '1. e4 c5', 'Rest'));
    expect(repertoireForks(lines, w)[0].recommended).toEqual({ move: 'e2e4', why: 'quick' });
  });

  it('ohne Wahl bleibt alles, auch mit „alle lernen“', () => {
    expect(starts(scope({}))).toEqual([0, 0, 0, 0, 0, 0]);
    expect(starts(scope({ choices: { [ROOT.key]: '' } }))).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('ruht, wenn es nur über den abgewählten Zug geht; sonst Beginn an der gemeinsamen Stellung', () => {
    const s = scope({ choices: { [ROOT.key]: 'g1f3' } });
    // Kurs zeigt es · 3.f4 lässt sich nicht tauschen · Tausch ohne Vorbild im Kurs · danach kein eigener Zug mehr
    expect(starts(s)).toEqual([0, 0, 5, null, 5, null]);
    expect(LINES[4].fens[5]).toContain('2N2N2');
  });

  it('eine spätere Gabelung zählt nach dem späteren Beginn weiter', () => {
    expect(scope({ choices: { [ROOT.key]: 'g1f3', [FORKS[1].key]: 'f1b5' } }).startOf(by(LINES, 'Wien Nc6'))).toBeNull();
  });

  it('eine unbekannte Wahl (Zug nicht mehr im Repertoire) ändert nichts; Ausnahmen je Linie gehen vor', () => {
    expect(starts(scope({ choices: { [ROOT.key]: 'a2a3' } }))).toEqual([0, 0, 0, 0, 0, 0]);
    const lines = { [lineKeyOf(LINES[3])]: true, [lineKeyOf(LINES[2])]: false };
    expect(starts(scope({ choices: { [ROOT.key]: 'g1f3' }, lines }))).toEqual([0, 0, null, 0, 5, null]);
  });

  it('erledigt ist eine Stellung, wenn nur noch ein Zug Linien hat', () => {
    const lines = parse(game('a', '1. e4 e5 2. Nf3 Nc6'), game('b', '1. d4 d5 2. c4 e6'), game('c', '1. d4 d5 2. Bf4 e6')), forks = repertoireForks(lines, w);
    const queen = forks.find(f => f.options.some(o => o.san === 'c4'))!, first = forks.find(f => f !== queen)!;
    expect(forkSuperseded(queen, scope({}, forks))).toBeFalse();
    expect(forkSuperseded(queen, scope({ choices: { [first.key]: 'e2e4' } }, forks))).toBeTrue();
  });

  it('Vergleich: Antworten, Kommentare je einmal, Zahlen, Lesen ab dem Zug', () => {
    const [nf3, nc3] = ROOT.options;
    expect(forkReplies(nc3).map(r => r.san)).toEqual(['Nc6', 'Bc5', 'd6', 'Be7']);
    expect(forkComments(nf3).map(c => c.map(p => p.text).join(''))).toEqual(['sehr gut', 'gut']);
    expect(forkFacts(nf3, true, l => l === LINES[0])).toEqual({ lines: 2, learned: 1, moves: 3, queens: 0, long: 0 });
    const [line] = parse(game('v', '1. e4 {eins} e5 (1... c5 2. Nf3) 2. Nf3 {zwei} Nc6'));
    const [main, side] = readingFrom(line, game('v', '1. e4 {eins} e5 (1... c5 2. Nf3) 2. Nf3 {zwei} Nc6'), 1);
    expect(main.moves.map(m => [m.san, m.number, m.comment])).toEqual([['e5', 1, ''], ['Nf3', 2, 'zwei'], ['Nc6', 2, '']]);
    expect([side.parent, side.at, side.moves.map(m => m.san)]).toEqual([0, 0, ['c5', 'Nf3']]);
  });
});
