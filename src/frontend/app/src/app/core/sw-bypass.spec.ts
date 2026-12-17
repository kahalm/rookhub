import { LOADED_PAST_SW, withSwBypass, withoutSwBypass } from './sw-bypass';

describe('sw-bypass', () => {
  for (const href of [
    'https://x.test/g/abc/summary', 'https://x.test/a?b=c%20d', 'https://x.test/a#teil', 'https://x.test/a?b=1&c=2#teil',
  ]) {
    it(`hängt den Parameter an und nimmt ihn spurlos wieder weg: ${href}`, () => {
      const marked = withSwBypass(href);
      expect(new URL(marked).searchParams.get('ngsw-bypass')).toBe('1');
      expect(new URL(marked).hash).toBe(new URL(href).hash);
      expect(withoutSwBypass(marked)).toBe(href);
    });
  }

  it('nimmt den Parameter auch vom Anfang weg und lässt fremde Adressen in Ruhe', () => {
    expect(withoutSwBypass('https://x.test/a?ngsw-bypass=1&b=2')).toBe('https://x.test/a?b=2');
    expect(withoutSwBypass('https://x.test/a?b=ngsw-bypass')).toBe('https://x.test/a?b=ngsw-bypass');
  });

  it('ein normal geladener Tab gilt nicht als vorbeigeladen', () => expect(LOADED_PAST_SW).toBeFalse());
});
