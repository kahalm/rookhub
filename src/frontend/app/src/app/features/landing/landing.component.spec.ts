import { TestBed } from '@angular/core/testing';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { LandingComponent, landingLangOf, pageTitle } from './landing.component';
import {
  LANDING, LANDING_DEFAULT_LANG, LANDING_LANGS, LANDING_PATH, LandingLang, renderLandingBody, renderLandingStatic,
} from './landing-content';
import { FEATURE_SLUGS, featurePath } from './feature-pages';

describe('LandingComponent (öffentliche Startseite)', () => {
  let user$: BehaviorSubject<unknown>;

  function mount(lang: LandingLang) {
    user$ = new BehaviorSubject<unknown>(null);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { data: { lang } } } },
        { provide: AuthService, useValue: { isLoggedIn: false, currentUser$: user$ } },
      ],
    });
    const fixture = TestBed.createComponent(LandingComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('Server mit eigenem Namen: der Name statt des öffentlichen Seitentitels im Tab', () => {
    expect(pageTitle({ name: 'Mein Turm', color: null, custom: true }, 'RookHub – Puzzles')).toBe('Mein Turm');
    expect(pageTitle({ name: 'RookHub', color: '#0f766e', custom: true }, 'RookHub – Puzzles')).toBe('RookHub – Puzzles');
  });

  afterEach(() => TestBed.inject(Title).setTitle('RookHub'));

  it('zeigt das vorgerenderte Markup unverändert (der Sanitizer entfernt nichts)', () => {
    for (const lang of LANDING_LANGS) {
      TestBed.resetTestingModule();
      const host = mount(lang).nativeElement as HTMLElement;
      const shown = host.querySelector('.rh-landing-host')!.innerHTML;
      const expected = document.createElement('div');
      expected.innerHTML = renderLandingBody(lang);
      expect(shown).withContext(lang).toBe(expected.innerHTML);
      expect(host.querySelector('h1')!.textContent).toBe(LANDING[lang].heading);
      expect(host.querySelector('.rh-landing')!.getAttribute('lang')).toBe(lang);
    }
  });

  it('hält „chess-results.com“ zusammen und schreibt „Lichess“ groß', () => {
    for (const lang of LANDING_LANGS) {
      const box = document.createElement('div');
      box.innerHTML = renderLandingBody(lang);
      const kept = Array.from(box.querySelectorAll('.rh-nowrap')).filter(e => e.textContent === 'chess-results.com').length;
      expect(kept).withContext(lang).toBeGreaterThan(0);
      expect(box.textContent!.split('chess-results.com').length - 1).withContext(lang).toBe(kept);
    }
    expect(JSON.stringify(LANDING)).not.toMatch(/\blichess\b(?!\.org)/);
  });

  it('setzt Titel und Beschreibung der Sprache und gibt den App-Titel beim Verlassen zurück', () => {
    const fixture = mount('en');
    expect(TestBed.inject(Title).getTitle()).toBe(LANDING.en.pageTitle);
    expect(TestBed.inject(Meta).getTag('name="description"')!.content).toBe(LANDING.en.description);
    fixture.destroy();
    expect(TestBed.inject(Title).getTitle()).toBe('RookHub');
  });

  it('gibt interne Links an den Router, lässt externe Links und Mittelklick/Strg beim Browser', () => {
    const host = mount('de').nativeElement as HTMLElement;
    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    // Nach der Komponente (Bubbling bis document) festhalten, ob SIE den Klick übernommen hat — und den Browser nie
    // wirklich wegnavigieren lassen.
    let handledByComponent: boolean | null = null;
    const recorder = (e: Event) => { handledByComponent = e.defaultPrevented; e.preventDefault(); };
    document.addEventListener('click', recorder);
    try {
      const click = (a: Element, init: MouseEventInit = {}) => {
        handledByComponent = null;
        a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
        return handledByComponent;
      };
      const register = host.querySelector('a[href="/register"]')!;
      expect(click(register)).toBeTrue();
      expect(nav).toHaveBeenCalledOnceWith('/register');

      expect(click(register, { ctrlKey: true })).toBeFalse();
      expect(click(register, { button: 1 })).toBeFalse();
      // Externe Ziele (hier ein künstlicher Link) bleiben beim Browser.
      const ext = document.createElement('a');
      ext.href = 'https://tournament.oberschmid.homes';
      host.querySelector('.rh-landing-host')!.appendChild(ext);
      expect(click(ext)).toBeFalse();
      expect(nav).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('click', recorder);
    }
  });

  it('leitet weiter aufs Dashboard, sobald die Anmeldung nach dem Start fertig wird (Einmal-Code, geteilte Anmeldung)', () => {
    mount('de');
    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    expect(nav).not.toHaveBeenCalled();
    user$.next({ userId: 1, token: 't' });
    expect(nav).toHaveBeenCalledOnceWith('/dashboard', { replaceUrl: true });
  });

  it('nimmt die Sprache aus den Routendaten, Rückfall Englisch (Hauptadresse seit 1.097.0)', () => {
    expect(landingLangOf({ lang: 'en' })).toBe('en');
    expect(landingLangOf({ lang: 'de' })).toBe('de');
    expect(landingLangOf({})).toBe('en');
  });

  it('der Sprachhinweis steht NICHT im Markup der Seite (nur als eigene Komponente darüber)', () => {
    for (const lang of LANDING_LANGS) {
      expect(renderLandingBody(lang)).not.toContain('rh-lang-hint');
      expect(renderLandingStatic(lang)).not.toContain('rh-lang-hint');
    }
  });
});

