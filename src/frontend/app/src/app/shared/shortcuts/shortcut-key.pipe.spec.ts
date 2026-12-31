import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { KeyHintPipe, ShortcutKeyPipe } from './shortcut-key.pipe';
import { applyChosenKeys } from './shortcuts';

describe('Tasten in Hinweisen', () => {
  beforeEach(() => {
    applyChosenKeys({});
    TestBed.configureTestingModule({ providers: [provideTranslateService(), ShortcutKeyPipe, KeyHintPipe] });
    const t = TestBed.inject(TranslateService);
    t.setTranslation('de', { shortcuts: { or: 'oder', key: { Space: 'Leertaste', Enter: 'Enter', Shift: 'Umschalt' } }, go: 'Leertaste oder Enter', goKeys: 'Weiter: {{advance}}' });
    t.use('de');
  });
  afterEach(() => applyChosenKeys({}));

  it('nennt die geltende Taste', () => {
    const key = TestBed.inject(ShortcutKeyPipe);
    expect([key.transform('hint'), key.transform('advance'), key.transform('first'), key.transform('advance', true)]).toEqual(['H', 'Leertaste', 'Umschalt+←', 'Space']);
    applyChosenKeys({ hint: 't' });
    expect(key.transform('hint')).toBe('T');
  });

  it('ein fester Satz gilt, solange seine Tasten die Vorgabe sind', () => {
    const hint = TestBed.inject(KeyHintPipe);
    expect(hint.transform('go', 'advance')).toBe('Leertaste oder Enter');
    applyChosenKeys({ hint: 't' });
    expect(hint.transform('go', 'advance')).toBe('Leertaste oder Enter');
    applyChosenKeys({ advance: 'w' });
    expect(hint.transform('go', 'advance')).toBe('Weiter: W oder Enter');
  });
});
