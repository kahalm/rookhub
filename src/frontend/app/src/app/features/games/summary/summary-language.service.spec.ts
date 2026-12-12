import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { LocaleService } from '../../../core/locale.service';
import { PreferencesService } from '../../../core/preferences.service';
import { explanationParts, summaryNotation } from '../explanation-lines';
import { gameHeadingIndex } from './summary-game-text.util';
import { parseSummary } from './summary-markdown.util';
import { SUMMARY_GAME_HEADINGS, SummaryLanguageService, languageName, normSummaryLang } from './summary-language.service';

describe('Sprache der Zusammenfassung (1.150.0)', () => {
  /** Handgespiegelt mit `SummaryLanguages.GameHeadings` der API (SummaryRedThreadTests.GameHeadings_LiteralTable). */
  it('Überschrift „Die Partie“ je Sprache: literale Tafel', () => {
    expect(SUMMARY_GAME_HEADINGS).toEqual({
      de: 'Die Partie', en: 'The game', hr: 'Partija', es: 'La partida', fr: 'La partie', it: 'La partita', pt: 'A partida',
      nl: 'De partij', sv: 'Partiet', pl: 'Partia', cs: 'Partie', ro: 'Partida', hu: 'A játszma', el: 'Η παρτίδα', tr: 'Oyun',
      ru: 'Партия', uk: 'Партія', ar: 'المباراة', fa: 'بازی', hi: 'खेल', id: 'Partai', vi: 'Ván đấu', zh: '对局', ja: '対局', ko: '대국',
    });
  });

  it('erkennt die übersetzte Überschrift, aber kein beliebiges „Partie…“ und nichts Fremdes', () => {
    const at = (h: string) => gameHeadingIndex(parseSummary(`# W – S\n\n## ${h}\n\nText.`));
    for (const h of ['Die Partie', 'The game', 'La partie', 'A játszma', 'Партия', '对局', 'Partieverlauf']) expect(at(h)).withContext(h).toBe(1);
    expect(at('Schlüsselstellungen')).toBe(-1);
    expect(at('La partie décisive')).toBe(-1);   // nur als Ganzes (die alten Formen dürfen weitergehen)
  });

  it('normiert Kürzel und nennt Sprachen in der Oberflächensprache', () => {
    expect(normSummaryLang('FR')).toBe('fr');
    expect(normSummaryLang('pt-BR')).toBe('pt');
    expect(normSummaryLang('xx')).toBeNull();
    expect(normSummaryLang(null)).toBeNull();
    expect(languageName('en', 'de')).toBe('Englisch');
    expect(languageName('de', 'en')).toBe('German');
  });

  it('Ungarisch liest K V B F H (B = Turm), alle anderen Sprachen bleiben bei EN/DE', () => {
    expect(summaryNotation('hu')).toBe('hu');
    expect(summaryNotation('fr')).toBe('de');
    expect(summaryNotation(undefined)).toBe('de');
    const root = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const hu = explanationParts('1.e4 e5 2.Hf3 Hc6 3.Fb5', root, undefined, undefined, undefined, 'hu').filter(p => p.line);
    expect(hu.map(p => p.line![p.at! - 1].san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    // Mit deutscher Lesart sind „Hf3“ und „Fb5“ keine Züge.
    expect(explanationParts('1.e4 e5 2.Hf3', root).filter(p => p.line).length).toBe(2);
  });

  describe('SummaryLanguageService', () => {
    function setup(profile: { summaryLanguage?: string | null } | null) {
      const prefs = jasmine.createSpyObj<PreferencesService>('PreferencesService', ['serverProfile', 'saveToServer']);
      prefs.serverProfile.and.returnValue(of(profile as never));
      TestBed.configureTestingModule({
        providers: [{ provide: PreferencesService, useValue: prefs }, { provide: LocaleService, useValue: { current: 'en', languages: [] } }],
      });
      return { service: TestBed.inject(SummaryLanguageService), prefs };
    }
    const value = <T>(o: { subscribe(f: (v: T) => void): unknown }) => { let v!: T; o.subscribe(x => (v = x)); return v; };

    it('ohne Einstellung gilt die Oberflächensprache, mit Einstellung diese', () => {
      expect(value(setup({ summaryLanguage: null }).service.effective())).toBe('en');
      TestBed.resetTestingModule();
      expect(value(setup({ summaryLanguage: 'de' }).service.effective())).toBe('de');
      TestBed.resetTestingModule();
      expect(value(setup(null).service.effective())).toBe('en');   // Gast
    });

    it('wählen schreibt ins Profil ("" = wie Oberfläche) und gilt sofort', () => {
      const { service, prefs } = setup({ summaryLanguage: 'de' });
      service.set('fr');
      expect(prefs.saveToServer).toHaveBeenCalledWith({ summaryLanguage: 'fr' });
      expect(value(service.effective())).toBe('fr');
      service.set(null);
      expect(prefs.saveToServer).toHaveBeenCalledWith({ summaryLanguage: '' });
      expect(value(service.effective())).toBe('en');
    });
  });
});