describe('landing-content', () => {
  it('beide Sprachen haben dieselbe Gliederung, ein Satz je Karte, Beschreibung ≤ 160 Zeichen', () => {
    expect(LANDING.de.features.length).toBe(LANDING.en.features.length);
    expect(LANDING.de.tryLinks.map(l => l.href)).toEqual(LANDING.en.tryLinks.map(l => l.href));
    for (const lang of LANDING_LANGS) {
      const t = LANDING[lang];
      expect(t.description.length).withContext(lang).toBeLessThanOrEqual(160);
      for (const f of t.features) {
        // DESIGN.md 2.2: höchstens ein Satz Fließtext je Karte.
        expect(f.text.trim().split(/[.!?](\s|$)/).filter(x => x && x.trim()).length).withContext(f.title).toBe(1);
        expect(f.text.endsWith('.')).withContext(f.title).toBeTrue();
      }
    }
  });

  it('„Ohne Konto ausprobieren“: Trennpunkte über .rh-dots, kein Text-Punkt im Markup (DESIGN.md 5.13)', () => {
    for (const lang of LANDING_LANGS) {
      const box = document.createElement('div');
      box.innerHTML = renderLandingBody(lang);
      const row = box.querySelector('.rh-landing-try')!;
      expect(row.textContent).withContext(lang).not.toContain('·');
      expect(row.querySelectorAll('.rh-dots > span > a').length).withContext(lang).toBe(LANDING[lang].tryLinks.length);
    }
  });

  it('„Ohne Konto ausprobieren“: der Trennpunkt steht auf der Höhe des Linktexts, nicht darüber', () => {
    const box = document.createElement('div');
    box.innerHTML = renderLandingBody('de');
    document.body.append(box);
    try {
      const item = box.querySelector('.rh-landing-try .rh-dots > span + span')!;
      expect(getComputedStyle(item, '::before').top).toBe(getComputedStyle(item.querySelector('a')!).paddingTop);
    } finally { box.remove(); }
  });

  it('englische Texte britisch und in Satzschreibung der Knöpfe (DESIGN.md 6)', () => {
    const en = JSON.stringify(LANDING.en);
    expect(en).not.toMatch(/analyz/i);
    expect(LANDING.en.register).toBe('Create account');
    expect(LANDING.en.login).toBe('Log in');
  });

  it('die vorgerenderte Fassung trägt Kopfleisten-Platzhalter und Rechtslinks um denselben Inhalt', () => {
    const html = renderLandingStatic('de');
    expect(html).toContain(renderLandingBody('de'));
    expect(html).toContain('href="/impressum"');
    expect(html).toContain('href="/privacy"');
    expect(html.startsWith('<div class="rh-landing-static">')).toBeTrue();
  });

  it('jeder Link zeigt auf die andere Sprachfassung, eine offene Route oder eine Detailseite — nie auf private Seiten', () => {
    for (const lang of LANDING_LANGS) {
      const hrefs = [...renderLandingStatic(lang).matchAll(/href="([^"]+)"/g)].map(m => m[1]);
      const details = FEATURE_SLUGS.map(s => featurePath(lang, s));
      for (const href of hrefs) {
        expect(['/', '/de', '/register', '/login', '/puzzles', '/puzzles/endless', '/analysis', '/guess', '/impressum',
          '/privacy', ...details]).withContext(href).toContain(href);
      }
    }
  });

  it('Englisch ist die Hauptadresse: „/“ Englisch, „/de“ Deutsch', () => {
    expect(LANDING_PATH).toEqual({ en: '/', de: '/de' });
    expect(LANDING_DEFAULT_LANG).toBe('en');
  });

  it('jede Detailseite hat eine Karte mit Link in ihrer Sprache; die E-Book-Bibliothek kommt nicht vor', () => {
    for (const lang of LANDING_LANGS) {
      const links = LANDING[lang].features.map(f => f.link?.href).filter(Boolean);
      expect(links.sort()).withContext(lang).toEqual(FEATURE_SLUGS.map(s => featurePath(lang, s)).sort());
      expect(JSON.stringify(LANDING[lang])).not.toMatch(/\be-?book|EPUB|PDF/i);
    }
  });
});
