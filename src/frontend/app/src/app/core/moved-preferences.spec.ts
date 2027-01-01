import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { LocaleService } from './locale.service';
import { carryPreferences, takeCarriedPreferences } from './moved-preferences';
import { readSharedPreference, sharedPreferenceScope } from './shared-preference';
import { ThemeService } from './theme.service';

/** Sprache und Design ueberleben den Umzug auf eine neue Domain. */
describe('Sprache und Design beim Umzug', () => {
  const start = location.pathname + location.search + location.hash;
  const clearCookies = () => ['rookhub_lang', 'rookhub_theme'].forEach(c => {
    document.cookie = `${c}=; path=/; max-age=0`;
    document.cookie = `${c}=; domain=localhost; path=/; max-age=0`;
  });
  beforeEach(() => { localStorage.clear(); clearCookies(); });
  afterEach(() => {
    history.replaceState({}, '', start);
    localStorage.clear();
    clearCookies();
    TestBed.resetTestingModule();
    document.documentElement.classList.remove('dark-theme');
  });
  const carried = () => { const u = new URL('https://kid.rookhub.org/levels?a=1#x'); carryPreferences(u); return u.href; };
  const at = () => location.pathname + location.search + location.hash;

  it('alte Adresse: nur die getroffene Wahl geht mit, das geteilte Cookie vor dem Geraet', () => {
    expect(carried()).toBe('https://kid.rookhub.org/levels?a=1#x');
    localStorage.setItem('rookhub_lang', 'hr');
    localStorage.setItem('rookhub_app_theme', 'light');
    expect(carried()).toBe('https://kid.rookhub.org/levels?a=1&mlang=hr&mtheme=light#x');
    document.cookie = 'rookhub_lang=de; path=/';
    expect(carried()).toContain('mlang=de');
    localStorage.setItem('rookhub_app_theme', 'banana');
    expect(carried()).not.toContain('mtheme');
  });

  it('neue Adresse: uebernehmen und aus der Adresse raeumen', () => {
    history.replaceState({}, '', '/levels?mlang=hr&a=1&mtheme=light#x');
    takeCarriedPreferences();
    expect(at()).toBe('/levels?a=1#x');
    expect(localStorage.getItem('rookhub_lang')).toBe('hr');
    expect(localStorage.getItem('rookhub_app_theme')).toBe('light');
  });

  it('eine eigene Wahl bleibt, Unbekanntes wird nur geraeumt', () => {
    localStorage.setItem('rookhub_lang', 'en');
    document.cookie = 'rookhub_theme=dark; path=/';
    history.replaceState({}, '', '/?mlang=hr&mtheme=light');
    takeCarriedPreferences();
    expect(localStorage.getItem('rookhub_lang')).toBe('en');
    expect(localStorage.getItem('rookhub_app_theme')).toBeNull();

    localStorage.clear();
    clearCookies();
    history.replaceState({}, '', '/?mlang=xx&mtheme=%3Cb%3E');
    takeCarriedPreferences();
    expect(at()).toBe('/');
    expect(localStorage.length).toBe(0);
  });

  it('Start: die am Geraet gemerkte Wahl kommt ins geteilte Cookie, wenn es fehlt — nie die Browsersprache', () => {
    spyOn(sharedPreferenceScope, 'domain').and.returnValue('localhost');
    TestBed.configureTestingModule({ providers: [provideTranslateService({ fallbackLang: 'en' })] });
    TestBed.inject(LocaleService).init();
    expect(readSharedPreference('rookhub_lang')).toBeNull();
    TestBed.resetTestingModule();

    localStorage.setItem('rookhub_lang', 'hu');
    localStorage.setItem('rookhub_app_theme', 'light');
    TestBed.configureTestingModule({ providers: [provideTranslateService({ fallbackLang: 'en' })] });
    TestBed.inject(LocaleService).init();
    TestBed.inject(ThemeService);
    expect(readSharedPreference('rookhub_lang')).toBe('hu');
    expect(readSharedPreference('rookhub_theme')).toBe('light');
    TestBed.resetTestingModule();

    localStorage.setItem('rookhub_lang', 'de');       // das Cookie ist die juengere Wahl und bleibt
    TestBed.configureTestingModule({ providers: [provideTranslateService({ fallbackLang: 'en' })] });
    const locale = TestBed.inject(LocaleService);
    locale.init();
    expect(locale.current).toBe('hu');
    expect(readSharedPreference('rookhub_lang')).toBe('hu');
  });
});
