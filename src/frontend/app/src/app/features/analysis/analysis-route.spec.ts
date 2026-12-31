import { analysisLoadKey, nearestMaiaElo, readAnalysisParams, startPlyFromState } from './analysis-route';
import { createRoot, mainlineAt, parsePgnTree } from './analysis-tree';

describe('readAnalysisParams', () => {
  const read = (p: Record<string, string>, valid = true) => readAnalysisParams({ get: k => p[k] ?? null }, () => valid);

  it('übernimmt gültige Werte', () => {
    const r = read({ fen: 'F', orientation: 'black', from: '/puzzles/1', engine: 'eei_a', depth: '30', lines: '5',
      moves: 'e2e4, e7e5  g1f3', pgn: '1. e4', history: '7', blind: '1', maia: '2143', game: '/club-games/236' });
    expect(r).toEqual({ fen: 'F', orientation: 'black', returnTo: '/puzzles/1', engine: 'eei_a', depth: 30, lines: 5,
      moves: ['e2e4', 'e7e5', 'g1f3'], pgn: '1. e4', historyId: 7, blind: true, maia: 2200, gamePage: '/club-games/236', clubEntry: false, clubId: null, repertoireId: null, live: null });
  });

  it('verwirft ungültige Werte', () => {
    const r = read({ fen: 'F', orientation: 'red', from: 'https://x', engine: 'a b', depth: '31', lines: '6', pgn: '  ',
      history: '0', maia: 'x', game: 'https://evil' }, false);
    expect(r).toEqual({ fen: null, orientation: null, returnTo: null, engine: null, depth: null, lines: null, moves: [],
      pgn: null, historyId: null, blind: false, maia: null, gamePage: null, clubEntry: false, clubId: null, repertoireId: null, live: null });
    expect(read({ from: '//evil' }).returnTo).toBeNull();
    expect(read({ game: '//evil' }).gamePage).toBeNull();
    expect(read({ game: '/\\evil' }).gamePage).toBeNull();
  });

  it('Maia-Stufe (0.892.0): nächste der 200er-Stufen, außerhalb geklemmt, Gleichstand nach oben', () => {
    expect(nearestMaiaElo(1800)).toBe(1800);
    expect(nearestMaiaElo(1899)).toBe(1800);
    expect(nearestMaiaElo(1900)).toBe(2000);
    expect(nearestMaiaElo(300)).toBe(600);
    expect(nearestMaiaElo(2850)).toBe(2600);
    expect(read({ maia: '0' }).maia).toBeNull();
  });

  it('?verein=1 und ?club= (aus LeagueHub); ungültiger Verein fällt weg', () => {
    const map = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
    const ok = readAnalysisParams(map({ verein: '1', club: '4' }), () => true);
    expect(ok.clubEntry).toBeTrue();
    expect(ok.clubId).toBe(4);
    expect(readAnalysisParams(map({ verein: '0', club: 'x' }), () => true)).toEqual(jasmine.objectContaining({ clubEntry: false, clubId: null }));
  });

  it('?live=: nur roundId.gameId mit je acht Buchstaben/Ziffern (1.026.0)', () => {
    expect(read({ live: 'fnmEB1kH.RD8sbYw1' }).live).toEqual({ roundId: 'fnmEB1kH', gameId: 'RD8sbYw1' });
    expect(read({ live: 'fnmEB1kH/RD8sbYw1' }).live).toBeNull();
    expect(read({ live: '../x.RD8sbYw1' }).live).toBeNull();
    expect(read({}).live).toBeNull();
    // 1.040.0: chess.com-Runde „cc~event~runde“ mit Partie-Slug
    expect(read({ live: 'cc~2026-fide-chess-world-championship~03.Sindarov_Javokhir-Gukesh_D' }).live)
      .toEqual({ roundId: 'cc~2026-fide-chess-world-championship~03', gameId: 'Sindarov_Javokhir-Gukesh_D' });
    expect(read({ live: 'cc~x/y~03.Game' }).live).toBeNull();
  });
});

describe('analysisLoadKey (1.035.3)', () => {
  const key = (p: Record<string, string>) => analysisLoadKey({ get: k => p[k] ?? null });
  it('ändert sich mit Stellung, Zügen, Partie, Verlauf und Live-Partie', () => {
    expect(key({})).not.toBe(key({ live: 'fnmEB1kH.RD8sbYw1' }));
    expect(key({ live: 'fnmEB1kH.RD8sbYw1' })).not.toBe(key({ live: 'fnmEB1kH.AAAAAAAA' }));
    for (const k of ['fen', 'moves', 'pgn', 'history']) expect(key({})).not.toBe(key({ [k]: 'x' }));
  });
  it('bleibt bei „Ohne Engine“, Engine-Vorgaben und Rücksprung gleich', () => {
    expect(key({ live: 'fnmEB1kH.RD8sbYw1' })).toBe(key({ live: 'fnmEB1kH.RD8sbYw1', blind: '1', depth: '30', from: '/x', game: '/g' }));
  });
});

describe('startPlyFromState (Baum des Buchlesers, 2026-12-04)', () => {
  it('nur ganze Zahlen ab 0', () => {
    expect(startPlyFromState({ pgn: 'x', ply: 3 })).toBe(3);
    expect(startPlyFromState({ ply: 0 })).toBe(0);
    for (const bad of [{ ply: -1 }, { ply: 1.5 }, { ply: '3' }, {}, null, undefined]) expect(startPlyFromState(bad)).toBeNull();
  });

  it('mainlineAt: Halbzug auf der Hauptlinie, 0 = Wurzel, dahinter der letzte Zug', () => {
    const root = parsePgnTree('1. e4 (1. d4) 1... e5 2. Nf3 *')!.root;
    expect(mainlineAt(root, 0)).toBe(root);
    expect(mainlineAt(root, 2).san).toBe('e5');
    expect(mainlineAt(root, 9).san).toBe('Nf3');
    const empty = createRoot('8/8/8/8/8/8/8/K6k w - - 0 1');
    expect(mainlineAt(empty, 2)).toBe(empty);
  });
});
