import type { ExplorerPosition } from '../repertoire-explorer.service';
import {
  DEFAULT_SCOPE, MAX_STEPS, isSelected, movesParam, parseScope, pruneScope, replayMoves, requestKey, scopeForSelection, sortByEvaluation, sortByPopularity,
  missingDatabaseMoves, addWriteColor, removeWriteColor, writesColor, displacedMoves,
} from './merged-tree.util';

describe('merged-tree.util', () => {
  const sans = (raw: string | null) => replayMoves(raw).map(s => s.san);

  it('replayMoves spielt den Pfad nach und nennt Stellung und Felder', () => {
    const steps = replayMoves('e4,c5,Nf3');
    expect(steps.map(s => s.san)).toEqual(['e4', 'c5', 'Nf3']);
    expect(steps[2].fen).toContain('rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b');
    expect([steps[2].from, steps[2].to]).toEqual(['g1', 'f3']);
  });

  it('replayMoves hört beim ersten ungültigen Zug auf und behält die davor', () => {
    expect(sans('e4,e5,Qh8,Nf3')).toEqual(['e4', 'e5']);
    expect(sans('quatsch')).toEqual([]);
    expect(sans('e4,--,d4')).withContext('Nullzug').toEqual(['e4']);
    expect(sans('')).toEqual([]);
    expect(sans(null)).toEqual([]);
  });

  it('replayMoves lässt Schach-, Matt- und Umwandlungszeichen weg, der Pfad bleibt spielbar', () => {
    const mate = replayMoves('f3,e5,g4,Qh4#');
    expect(movesParam(mate.map(s => s.san))).toBe('f3,e5,g4,Qh4');
    const promo = replayMoves('h4,g5,hxg5,h6,gxh6,Nf6,h7,Ng8,hxg8=Q');
    expect(sans(movesParam(promo.map(s => s.san)))).toEqual(promo.map(s => s.san));
    expect(promo.length).toBe(9);
  });

  it('replayMoves begrenzt fremde Eingaben', () => {
    const endless = Array.from({ length: MAX_STEPS }, () => 'Nf3,Nf6,Ng1,Ng8').join(',');
    expect(replayMoves(endless).length).toBe(MAX_STEPS);
  });

  it('parseScope nimmt Brauchbares und ersetzt den Rest je Feld', () => {
    expect(parseScope({ color: 'b', include: [3], exclude: [1, 2] })).toEqual({ color: 'b', include: [3], exclude: [1, 2] });
    expect(parseScope({ color: 'x', include: 'nein', exclude: [1, '2', null] })).toEqual({ color: 'w', include: [], exclude: [1] });
    expect(parseScope(null)).toEqual(DEFAULT_SCOPE);
  });

  const own = { id: 1, shared: false, prep: false }, shared = { id: 2, shared: true, prep: false }, prep = { id: 3, shared: false, prep: true };
  const all = [own, shared, prep];

  it('von selbst dabei sind eigene Repertoires, geteilte und Vorbereitungen nicht', () => {
    expect(all.map(r => isSelected(r, DEFAULT_SCOPE))).toEqual([true, false, false]);
  });

  it('scopeForSelection speichert nur Abweichungen und passt zu isSelected', () => {
    expect(scopeForSelection(all, new Set([1]), 'w')).toEqual({ color: 'w', include: [], exclude: [] });
    const scope = scopeForSelection(all, new Set([2, 3]), 'b');
    expect(scope).toEqual({ color: 'b', include: [2, 3], exclude: [1] });
    expect(all.map(r => isSelected(r, scope))).toEqual([false, true, true]);
  });

  it('pruneScope wirft unbekannte Ids weg', () => {
    expect(pruneScope({ color: 'w', include: [2, 99], exclude: [1, 98] }, all)).toEqual({ color: 'w', include: [2], exclude: [1] });
  });

  it('sortByPopularity: meiste Partien zuerst, Schachzeichen egal, ohne Partien am Ende in alter Reihenfolge', () => {
    const moves = ['a3', 'Bb5+', 'h3', 'e4'].map(san => ({ san }));
    const pop = { moves: [{ san: 'e4', games: 5 }, { san: 'Bb5', games: 9 }] } as unknown as ExplorerPosition;
    expect(sortByPopularity(moves, pop).map(m => m.san)).toEqual(['Bb5+', 'e4', 'a3', 'h3']);
    expect(sortByPopularity(moves, null)).toBe(moves);
  });

  it('sortByEvaluation: das Beste für die Seite am Zug zuerst, schnelleres Matt vor langsamerem, ohne Wert am Ende', () => {
    const moves = ['a3', 'b3', 'Bb5+', 'h3', 'g4', 'e4', 'd4'].map(san => ({ san }));
    const values = new Map([['Bb5', { cp: 135 }], ['g4', { mate: -2 }], ['e4', { mate: 5 }], ['d4', { mate: 2 }], ['h3', { cp: -40 }], ['b3', null]]);
    expect(sortByEvaluation(moves, values, true).map(m => m.san)).toEqual(['d4', 'e4', 'Bb5+', 'h3', 'g4', 'a3', 'b3']);
    expect(sortByEvaluation(moves, values, false).map(m => m.san)).toEqual(['g4', 'h3', 'Bb5+', 'e4', 'd4', 'a3', 'b3']);
    expect(sortByEvaluation(moves, null, true)).toBe(moves);
    const mating = [{ san: 'd4' }, { san: 'a3' }, { san: 'Qh7#' }];
    expect(sortByEvaluation(mating, values, true).map(m => m.san)).withContext('Mattzug ohne Wert steht oben').toEqual(['Qh7#', 'd4', 'a3']);
    expect(sortByEvaluation(mating, values, false)[0].san).toBe('Qh7#');
  });

  it('missingDatabaseMoves: ab dem Grenzwert, ohne bekannte Züge, häufigste zuerst', () => {
    const pop = { total: 200, moves: [['Nf3', 2], ['Bb5', 90], ['h3', 1], ['O-O', 100]].map(([san, games]) => ({ san, games })) } as unknown as ExplorerPosition;
    expect(missingDatabaseMoves([{ san: 'Bb5+' }], pop, 1)).toEqual(['O-O', 'Nf3']);
    expect(missingDatabaseMoves([], { ...pop, total: 0 }, 1)).toEqual([]);
    expect(missingDatabaseMoves([], null, 1)).toEqual([]);
  });

  it('requestKey hängt an e.p.-Feld, Farbe und Auswahl, nicht an Zugzählern und Reihenfolge', () => {
    const fen = 'rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3';
    const key = requestKey(fen, { color: 'w', include: [2, 1], exclude: [] });
    expect(requestKey(fen.replace('0 3', '5 9'), { color: 'w', include: [1, 2], exclude: [] })).toBe(key);
    expect(requestKey(fen.replace('d6', '-'), { color: 'w', include: [1, 2], exclude: [] })).not.toBe(key);
    expect(requestKey(fen, { color: 'b', include: [1, 2], exclude: [] })).not.toBe(key);
    expect(requestKey(fen, { color: 'w', include: [], exclude: [1, 2] })).not.toBe(key);
  });
});

