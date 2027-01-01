import { TestBed } from '@angular/core/testing';
import { Meta, Title } from '@angular/platform-browser';
import {
  ActivatedRoute, PartialMatchRouteSnapshot, Route, Router, UrlSegment, convertToParamMap, provideRouter,
} from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import {
  FEATURE_APP_PATH, FEATURE_COMMON, FEATURE_CTA, FEATURE_IMAGES, FEATURE_PAGES, FEATURE_SLUGS, FeatureLang, FeatureSlug, featureFaqJsonLd, featurePath,
  featureWordCount, isFeatureSlug, renderFeatureBody,
} from './feature-pages';
import { tournamentSiteUrl } from '../../core/partner-site';
import { inFrame } from '../../testing/phone-frame';
import { LANG_HINT_KEY } from './lang-hint.component';
import { FeaturePageComponent, featureSlugMatch } from './feature-page.component';
import { APP_TITLE } from './landing.component';

const LANGS: readonly FeatureLang[] = ['en', 'de'];

describe('FeaturePageComponent (öffentliche Detailseiten, 1.097.0)', () => {
  let user$: BehaviorSubject<unknown>;

  function mount(lang: FeatureLang, slug: FeatureSlug, user: unknown = null) {
    user$ = new BehaviorSubject<unknown>(user);
    const params = convertToParamMap({ slug });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { data: { lang }, paramMap: params }, paramMap: of(params) } },
        { provide: AuthService, useValue: { currentUser$: user$ } },
      ],
    });
    const fixture = TestBed.createComponent(FeaturePageComponent);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => TestBed.inject(Title).setTitle(APP_TITLE));

  it('zeigt das vorgerenderte Markup unverändert (der Sanitizer entfernt nichts)', () => {
    for (const lang of LANGS) {
      for (const slug of FEATURE_SLUGS) {
        TestBed.resetTestingModule();
        const host = mount(lang, slug).nativeElement as HTMLElement;
        const expected = document.createElement('div');
        expected.innerHTML = renderFeatureBody(lang, slug, tournamentSiteUrl());
        expect(host.querySelector('.rh-landing-host')!.innerHTML).withContext(`${lang}/${slug}`).toBe(expected.innerHTML);
        expect(host.querySelector('h1')!.textContent).toBe(FEATURE_PAGES[lang][slug].heading);
      }
    }
  });

  it('hält „chess-results.com“ im Fließtext zusammen und schreibt „Lichess“ groß', () => {
    for (const lang of LANGS) {
      const box = document.createElement('div');
      box.innerHTML = renderFeatureBody(lang, 'live-boards', tournamentSiteUrl());
      const kept = Array.from(box.querySelectorAll('.rh-nowrap')).filter(e => e.textContent === 'chess-results.com').length;
      expect(kept).withContext(lang).toBeGreaterThan(0);
      expect(box.textContent!.split('chess-results.com').length - 1).withContext(lang).toBe(kept);
    }
    expect(JSON.stringify(FEATURE_PAGES)).not.toMatch(/\blichess\b(?!\.org)/);
  });

  it('der Sprachhinweis fluchtet mit der Lesespalte', () => {
    localStorage.removeItem(LANG_HINT_KEY);
    spyOnProperty(navigator, 'languages', 'get').and.returnValue(['de-AT']);
    const host = mount('en', 'woodpecker').nativeElement as HTMLElement;
    for (const width of [390, 1366]) {
      inFrame(host, width, root => {
        const [bar, text] = ['.rh-lang-hint', '.rh-feature article'].map(s => root.querySelector(s)!.getBoundingClientRect());
        expect(bar.left).withContext(`${width}`).toBeCloseTo(text.left, 0);
        expect(bar.right).withContext(`${width}`).toBeCloseTo(text.right, 0);
      });
    }
  });

  it('nennt den Regler wie die App: „Rechentiefe des Computers“, nicht „Stockfish-Tiefe“', () => {
    expect(JSON.stringify(FEATURE_PAGES)).not.toMatch(/Stockfish[- ](Tiefe|depth)/i);
  });

  // DESIGN 6, Glossar: diese Texte stehen im Quelltext, die Wache über en.json (d4-partien-texte.spec) sieht sie nicht.
  it('englisch „log in“, nie „sign in“', () => {
    expect(JSON.stringify(FEATURE_PAGES.en)).not.toMatch(/\bsign(ed|ing|s)?[ -](in|out)\b|\blogout\b/i);
  });

  it('Angemeldete sehen am Ende genau einen Knopf zur Funktion, keine Konto-Aufforderung', () => {
    for (const lang of LANGS) {
      for (const slug of FEATURE_SLUGS) {
        TestBed.resetTestingModule();
        const host = mount(lang, slug, { userId: 1, token: 't' }).nativeElement as HTMLElement;
        const ctx = `${lang}/${slug}`;
        expect(host.querySelector('a[href="/register"], a[href="/login"]')).withContext(ctx).toBeNull();
        const buttons = [...host.querySelectorAll<HTMLAnchorElement>('.rh-feature-cta a')];
        expect(buttons.length).withContext(ctx).toBe(1);
        expect(host.querySelector('.rh-feature-cta p')).withContext(ctx).toBeNull();
        const [href, label] = slug === 'live-boards'
          ? [tournamentSiteUrl(), FEATURE_COMMON[lang].tournament]
          : [FEATURE_APP_PATH[slug], FEATURE_COMMON[lang].open[slug]];
        expect(buttons[0].getAttribute('href')).withContext(ctx).toBe(href);
        expect(buttons[0].textContent).withContext(ctx).toBe(label);
      }
    }
  });

  it('wechselt auf den Weg zur Funktion, sobald die Anmeldung nach dem Start fertig wird', () => {
    const fixture = mount('de', 'woodpecker');
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('a[href="/register"]')).not.toBeNull();
    user$.next({ userId: 1, token: 't' });
    fixture.detectChanges();
    expect(host.querySelector('a[href="/register"]')).toBeNull();
    expect(host.querySelector('.rh-feature-cta a')!.getAttribute('href')).toBe('/woodpecker');
  });

  it('setzt Titel und Beschreibung und gibt den App-Titel beim Verlassen zurück', () => {
    const fixture = mount('de', 'worksheets');
    TestBed.tick();
    expect(TestBed.inject(Title).getTitle()).toBe(FEATURE_PAGES.de.worksheets.pageTitle);
    expect(TestBed.inject(Meta).getTag('name="description"')!.content).toBe(FEATURE_PAGES.de.worksheets.description);
    fixture.destroy();
    expect(TestBed.inject(Title).getTitle()).toBe(APP_TITLE);
  });

  it('gibt interne Links an den Router, die Turnierseite bleibt ein normaler Link', () => {
    const host = mount('en', 'live-boards').nativeElement as HTMLElement;
    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    const recorder = (e: Event) => e.preventDefault();
    document.addEventListener('click', recorder);
    try {
      const click = (a: Element) => {
        const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
        a.dispatchEvent(e);
      };
      click(host.querySelector('a[href="/features/woodpecker"]')!);
      expect(nav).toHaveBeenCalledOnceWith('/features/woodpecker');
      click(host.querySelector(`a[href="${tournamentSiteUrl()}"]`)!);
      expect(nav).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('click', recorder);
    }
  });

  it('featureSlugMatch lässt nur bekannte Slugs durch', () => {
    const seg = (...p: string[]) => p.map(x => new UrlSegment(x, {}));
    const run = (s: UrlSegment[]) => TestBed.runInInjectionContext(() => featureSlugMatch({} as Route, s, {} as PartialMatchRouteSnapshot));
    expect(run(seg('features', 'woodpecker'))).toBeTrue();
    expect(run(seg('de', 'features', 'endless-puzzles'))).toBeTrue();
    expect(run(seg('features', 'ebooks'))).toBeFalse();
    expect(run(seg('features'))).toBeFalse();
  });
});

