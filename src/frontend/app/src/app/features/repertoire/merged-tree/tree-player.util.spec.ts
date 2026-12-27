import type { OpeningTree } from '@lh/core/league.models';
import { parsePlayer, playerColor, playerLimit, playerPosition } from './tree-player.util';

describe('tree-player.util', () => {
  it('als Gegner hat er die andere Farbe, als Vorbild meine', () => {
    expect(playerColor('w', 'opponent')).toBe('s');
    expect(playerColor('b', 'opponent')).toBe('w');
    expect(playerColor('w', 'model')).toBe('w');
    expect(playerColor('b', 'model')).toBe('s');
  });

  const TREE: OpeningTree = { fide: '', name: '', color: 's', line: '', total: 7, ended: 0, moves: [] };

  it('reicht seine Farbe und die Kürzung durch, ohne Kürzung nichts', () => {
    expect(playerPosition(TREE).playerColor).toBe('s');
    expect(playerPosition(TREE).total).toBe(7);
    expect(playerLimit({ ...TREE, limited: true, loaded: 3000, games: 8530, since: '2015.10.11' })).toEqual({ loaded: 3000, total: 8530, since: '2015.10.11' });
    expect(playerLimit({ ...TREE, limited: false, loaded: 7, games: 7, since: null })).toBeNull();
  });

  it('an der Tiefengrenze zählt die Stellung nicht: ein Zug ohne Zahlen hieße sonst „kaum gespielt“', () => {
    expect(playerPosition({ ...TREE, tooDeep: true }).total).toBe(0);
  });

  it('gespeicherte Stände ohne oder mit unbekannter Rolle gelten als Gegner', () => {
    const base = { id: 7, name: 'Muster, Kim', allYears: true };
    expect(parsePlayer({ player: base })).toEqual({ ...base, role: 'opponent' });
    expect(parsePlayer({ player: { ...base, role: 'coach' } })).toEqual({ ...base, role: 'opponent' });
    expect(parsePlayer({ player: { ...base, role: 'model' } })).toEqual({ ...base, role: 'model' });
  });
});
