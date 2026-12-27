import { parsePlayer, playerColor } from './tree-player.util';

describe('tree-player.util', () => {
  it('als Gegner hat er die andere Farbe, als Vorbild meine', () => {
    expect(playerColor('w', 'opponent')).toBe('s');
    expect(playerColor('b', 'opponent')).toBe('w');
    expect(playerColor('w', 'model')).toBe('w');
    expect(playerColor('b', 'model')).toBe('s');
  });

  it('gespeicherte Stände ohne oder mit unbekannter Rolle gelten als Gegner', () => {
    const base = { id: 7, name: 'Muster, Kim', allYears: true };
    expect(parsePlayer({ player: base })).toEqual({ ...base, role: 'opponent' });
    expect(parsePlayer({ player: { ...base, role: 'coach' } })).toEqual({ ...base, role: 'opponent' });
    expect(parsePlayer({ player: { ...base, role: 'model' } })).toEqual({ ...base, role: 'model' });
  });
});