describe('feature-pages (Inhalt)', () => {
  it('jede Seite: 400–700 Wörter, 3–5 FAQ, 2–3 Bilder mit Alternativtext, Beschreibung ≤ 160 Zeichen', () => {
    for (const lang of LANGS) {
      for (const slug of FEATURE_SLUGS) {
        const t = FEATURE_PAGES[lang][slug];
        const ctx = `${lang}/${slug}`;
        const words = featureWordCount(lang, slug);
        expect(words).withContext(ctx).toBeGreaterThanOrEqual(400);
        expect(words).withContext(ctx).toBeLessThanOrEqual(700);
        expect(t.faq.length).withContext(ctx).toBeGreaterThanOrEqual(3);
        expect(t.faq.length).withContext(ctx).toBeLessThanOrEqual(5);
        expect(FEATURE_IMAGES[slug].length).withContext(ctx).toBeGreaterThanOrEqual(2);
        expect(FEATURE_IMAGES[slug].length).withContext(ctx).toBeLessThanOrEqual(3);
        expect(t.images.length).withContext(ctx).toBe(FEATURE_IMAGES[slug].length);
        expect(t.images.every(a => a.trim().length > 10)).withContext(ctx).toBeTrue();
        expect(t.description.length).withContext(ctx).toBeLessThanOrEqual(160);
      }
    }
  });

  it('beide Sprachen gleich gegliedert', () => {
    for (const slug of FEATURE_SLUGS) {
      const en = FEATURE_PAGES.en[slug];
      const de = FEATURE_PAGES.de[slug];
      expect(de.steps.length).withContext(slug).toBe(en.steps.length);
      expect(de.faq.length).withContext(slug).toBe(en.faq.length);
      expect(de.images.length).withContext(slug).toBe(en.images.length);
    }
  });

  it('nennt die E-Book-Bibliothek nicht; Englisch britisch (DESIGN.md 6)', () => {
    const all = JSON.stringify(FEATURE_PAGES);
    expect(all).not.toMatch(/\be-?book|EPUB|Verlag|publisher/i);
    expect(JSON.stringify(FEATURE_PAGES.en)).not.toMatch(/analyz/i);
  });

  it('Pfade: Englisch ohne Präfix, Deutsch unter /de', () => {
    expect(featurePath('en', 'woodpecker')).toBe('/features/woodpecker');
    expect(featurePath('de', 'woodpecker')).toBe('/de/features/woodpecker');
    expect(isFeatureSlug('live-boards')).toBeTrue();
    expect(isFeatureSlug('ebooks')).toBeFalse();
  });

  it('Abschluss: „ohne Konto ausprobieren“ nur, wo es ohne Konto geht; Turnierseite verlinkt', () => {
    expect(FEATURE_CTA['endless-puzzles']).toEqual({ kind: 'try', href: '/puzzles/endless' });
    expect(renderFeatureBody('en', 'endless-puzzles', tournamentSiteUrl())).toContain('href="/puzzles/endless"');
    expect(renderFeatureBody('de', 'woodpecker', tournamentSiteUrl())).toContain('href="/register"');
    expect(renderFeatureBody('de', 'live-boards', tournamentSiteUrl())).toContain(`href="${tournamentSiteUrl()}"`);
  });

  it('FAQ als FAQPage-JSON-LD mit allen Fragen', () => {
    const ld = featureFaqJsonLd('de', 'worksheets') as { '@type': string; mainEntity: { name: string }[] };
    expect(ld['@type']).toBe('FAQPage');
    expect(ld.mainEntity.map(q => q.name)).toEqual(FEATURE_PAGES.de.worksheets.faq.map(f => f.q));
  });

  it('Bilder mit Breite/Höhe (kein Springen) und ohne Sanitizer-fremde Attribute', () => {
    const html = renderFeatureBody('en', 'woodpecker', tournamentSiteUrl());
    expect(html).toMatch(/<img src="\/landing\/woodpecker-1\.(webp|png)" alt="[^"]+" width="\d+" height="\d+">/);
    expect(html).not.toMatch(/loading=|data-|\sid=/);
  });
});
