import { formatCount, formatDecimal } from './count';

describe('formatCount (DESIGN 5.13)', () => {
  it('gruppiert in der Sprache der Oberfläche, ohne Locale-Daten englisch', () => {
    expect(formatCount(130544, 'en')).toBe('130,544');
    expect(formatCount(130544, 'de')).toBe('130.544');
    expect(formatCount(130544, 'fr')).toBe('130,544');
    expect(formatCount(130544)).toBe('130,544');
    expect(formatCount(25, 'de')).toBe('25');
  });

  it('formatDecimal: feste Nachkommastellen mit dem Dezimalzeichen der Sprache', () => {
    expect(formatDecimal(6, 1, 'de')).toBe('6,0');
    expect(formatDecimal(6, 1, 'en')).toBe('6.0');
    expect(formatDecimal(0.034, 2, 'de')).toBe('0,03');
  });
});
