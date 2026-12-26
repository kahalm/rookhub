import { formatBytes } from './bytes';

describe('formatBytes (Dateigrößen in der Sprache der Oberfläche)', () => {
  const plain = (n: number, lang?: string) => formatBytes(n, lang).replace(/\xa0/g, ' ');

  it('rundet lesbar, binär gerechnet', () => {
    expect(plain(0)).toBe('0 B');
    expect(plain(999)).toBe('999 B');
    expect(plain(1_500)).toBe('1.5 kB');
    // c2-eb-upload-limit-315-300: 300 MiB = die Server-Grenze = „300 MB“, nicht „315 MB“.
    expect(plain(300 * 1024 * 1024)).toBe('300 MB');
    expect(plain(25_000_000)).toBe('24 MB');
    expect(plain(1023)).toBe('1,023 B');
    expect(plain(1_470_585_020)).toBe('1.4 GB');
    expect(plain(-1)).toBe('');
  });

  it('Komma auf Deutsch, Zahl und Einheit brechen nicht auseinander', () => {
    expect(formatBytes(1_500, 'de')).toBe('1,5\xa0kB');
  });
});
