import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { useRealTranslations } from '../../testing/real-translations';
import { durationText } from './duration';

describe('durationText', () => {
  it('unter einer Minute nur Sekunden, darüber Minuten und Sekunden', () => {
    expect(durationText(0)).toEqual({ key: 'common.durationSec', m: 0, s: 0 });
    expect(durationText(58)).toEqual({ key: 'common.durationSec', m: 0, s: 58 });
    expect(durationText(60)).toEqual({ key: 'common.durationMinSec', m: 1, s: 0 });
    expect(durationText(89)).toEqual({ key: 'common.durationMinSec', m: 1, s: 29 });
    expect(durationText(1260)).toEqual({ key: 'common.durationMinSec', m: 21, s: 0 });
    expect(durationText(3599)).toEqual({ key: 'common.durationMinSec', m: 59, s: 59 });
  });

  it('ab einer Stunde Stunden und Minuten, „1 h 5 min“ in der Sprache der Oberfläche', async () => {
    expect(durationText(3600)).toEqual({ key: 'common.durationHourMin', h: 1, m: 0, s: 0 });
    expect(durationText(3900)).toEqual({ key: 'common.durationHourMin', h: 1, m: 5, s: 0 });
    expect(durationText(7384)).toEqual({ key: 'common.durationHourMin', h: 2, m: 3, s: 4 });
    TestBed.configureTestingModule({ providers: [provideTranslateService()] });
    for (const [lang, text] of [['en', '1 h 5 min'], ['de', '1 h 5 min'], ['hr', '1 h 5 min'], ['hu', '1 ó 5 perc']]) {
      const translate = await useRealTranslations(lang), d = durationText(3900);
      expect(translate.instant(d.key, d)).withContext(lang).toBe(text);
    }
  });
});
