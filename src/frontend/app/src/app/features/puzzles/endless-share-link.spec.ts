import { EndlessConfig } from './endless-storage.service';
import {
  endlessShareParams, endlessShareUrl, isEndlessShareLink, sanitizeThemes, shareEndlessLink, sharedConfigFromQuery,
} from './endless-share-link';
import { configOverridesFromQuery } from './endless-profile';

/** Endless-Lauf per Link teilen (1.087.0). */
describe('endless-share-link', () => {
  const base: EndlessConfig = { startElo: 700, themes: '', stockfishDepth: 16 };
  const query = (url: string) => { const q = new URL(url).searchParams; return (k: string) => q.get(k); };

  it('klassischer Lauf: Version, Start-Rating, Themen (Komma), Tiefe, eigene Schwellen', () => {
    const url = endlessShareUrl('https://rh.test', {
      ...base, startElo: 1200, themes: 'fork pin', stockfishDepth: 18, fasttrackThreshold1: 1500, fasttrackThreshold2: 2100,
    });
    expect(url).toBe('https://rh.test/puzzles/endless?ev=1&elo=1200&themes=fork,pin&depth=18&t1=1500&t2=2100');
  });

  it('auf Zeit: Zeitlimit, Gutschrift und die Start-Elo auf Zeit; Schwellen fehlen', () => {
    const p = endlessShareParams({
      ...base, timed: true, timeLimitSeconds: 300, timeIncrementSeconds: 2, timedStartElo: 800, fasttrackThreshold1: 1500,
    });
    expect(p).toEqual({ ev: '1', elo: '800', time: '300', inc: '2', depth: '16' });
  });

  it('Bronstein-Delay (1.092.0): incmode=delay nur mit Gutschrift; hin und zurück', () => {
    const cfg: EndlessConfig = { ...base, timed: true, timeLimitSeconds: 300, timeIncrementSeconds: 5, timeIncrementMode: 'delay', timedStartElo: 700 };
    const url = endlessShareUrl('https://x', cfg);
    expect(url).toBe('https://x/puzzles/endless?ev=1&elo=700&time=300&inc=5&incmode=delay&depth=16');
    expect(sharedConfigFromQuery(query(url)).timeIncrementMode).toBe('delay');
    expect(endlessShareParams({ ...cfg, timeIncrementSeconds: 0 })['incmode']).toBeUndefined();   // ohne Gutschrift egal
    expect(sharedConfigFromQuery(query('https://x/puzzles/endless?ev=1&time=180&inc=5')).timeIncrementMode).toBe('bonus');
  });

  it('Visualisierung nur, wenn eingeschaltet', () => {
    expect(endlessShareParams(base, 0)['visualmode']).toBeUndefined();
    expect(endlessShareParams(base, 2)['visualmode']).toBe('2');
  });

  it('Hin und zurück: der Empfänger bekommt dieselben Einstellungen (klassisch und auf Zeit)', () => {
    const classic: EndlessConfig = { ...base, startElo: 1350, themes: 'mateIn2 fork', stockfishDepth: 12, fasttrackThreshold1: 1600 };
    expect(sharedConfigFromQuery(query(endlessShareUrl('https://x', classic)))).toEqual({
      worstTags: false, themes: 'mateIn2 fork', fasttrackThreshold1: 1600, fasttrackThreshold2: undefined,
      timed: false, startElo: 1350, stockfishDepth: 12,
    });
    const timed: EndlessConfig = { ...base, timed: true, timeLimitSeconds: 180, timeIncrementSeconds: 0, timedStartElo: 650 };
    expect(sharedConfigFromQuery(query(endlessShareUrl('https://x', timed)))).toEqual({
      worstTags: false, themes: '', fasttrackThreshold1: undefined, fasttrackThreshold2: undefined,
      timed: true, timeLimitSeconds: 180, timeIncrementSeconds: 0, timeIncrementMode: 'bonus', timedStartElo: 650, stockfishDepth: 16,
    });
  });

  it('der Link beschreibt den Lauf ganz: ohne Themen = alle Themen, „schwächste Themen“ aus, Schwellen automatisch', () => {
    const o = sharedConfigFromQuery(query('https://x/puzzles/endless?ev=1&elo=900'));
    expect(o.themes).toBe('');
    expect(o.worstTags).toBeFalse();
    expect(o.timed).toBeFalse();
    expect('fasttrackThreshold1' in o && o.fasttrackThreshold1 === undefined).toBeTrue();
    // Über die Profil-Weiche: eigene Themen des Empfängers werden überschrieben.
    const cfg: EndlessConfig = { ...base, themes: 'endgame', worstTags: true, fasttrackThreshold1: 1800 };
    Object.assign(cfg, configOverridesFromQuery(query('https://x/puzzles/endless?ev=1&elo=900')));
    expect(cfg).toEqual(jasmine.objectContaining({ themes: '', worstTags: false, startElo: 900, fasttrackThreshold1: undefined }));
  });

  it('ungültige Werte fallen still weg bzw. werden geklemmt', () => {
    const o = sharedConfigFromQuery(query(
      'https://x/puzzles/endless?ev=1&elo=abc&themes=fork,<script>,pin,fork&depth=99&t1=-5&t2=zz'));
    expect(o.startElo).toBeUndefined();
    expect(o.themes).toBe('fork pin');
    expect(o.stockfishDepth).toBe(24);
    expect(o.fasttrackThreshold1).toBeUndefined();
    expect(o.fasttrackThreshold2).toBeUndefined();
    const t = sharedConfigFromQuery(query('https://x/puzzles/endless?ev=1&time=99999&inc=500&elo=99999'));
    expect(t.timed).toBeTrue();
    expect(t.timeLimitSeconds).toBe(1800);
    expect(t.timeIncrementSeconds).toBe(60);
    expect(t.timedStartElo).toBe(4000);
    expect(sharedConfigFromQuery(query('https://x/puzzles/endless?ev=1&time=0')).timed).toBeFalse();
  });

  it('ohne ev bleibt das alte Teil-Format: nur Genanntes wird überschrieben', () => {
    expect(isEndlessShareLink(query('https://x/puzzles/endless?themes=fork'))).toBeFalse();
    expect(configOverridesFromQuery(query('https://x/puzzles/endless?themes=fork,pin&elo=1500')))
      .toEqual({ worstTags: false, themes: 'fork pin', startElo: 1500 });
    expect(isEndlessShareLink(query('https://x/puzzles/endless?ev=2'))).toBeTrue();   // künftige Version: wie 1 lesen
  });

  it('sanitizeThemes: Trennzeichen, Dopplungen, Höchstzahl', () => {
    expect(sanitizeThemes(' fork,,pin  fork ')).toEqual(['fork', 'pin']);
    expect(sanitizeThemes(Array.from({ length: 50 }, (_, i) => 't' + i).join(',')).length).toBe(30);
    expect(sanitizeThemes(null)).toEqual([]);
  });

  describe('shareEndlessLink', () => {
    const win = (coarse: boolean) => ({ matchMedia: () => ({ matches: coarse }) }) as unknown as Window;
    const fb = () => ({ copied: jasmine.createSpy('copied'), failed: jasmine.createSpy('failed') });

    it('Desktop: in die Zwischenablage, Rückmeldung „kopiert“', async () => {
      const writeText = jasmine.createSpy('writeText').and.resolveTo();
      const share = jasmine.createSpy('share');
      const f = fb();
      await shareEndlessLink('https://x/l', 'T', f, { clipboard: { writeText }, share } as unknown as Navigator, win(false));
      expect(writeText).toHaveBeenCalledWith('https://x/l');
      expect(share).not.toHaveBeenCalled();
      expect(f.copied).toHaveBeenCalled();
    });

    it('Handy: Teilen-Blatt; Abbruch = nichts, anderer Fehler = kopieren', async () => {
      const writeText = jasmine.createSpy('writeText').and.resolveTo();
      let f = fb();
      const abort = jasmine.createSpy('share').and.rejectWith({ name: 'AbortError' });
      await shareEndlessLink('https://x/l', 'T', f, { clipboard: { writeText }, share: abort } as unknown as Navigator, win(true));
      expect(abort).toHaveBeenCalledWith({ title: 'T', url: 'https://x/l' });
      expect(writeText).not.toHaveBeenCalled();
      f = fb();
      const broken = jasmine.createSpy('share').and.rejectWith(new Error('nope'));
      await shareEndlessLink('https://x/l', 'T', f, { clipboard: { writeText }, share: broken } as unknown as Navigator, win(true));
      expect(writeText).toHaveBeenCalled();
      expect(f.copied).toHaveBeenCalled();
    });

    it('Kopieren scheitert: der Link steht in der Meldung', async () => {
      const f = fb();
      await shareEndlessLink('https://x/l', 'T', f, {} as Navigator, win(false));
      expect(f.failed).toHaveBeenCalledWith('https://x/l');
    });
  });
});
