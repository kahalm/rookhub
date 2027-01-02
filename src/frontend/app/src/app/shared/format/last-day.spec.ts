import { lastDay } from './last-day';

describe('lastDay', () => {
  const now = new Date(2026, 9, 25, 0, 30);
  const at = (d: number, h: number) => new Date(2026, 9, d, h).toISOString();

  it('zählt Kalendertage, nicht Stunden', () => {
    expect([at(25, 0), at(24, 23), at(24, 1), at(23, 23)].map(t => lastDay(t, 'de', now))).toEqual(['heute', 'gestern', 'gestern', '23.10.2026']);
    expect(lastDay(at(24, 1), 'en', now)).toBe('yesterday');
  });

  it('ohne Zeitpunkt leer', () => {
    expect([lastDay(null, 'de', now), lastDay('x', 'de', now)]).toEqual(['', '']);
  });
});
