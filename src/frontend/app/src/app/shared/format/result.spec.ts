import { formatResult } from './result';

describe('formatResult (d14, DESIGN 5.13)', () => {
  it('eine Form für alle Ergebnisse, offen oder leer = leer', () => {
    expect(['1-0', '0-1', '1/2-1/2', '½-½'].map(formatResult)).toEqual(['1–0', '0–1', '½–½', '½–½']);
    expect(['*', '', null, undefined].map(formatResult)).toEqual(['', '', '', '']);
    expect(formatResult('+--')).toBe('+--');
  });
});