describe('Schreibziel je Farbe', () => {
  it('dazunehmen behält die andere Farbe, abgeben lässt sie stehen', () => {
    expect(addWriteColor(undefined, 'w')).toBe('w');
    expect(addWriteColor('b', 'w')).toBe('both');
    expect(addWriteColor('w', 'w')).toBe('w');
    expect(addWriteColor('both', 'b')).toBe('both');
    expect(removeWriteColor('both', 'w')).toBe('b');
    expect(removeWriteColor('w', 'w')).toBe('none');
    expect(writesColor('both', 'b')).toBeTrue();
    expect(writesColor('w', 'b')).toBeFalse();
    expect(writesColor('none', 'w')).toBeFalse();
  });

  it('displacedMoves: nur an der eigenen Stellung und nur neben einem eigenen Zug sind die anderen Alternativen', () => {
    const white = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const black = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const moves = [{ san: 'e4', own: false }, { san: 'd4', own: true }, { san: 'c4', own: false }];
    expect(displacedMoves(moves, 'w', white).map(m => m.san)).toEqual(['e4', 'c4']);
    expect(displacedMoves(moves, 'b', black).map(m => m.san)).toEqual(['e4', 'c4']);
    expect(displacedMoves(moves, 'b', white)).withContext('Gegnerzüge nie').toEqual([]);
    expect(displacedMoves(moves, 'w', black)).withContext('Gegnerzüge nie').toEqual([]);
    expect(displacedMoves(moves.map(m => ({ ...m, own: false })), 'w', white)).withContext('ohne eigenen Zug').toEqual([]);
    expect(displacedMoves([], 'w', white)).toEqual([]);
  });
});
