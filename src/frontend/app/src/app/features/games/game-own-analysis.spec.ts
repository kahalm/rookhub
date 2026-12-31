import { mainline, parsePgnTree } from '../analysis/analysis-tree';
import { PgnVariationItem, PgnVariationMove } from '../../shared/pgn-viewer/pgn-variations';
import { ownAnalysisView } from './game-own-analysis';

const show = (lines: PgnVariationItem[][] | undefined): string[] => (lines ?? []).map(l => l.map(i =>
  i.kind === 'move' ? i.label : i.kind === 'comment' ? `{${i.text}}` : `(${show(i.lines).join(' | ')})`).join(' '));
const ucis = (pgn: string) => mainline(parsePgnTree(pgn)!.root).map(n => n.uci);
const view = (analysis: string, game: string, comments = {}) => ownAnalysisView(parsePgnTree(analysis)!.root, ucis(game), comments);
const move = (lines: PgnVariationItem[][], san: string): PgnVariationMove => {
  const all = (ls: PgnVariationItem[][]): PgnVariationItem[] => ls.flatMap(l => l.flatMap(i => i.kind === 'variations' ? all(i.lines) : [i]));
  return all(lines).find((i): i is PgnVariationMove => i.kind === 'move' && i.san === san)!;
};

describe('ownAnalysisView', () => {
  const GAME = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 *';
  const FULL = '{Vorab.} 1. e4 e5 2. Nf3 Nc6 3. Bc4 $1 {Zielt auf f7.} (3. Bb5 a6 {Hauptvariante} 4. Ba4 (4. Bxc6 dxc6) 4... Nf6 $14) 3... Nf6 4. d3 (4. Ng5 $5 d5) *';

  it('zeigt Varianten mit Untervarianten, Symbolen und Kommentaren am Zug, zu dem sie gehören', () => {
    const v = view(FULL, GAME, { 4: 'Zielt auf f7. 3. Bb5 a6', 1: 'Aus der Partie' });
    expect(Object.keys(v.variations)).toEqual(['4', '6']);
    expect(show(v.variations[4])).toEqual(['3.Bb5 a6 {Hauptvariante} 4.Ba4 (4.Bxc6 dxc6) 4...Nf6 ⩲']);
    expect(show(v.variations[6])).toEqual(['4.Ng5!? d5']);
    expect(v.comments).toEqual({ [-1]: 'Vorab.', 1: 'Aus der Partie', 4: 'Zielt auf f7.' });
    expect(v.notes).toEqual({ 4: '!' });
  });

  it('kennt zu jedem Variantenzug den Abzweig und die Züge bis dorthin und danach', () => {
    const v = view(FULL, GAME);
    const l = v.lineOf(move(v.variations[4], 'dxc6'))!;
    expect(l.index).toBe(3);
    expect(l.moves.map(m => m.san)).toEqual(['Bb5', 'a6', 'Bxc6', 'dxc6']);
    expect(l.at).toBe(4);
    const start = v.lineOf(move(v.variations[4], 'a6'))!;
    expect(start.moves.slice(start.at).map(m => m.san)).toEqual(['Ba4', 'Nf6']);
    expect(v.itemOf(start.moves[1])).toBe(move(v.variations[4], 'a6'));
    expect(v.itemOf(undefined)).toBeNull();
  });

  it('bleibt bei der gespielten Partie, wenn die Analyse eine andere Hauptvariante hat', () => {
    expect(show(view('1. d4 (1. e4 e5) 1... d5 *', '1. e4 e5 *').variations[0])).toEqual(['1.d4 d5']);
  });

  it('hängt Züge nach dem Partieende unter den letzten Zug', () => {
    const v = view('1. e4 e5 (1... c5) 2. Nf3 (2. f4) *', '1. e4 e5 *');
    expect(show(v.variations[1])).toEqual(['1...c5', '2.Nf3', '2.f4']);
    expect(v.lineOf(move(v.variations[1], 'f4'))!.index).toBe(1);
  });

  it('verliert nichts, wenn der Partiezug in der Analyse gelöscht wurde', () => {
    expect(show(view('1. e4 c5 *', '1. e4 e5 2. Nf3 *').variations[0])).toEqual(['1...c5']);
  });
});
