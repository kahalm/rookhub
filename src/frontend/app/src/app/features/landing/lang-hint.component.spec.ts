import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { LANG_HINT_KEY, LangHintComponent, shouldShowLangHint } from './lang-hint.component';
import { LandingLang } from './landing-content';

@Component({
  imports: [LangHintComponent],
  template: `<app-lang-hint [lang]="lang()" [href]="href()" />`,
})
class HostComponent {
  readonly lang = signal<LandingLang>('en');
  readonly href = signal('/de');
}

describe('Sprachhinweis (1.097.0)', () => {
  describe('shouldShowLangHint', () => {
    it('englische Seite + deutscher Browser → Hinweis; deutsche Seite + nicht-deutscher Browser → Hinweis', () => {
      expect(shouldShowLangHint('en', ['de-AT', 'en'], null)).toBeTrue();
      expect(shouldShowLangHint('en', ['de'], null)).toBeTrue();
      expect(shouldShowLangHint('de', ['en-GB', 'de'], null)).toBeTrue();
      expect(shouldShowLangHint('de', ['hr'], null)).toBeTrue();
    });

    it('passende Sprache, gemerkte Wahl oder unbekannte Browsersprache → kein Hinweis', () => {
      expect(shouldShowLangHint('en', ['en-US', 'de'], null)).toBeFalse();
      expect(shouldShowLangHint('de', ['de-DE'], null)).toBeFalse();
      expect(shouldShowLangHint('en', ['de-AT'], 'dismissed')).toBeFalse();
      expect(shouldShowLangHint('de', ['en'], 'chosen')).toBeFalse();
      expect(shouldShowLangHint('en', [], null)).toBeFalse();
      // „dev“ o. Ä. ist kein Deutsch.
      expect(shouldShowLangHint('en', ['dev'], null)).toBeFalse();
    });
  });

  describe('Komponente', () => {
    let langs: string[];

    beforeEach(() => {
      localStorage.removeItem(LANG_HINT_KEY);
      langs = ['de-AT'];
      spyOnProperty(navigator, 'languages', 'get').and.callFake(() => langs);
      TestBed.configureTestingModule({ providers: [provideRouter([])] });
    });

    afterEach(() => localStorage.removeItem(LANG_HINT_KEY));

    function mount() {
      const fixture = TestBed.createComponent(HostComponent);
      fixture.detectChanges();
      return fixture;
    }

    it('zeigt die Leiste in der Zielsprache mit Link und beschriftetem Schließen-Knopf', () => {
      const el = mount().nativeElement as HTMLElement;
      const bar = el.querySelector('.rh-lang-hint')!;
      expect(bar.getAttribute('lang')).toBe('de');
      expect(bar.getAttribute('role')).toBe('region');
      expect(bar.textContent).toContain('Diese Seite gibt es auch auf Deutsch.');
      expect(bar.querySelector('a')!.getAttribute('href')).toBe('/de');
      expect(bar.querySelector('button')!.getAttribute('aria-label')).toBe('Hinweis schließen');
    });

    it('das × bricht nie allein um: nur Satz und Link dürfen umbrechen', () => {
      const bar = mount().nativeElement.querySelector('.rh-lang-hint') as HTMLElement;
      const body = bar.querySelector('.rh-lang-hint-body') as HTMLElement;
      const close = bar.querySelector('button') as HTMLElement;
      expect(body.querySelector('.rh-lang-hint-text')).not.toBeNull();
      expect(body.querySelector('a')).not.toBeNull();
      expect(getComputedStyle(bar).flexWrap).toBe('nowrap');
      for (const width of [480, 390, 320]) {
        bar.style.width = `${width}px`;
        expect(close.getBoundingClientRect().top).withContext(`${width}`).toBeLessThan(body.getBoundingClientRect().bottom);
        expect(close.getBoundingClientRect().left).withContext(`${width}`)
          .toBeGreaterThanOrEqual(body.getBoundingClientRect().right);
      }
    });

    it('d14: oben und unten gleich viel Luft, ein- wie zweizeilig; der Link bleibt 44 px hoch', () => {
      const bar = mount().nativeElement.querySelector('.rh-lang-hint') as HTMLElement;
      const rows = (e: Element) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
      const texts = Array.from(bar.querySelectorAll('.rh-lang-hint-text, a'));
      for (const width of [374, 900]) {
        bar.style.width = `${width}px`;
        const box = bar.getBoundingClientRect(), t = texts.map(rows);
        const top = Math.min(...t.map(r => r.top)) - box.top, bottom = box.bottom - Math.max(...t.map(r => r.bottom));
        expect(Math.abs(top - bottom)).withContext(`${width}`).toBeLessThanOrEqual(2);
        expect(bar.querySelector('a')!.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      }
    });

    it('d15: bündig mit dem Inhalt der Startseite (gleiche Breite, 2 × 16 px Polster abgezogen)', () => {
      const fixture = mount();
      const bar = fixture.nativeElement.querySelector('.rh-lang-hint') as HTMLElement;
      const page = document.body.appendChild(document.createElement('div'));
      page.style.cssText = 'max-width: min(var(--page-max-width, 1240px), 96vw); padding: 0 16px; margin: 0 auto; box-sizing: border-box';
      const inner = page.appendChild(document.createElement('div'));
      try {
        const a = bar.getBoundingClientRect(), b = inner.getBoundingClientRect();
        expect(Math.abs(a.left - b.left)).toBeLessThan(1);
        expect(Math.abs(a.right - b.right)).toBeLessThan(1);
      } finally { page.remove(); }
    });

    it('d15: 480 px breites, niedriges Fenster — Satz, Link und × passen weiter in eine Zeile', () => {
      const bar = mount().nativeElement.querySelector('.rh-lang-hint') as HTMLElement;
      bar.style.cssText = 'font-size: .875rem; padding: 0 0 0 12px; width: 428px';
      const [text, link] = Array.from(bar.querySelectorAll('.rh-lang-hint-text, a')).map(e => e.getBoundingClientRect());
      expect(link.top).toBeLessThan(text.bottom);
      expect(link.left).toBeGreaterThan(text.right);
    });

    it('Schließen blendet aus und merkt es sich', () => {
      const fixture = mount();
      (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.rh-lang-hint')).toBeNull();
      expect(localStorage.getItem(LANG_HINT_KEY)).toBe('dismissed');
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideRouter([])] });
      expect(mount().nativeElement.querySelector('.rh-lang-hint')).toBeNull();
    });

    it('der Link wechselt per Router (keine automatische Umleitung) und merkt die Wahl', () => {
      const fixture = mount();
      const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
      (fixture.nativeElement.querySelector('a') as HTMLAnchorElement).click();
      expect(nav).toHaveBeenCalledOnceWith('/de');
      expect(localStorage.getItem(LANG_HINT_KEY)).toBe('chosen');
    });

    it('auf der deutschen Seite mit englischem Browser: Hinweis auf Englisch', () => {
      langs = ['en-GB'];
      const fixture = TestBed.createComponent(HostComponent);
      fixture.componentInstance.lang.set('de');
      fixture.componentInstance.href.set('/');
      fixture.detectChanges();
      const bar = fixture.nativeElement.querySelector('.rh-lang-hint') as HTMLElement;
      expect(bar.getAttribute('lang')).toBe('en');
      expect(bar.textContent).toContain('This page is also available in English.');
    });

    it('passt die Sprache, gibt es keine Leiste', () => {
      langs = ['en-US'];
      expect(mount().nativeElement.querySelector('.rh-lang-hint')).toBeNull();
    });
  });
});
