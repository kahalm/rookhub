import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { HelpComponent, MENU_HELP } from './help.component';
import { REPCHECK_CHROME_URL, REPCHECK_FIREFOX_URL } from '../../core/community';

describe('HelpComponent', () => {
  function build(fragment: string | null = null): HelpComponent {
    // Nur die im Component genutzte snapshot.fragment-Eigenschaft mocken.
    const route = { snapshot: { fragment } } as unknown as ActivatedRoute;
    return new HelpComponent(route);
  }

  let component: HelpComponent;

  beforeEach(() => {
    component = build();
  });

  it('listet alle Hilfe-Abschnitte mit eindeutigen Ids und je einem Icon', () => {
    expect(component.sections.length).toBeGreaterThan(0);
    const ids = component.sections.map(s => s.id);
    expect(new Set(ids).size).toBe(ids.length); // keine Duplikate
    // Material-Symbolnamen, keine Emoji (DESIGN 3.5).
    component.sections.forEach(s => expect(s.icon).withContext(s.id).toMatch(/^[a-z0-9_]+$/));
    // Kernbereiche müssen abgedeckt sein
    ['welcome', 'tournaments', 'puzzles', 'trainingGoals', 'privacy', 'extension'].forEach(id =>
      expect(ids).toContain(id),
    );
  });

  /** Die vier Sprachen, in denen die Hilfeseite gepflegt wird (der Rest fällt auf en zurück). */
  async function helpTexts(lang: string): Promise<Record<string, { t: string; p: string[] }>> {
    for (const url of [`/i18n/${lang}.json`, `/base/i18n/${lang}.json`]) {
      const res = await fetch(url);
      if (res.ok) return (await res.json())['help']['s'];
    }
    throw new Error(`i18n/${lang}.json nicht gefunden`);
  }

  it('jeder Menüeintrag zeigt auf einen vorhandenen Hilfe-Abschnitt (UX-011)', () => {
    const ids = new Set(component.sections.map(s => s.id));
    for (const [key, section] of Object.entries(MENU_HELP)) {
      expect(ids.has(section)).withContext(`${key} → ${section}`).toBeTrue();
    }
    // Die Menüpunkte seit etwa v0.5xx haben einen EIGENEN Abschnitt, nicht nur einen Verweis.
    ['guess', 'endgames', 'games', 'reconstruct', 'worksheets', 'leaderboards', 'chessable'].forEach(id =>
      expect(ids).toContain(id),
    );
  });

  it('jeder Abschnitt hat Titel und Absätze in en/de/hr/hu (UX-011)', async () => {
    for (const lang of ['en', 'de', 'hr', 'hu']) {
      const s = await helpTexts(lang);
      for (const { id } of component.sections) {
        expect(s[id]?.t).withContext(`${lang}: help.s.${id}.t`).toBeTruthy();
        expect(Array.isArray(s[id]?.p) && s[id].p.length > 0 && s[id].p.every(x => !!x))
          .withContext(`${lang}: help.s.${id}.p`).toBeTrue();
      }
    }
  });

  it('beschreibt keine Bedienelemente, die es in der Leiste nicht mehr gibt (UX-011)', async () => {
    // Design, Sprache, Konto und Info liegen im ☰-Menü; die Turnierliste lebt auf der Turnierseite.
    const stale: Record<string, string[]> = {
      en: ['sun/moon', 'globe icon', 'person icon', 'info icon', 'tournament list', 'no server'],
      de: ['Sonne/Mond', 'Globus-Symbol', 'Personen-Symbol', 'Info-Symbol', 'Turnierliste', 'ohne Server'],
      hr: ['sunca/mjeseca', 'globusa', 'ikona osobe', 'ikone informacija', 'popisu turnira', 'bez poslužitelja'],
      hu: ['nap/hold', 'földgömb', 'személy ikon', 'info-ikon', 'versenylistá', 'szerver nélkül'],
    };
    for (const [lang, phrases] of Object.entries(stale)) {
      for (const [id, sec] of Object.entries(await helpTexts(lang))) {
        const text = [sec.t, ...(sec.p ?? [])].join(' ');
        for (const phrase of phrases) {
          expect(text.includes(phrase)).withContext(`${lang}: help.s.${id} nennt „${phrase}“`).toBeFalse();
        }
      }
    }
  });

  it('bewirbt kein Userscript mehr und nennt die Store-Seiten über die Konstanten (F5-015)', async () => {
    for (const lang of ['en', 'de', 'hr', 'hu']) {
      let raw = '';
      for (const url of [`/i18n/${lang}.json`, `/base/i18n/${lang}.json`]) {
        const res = await fetch(url);
        if (res.ok) { raw = await res.text(); break; }
      }
      // Das Tampermonkey-Userscript ist seit 2026-09-20 entfernt; der raw.githubusercontent-Link lieferte 404.
      expect(raw).withContext(lang).not.toMatch(/userscript|tampermonkey|raw\.githubusercontent|\.user\.js/i);
      const ext = (await helpTexts(lang))['extension'].p.join(' ');
      expect(ext).withContext(lang).toContain('{{chromeUrl}}');
      expect(ext).withContext(lang).toContain('{{firefoxUrl}}');
      expect(ext).withContext(lang).not.toMatch(/chromewebstore|addons\.mozilla/);
    }
  });

  it('setzt die Store-Adressen in die Absätze ein (F5-015)', async () => {
    await TestBed.configureTestingModule({
      imports: [HelpComponent],
      providers: [provideRouter([]), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { help: { s: { extension: { t: 'RepCheck', p: ['Chrome: {{chromeUrl}} · Firefox: {{firefoxUrl}}'] } } } });
    translate.use('en');
    const fixture = TestBed.createComponent(HelpComponent);
    fixture.detectChanges();
    const hrefs = [...(fixture.nativeElement as HTMLElement).querySelectorAll('#extension mat-card-content p a')]
      .map(a => a.getAttribute('href'));
    expect(hrefs).toEqual([REPCHECK_CHROME_URL, REPCHECK_FIREFOX_URL]);
  });

  it('linkify() macht aus [Text](url) einen Link mit sprechendem Text (UX-013)', () => {
    const html = component.linkify('Im [Chrome Web Store](https://chromewebstore.google.com/detail/abc) und [<b>x</b>](https://a.example/p).');
    expect(html).toContain('<a href="https://chromewebstore.google.com/detail/abc" target="_blank" rel="noopener noreferrer">Chrome Web Store</a>');
    expect(html).not.toContain('>https://chromewebstore');
    // Markup im Linktext bleibt escaped, der Satzpunkt hinter der Klammer außerhalb.
    expect(html).toContain('>&lt;b&gt;x&lt;/b&gt;</a>.');
  });

  it('keine lange Roh-Adresse als Linktext in den Hilfetexten (UX-013)', async () => {
    for (const lang of ['en', 'de', 'hr', 'hu']) {
      for (const [id, sec] of Object.entries(await helpTexts(lang))) {
        for (const p of sec.p ?? []) {
          const outsideLinks = p.replace(/\[[^\]]+\]\([^)]+\)/g, '');
          expect(outsideLinks).withContext(`${lang}: help.s.${id}`).not.toMatch(/https?:\/\/\S{33,}|\{\{\w+Url\}\}/);
        }
      }
    }
  });

  it('eine lange Adresse macht die Seite am Handy nicht breiter (UX-013)', async () => {
    await TestBed.configureTestingModule({
      imports: [HelpComponent],
      providers: [provideRouter([]), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const translate = TestBed.inject(TranslateService);
    const longUrl = 'https://raw.githubusercontent.com/example/' + 'a'.repeat(120) + '/file.js';
    translate.setTranslation('en', { help: { s: { extension: { t: 'RepCheck', p: [`Siehe ${longUrl} danach.`] } } } });
    translate.use('en');
    const fixture = TestBed.createComponent(HelpComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '390px';
    fixture.detectChanges();
    const p = host.querySelector('#extension mat-card-content p') as HTMLElement;
    expect(getComputedStyle(p).overflowWrap).toBe('anywhere');
    expect(p.scrollWidth).toBeLessThanOrEqual(p.clientWidth + 1);
  });

  describe('Inhaltsverzeichnis und „Nach oben“ (UX-012)', () => {
    async function render() {
      await TestBed.configureTestingModule({
        imports: [HelpComponent],
        providers: [provideRouter([]), provideTranslateService({ fallbackLang: 'en' })],
      }).compileComponents();
      const fixture = TestBed.createComponent(HelpComponent);
      fixture.detectChanges();
      return { fixture, el: fixture.nativeElement as HTMLElement, cmp: fixture.componentInstance };
    }

    it('jeder Eintrag ist ein echter Link mit Adresse #abschnitt und ≥ 44 px hoch', async () => {
      const { el, cmp, fixture } = await render();
      cmp.tocOpen.set(true);                           // unter 1280 px zugeklappt (d2-rk-help-inhalt-vorlauf)
      fixture.detectChanges();
      const links = [...el.querySelectorAll<HTMLAnchorElement>('.help-toc a')];
      expect(links.length).toBe(cmp.sections.length);
      links.forEach((a, i) => {
        // Mit href ist der Eintrag ein Tab-Stopp, wird als Link angesagt und lässt sich kopieren.
        expect(a.getAttribute('href')).toMatch(new RegExp(`#${cmp.sections[i].id}$`));
        expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      });
    });

    it('„Nach oben“ ist ein Knopf (Tastatur) mit ≥ 44 px Trefferfläche', async () => {
      const { el, cmp, fixture } = await render();
      cmp.sections.forEach(s => cmp.expand(s.id));   // steht im aufgeklappten Teil
      fixture.detectChanges();
      const backs = [...el.querySelectorAll<HTMLElement>('.back-top')];
      expect(backs.length).toBe(cmp.sections.length);
      for (const b of backs) {
        expect(b.tagName).toBe('BUTTON');
        expect(b.getAttribute('type')).toBe('button');
        expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      }
    });

    it('Klick scrollt zum Abschnitt und gibt ihm den Fokus; Strg-Klick (neuer Tab) nicht', async () => {
      const { el, cmp } = await render();
      const spy = spyOn(cmp, 'scrollTo').and.callThrough();
      const link = el.querySelector<HTMLAnchorElement>('.help-toc a[href$="#extension"]')!;
      link.addEventListener('click', e => e.preventDefault());   // der Testlauf soll nirgendwohin navigieren
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
      expect(spy).not.toHaveBeenCalled();
      link.click();
      expect(spy).toHaveBeenCalledWith('extension');
      expect(document.activeElement).toBe(el.querySelector('#extension'));
      el.querySelector<HTMLButtonElement>('#extension .back-top')!.click();
      expect(document.activeElement).toBe(el.querySelector('#help-toc'));
    });
  });

  // UI-Sweep 2026-10-11, Runde d2 „Erster Blick und Scrollen“
  describe('Verzeichnis und Abschnitte zugeklappt (d2-rk-help-inhalt-vorlauf, d2-rk-help-seitenlaenge)', () => {
    async function render(wide: boolean) {
      spyOn(window, 'matchMedia').and.callFake((q: string) =>
        ({ matches: wide && q.includes('1280'), media: q } as MediaQueryList));
      await TestBed.configureTestingModule({
        imports: [HelpComponent],
        providers: [provideRouter([]), provideTranslateService({ fallbackLang: 'en' })],
      }).compileComponents();
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('en', { help: { tocCount: '{{count}} topics', s: {
        welcome: { t: 'Welcome', p: ['First line.', 'Second paragraph.'] },
      } } });
      translate.use('en');
      const fixture = TestBed.createComponent(HelpComponent);
      fixture.detectChanges();
      return { fixture, el: fixture.nativeElement as HTMLElement, cmp: fixture.componentInstance };
    }

    it('unter 1280 px ist das Verzeichnis zugeklappt und nennt die Zahl der Themen', async () => {
      const { el, cmp } = await render(false);
      const details = el.querySelector<HTMLDetailsElement>('.help-toc details')!;
      expect(details.open).toBeFalse();
      expect(el.querySelector('.help-toc summary')!.textContent).toContain(`${cmp.sections.length} topics`);
    });

    // Runde z2 (z2-rk-help-toc): ab 1280 px schlichte Überschrift ohne Aufklapper, alle Einträge sichtbar.
    it('ab 1280 px steht das Verzeichnis offen daneben — ohne Aufklapper', async () => {
      const { el, cmp } = await render(true);
      expect(el.querySelector('.help-toc details')).toBeNull();
      expect(el.querySelector('.help-toc h2#help-toc.toc-head')).not.toBeNull();
      expect(el.querySelectorAll('.help-toc a').length).toBe(cmp.sections.length);
    });

    it('ab 1280 px hebt das Verzeichnis den sichtbaren Abschnitt hervor (aria-current)', async () => {
      const { el, cmp, fixture } = await render(true);
      cmp.setActive('welcome');
      fixture.detectChanges();
      const a = el.querySelector<HTMLAnchorElement>('.help-toc a[href$="#welcome"]')!;
      expect(a.getAttribute('aria-current')).toBe('true');
      expect(a.classList).toContain('current');
      expect(el.querySelectorAll('.help-toc a[aria-current]').length).toBe(1);
    });

    // Runde z2 (z2-rk-help-vorschau): zugeklappt nur der erste Satz; aufgeklappt der ganze Absatz.
    it('zeigt zugeklappt nur den ersten Satz als Vorschau', async () => {
      const { cmp } = await render(false);
      expect(cmp.firstSentence('Registrieren kannst du dich per Discord. Danach geht es weiter.'))
        .toBe('Registrieren kannst du dich per Discord.');
      expect(cmp.firstSentence('Das geht z. B. so und noch viel mehr. Rest.')).toBe('Das geht z. B. so und noch viel mehr.');
      expect(cmp.firstSentence('Ohne Satzende')).toBe('Ohne Satzende');
    });

    // Runde z2 (z2-rk-help-pfeil): ▾ steht in jeder Karte am rechten Rand, auch bei kurzem Titel.
    it('setzt den Aufklapp-Pfeil unabhängig von der Titellänge an den rechten Rand', async () => {
      const { el, fixture } = await render(false);
      const host = fixture.nativeElement as HTMLElement;
      host.style.display = 'block';
      host.style.width = '900px';   // Karma-Fenster ist breit (Spalten-Layout): Karte ≈ 580 px
      document.body.appendChild(host);
      fixture.detectChanges();
      const card = el.querySelector<HTMLElement>('#welcome')!;
      const toggle = card.querySelector<HTMLElement>('.sec-toggle')!;
      const chev = toggle.querySelector<HTMLElement>('.chev')!;
      const head = card.querySelector<HTMLElement>('.sec-head')!;
      expect(Math.round(toggle.getBoundingClientRect().width)).toBe(Math.round(head.getBoundingClientRect().width - 32));
      expect(Math.round(chev.getBoundingClientRect().right)).toBe(Math.round(toggle.getBoundingClientRect().right));
      // Je Abschnitt dasselbe Symbol im Kopf und im Verzeichnis.
      const names = (sel: string) => Array.from(el.querySelectorAll(sel)).map(n => n.textContent!.trim());
      expect(names('.sec-toggle > mat-icon.sec-icon[aria-hidden=true]')).toEqual(fixture.componentInstance.sections.map(s => s.icon));
      expect(names('.help-toc a > mat-icon.toc-icon[aria-hidden=true]')).toEqual(fixture.componentInstance.sections.map(s => s.icon));
      // Titel untereinander bündig.
      const lefts = Array.from(el.querySelectorAll('.sec-name')).map(n => Math.round(n.getBoundingClientRect().left));
      expect(new Set(lefts).size).toBe(1);
      host.remove();
    });

    it('Abschnitte zeigen zugeklappt Titel und erste Zeile; der Kopf klappt auf (aria-expanded)', async () => {
      const { el, fixture } = await render(false);
      const card = el.querySelector<HTMLElement>('#welcome')!;
      const toggle = card.querySelector<HTMLButtonElement>('.sec-toggle')!;
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(card.querySelector('p.lead.teaser')!.textContent).toContain('First line.');
      expect(card.querySelector('.more')!.getAttribute('hidden')).toBe('until-found');
      toggle.click();
      fixture.detectChanges();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(card.querySelector('.more')!.hasAttribute('hidden')).toBeFalse();
      expect(card.querySelector('p.lead.teaser')).toBeNull();
    });

    it('ein Sprung aus dem Verzeichnis (oder #anker) klappt den Zielabschnitt auf', async () => {
      const { el, cmp, fixture } = await render(false);
      cmp.scrollTo('welcome');
      fixture.detectChanges();
      expect(el.querySelector('#welcome .sec-toggle')!.getAttribute('aria-expanded')).toBe('true');
      expect(el.querySelector('#welcome .more')!.textContent).toContain('Second paragraph.');
    });

    // Runde z1 (z1-rk-help-toc-verborgen): die klebende Spalte endete am Laptop glatt nach 13 von 27 Themen.
    it('in sich scrollendes Verzeichnis: „mehr darunter“ (.more), solange nicht ans Ende gescrollt', async () => {
      const { el, cmp, fixture } = await render(false);
      cmp.tocOpen.set(true);
      fixture.detectChanges();
      const nav = el.querySelector<HTMLElement>('nav.help-toc')!;
      nav.style.maxHeight = '120px';
      nav.style.overflowY = 'auto';
      cmp.updateTocMore();
      fixture.detectChanges();
      expect(nav.classList).toContain('more');
      nav.scrollTop = nav.scrollHeight;
      nav.dispatchEvent(new Event('scroll'));
      fixture.detectChanges();
      expect(nav.classList).not.toContain('more');
      nav.style.maxHeight = '';
      cmp.updateTocMore();
      fixture.detectChanges();
      expect(nav.classList).not.toContain('more');
    });

    it('Absätze höchstens 68ch breit (d2-rk-help-line)', async () => {
      const { el, cmp, fixture } = await render(false);
      cmp.expand('welcome');                             // zugeklappt ist die Vorschau absichtlich ohne Grenze (z2)
      fixture.detectChanges();
      expect(getComputedStyle(el.querySelector('#welcome p.lead')!).maxWidth).not.toBe('none');
    });
  });

  it('asParagraphs() normalisiert Array, String und Leerwert', () => {
    expect(component.asParagraphs(['a', 'b'])).toEqual(['a', 'b']);
    expect(component.asParagraphs('einzeln')).toEqual(['einzeln']);
    expect(component.asParagraphs(null)).toEqual([]);
    expect(component.asParagraphs(undefined)).toEqual([]);
  });

  it('linkify() wandelt http(s)-URLs in klickbare Links (target=_blank, rel=noopener)', () => {
    const html = component.linkify('Siehe https://github.com/kahalm/repcheck und https://addons.mozilla.org/de/firefox/addon/repcheck/ danach.');
    expect(html).toContain('<a href="https://github.com/kahalm/repcheck" target="_blank" rel="noopener noreferrer">https://github.com/kahalm/repcheck</a>');
    expect(html).toContain('<a href="https://addons.mozilla.org/de/firefox/addon/repcheck/" target="_blank" rel="noopener noreferrer">');
  });

  it('linkify() lässt den abschließenden Satzpunkt außerhalb des Links', () => {
    const html = component.linkify('Import via https://raw.githubusercontent.com/kahalm/repcheck/master/repcheck.user.js.');
    expect(html).toContain('repcheck.user.js" target="_blank"');
    expect(html).toContain('</a>.');
  });

  it('linkify() escaped HTML und lässt linkfreien Text unverändert', () => {
    expect(component.linkify('a < b & c')).toBe('a &lt; b &amp; c');
    expect(component.linkify('kein Link hier')).toBe('kein Link hier');
  });

  it('scrollt bei vorhandenem Fragment (Deep-Link /help#extension) zum Abschnitt', () => {
    jasmine.clock().install();
    const withFragment = build('extension');
    const spy = spyOn(withFragment, 'scrollTo');
    withFragment.ngAfterViewInit();
    jasmine.clock().tick(1);
    expect(spy).toHaveBeenCalledWith('extension');
    jasmine.clock().uninstall();
  });

  it('scrollt ohne Fragment nicht', () => {
    const spy = spyOn(component, 'scrollTo');
    component.ngAfterViewInit();
    expect(spy).not.toHaveBeenCalled();
  });
});
