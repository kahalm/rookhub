import { atWindowWidth } from '@rh/testing/window-width';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { HandoffService } from '@rh/core/handoff.service';
import { AuthService } from '@rh/core/auth.service';
import { EinkService } from '@rh/core/eink.service';
import { LocaleService } from '@rh/core/locale.service';
import { ThemeService } from '@rh/core/theme.service';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '@rh/testing/contrast';
import { TurnierNavbarComponent } from './turnier-navbar.component';

/**
 * Die Kopfzeile der Turnierseite am Handy. Gemeldet (360/375/414px): die Toolbar war rund 670px
 * breit — drei Textlinks plus RookHub, Design, Sprache und Anmelden in einer Zeile ohne Umbruch —
 * die GANZE Seite scrollte seitwaerts, Anmelden und Sprachwechsel lagen ausserhalb des Schirms.
 *
 * Der Bruch haengt an einer Media-Query, und die misst den VIEWPORT, nicht den Host. Karma
 * startet Chrome mit 800px; deshalb wird hier das Karma-iframe selbst schmal gestellt — jedes
 * Fenster hat seinen eigenen Viewport, und der des iframes ist dann 360px breit.
 */
describe('TurnierNavbarComponent', () => {
  const PARTNER = 'https://rookhub.test';

  /** loggedIn: die drei Wege gibt es nur angemeldet (UX-038); ausgeloggt steht „Anmelden“ als Textknopf in der Zeile. */
  function setup(partnerUrl: string | null, loggedIn = false, eink = false): ComponentFixture<TurnierNavbarComponent> {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [TurnierNavbarComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        // Auf localhost gibt es keine Schwesterseite — mit Partner ist die Zeile am laengsten.
        { provide: HandoffService, useValue: { partnerUrl, jump: () => Promise.resolve() } },
        ...(eink ? [{ provide: EinkService, useValue: { enabled: signal(true) } }] : []),
        ...(loggedIn ? [{ provide: AuthService, useValue:
          { isLoggedIn: true, isAdmin: false, currentUser: { username: 'tester' }, logout: () => {} } }] : []),
      ],
    });
    const fixture = TestBed.createComponent(TurnierNavbarComponent);
    fixture.detectChanges();
    return fixture;
  }

  /** Viewport des Test-Dokuments (das Karma-iframe) auf Handybreite stellen; Rueckgabe = zuruecksetzen. */
  async function narrowViewport(width: number): Promise<() => void> {
    const frame = window.frameElement as HTMLElement | null;
    // Ohne iframe (Karma-Debug-Seite im Hauptfenster) ist der Viewport nicht verstellbar —
    // dann ehrlich aussetzen statt gegen 800px zu messen.
    if (!frame) pending('Karma laeuft nicht im iframe — der Viewport laesst sich nicht verstellen');
    const prev = frame!.style.width;
    frame!.style.width = `${width}px`;
    // Ein Frame abwarten, damit der Eltern-Layout die neue Breite an das iframe durchreicht.
    await new Promise<void>(r => requestAnimationFrame(() => r()));
    expect(window.innerWidth).withContext('Viewport nicht verstellt').toBeLessThanOrEqual(width);
    return () => { frame!.style.width = prev; };
  }

  function overlayItems(): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>('.cdk-overlay-container [mat-menu-item]'));
  }

  it('passt bei 360px in die Zeile — nichts laeuft seitwaerts ueber', async () => {
    const restore = await narrowViewport(360);
    try {
      const fixture = setup(PARTNER);
      const host = fixture.nativeElement as HTMLElement;
      host.style.width = '360px';
      host.style.display = 'block';
      fixture.detectChanges();

      const toolbar = host.querySelector('mat-toolbar') as HTMLElement;
      expect(toolbar).withContext('Toolbar gerendert').toBeTruthy();
      // Gegen den Ist-Stand vor der Reparatur: 671 > 360.
      expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);

      // Das ☰ ist da, die Textlinks sind weg; Anmelden bleibt als die eine Aktion in der Zeile.
      // (Gaeste haben seit 0.643.0 den Kalender-Link — am Handy steht er wie alle Textlinks nur im ☰.)
      const menuBtn = host.querySelector('button[aria-label="nav.menu"]') as HTMLElement;
      expect(getComputedStyle(menuBtn).display).not.toBe('none');
      const links = host.querySelector('.links') as HTMLElement | null;
      expect(links === null || getComputedStyle(links).display === 'none').toBeTrue();
      const login = host.querySelector('a[href^="/login"]') as HTMLElement;   // mit returnUrl (UX-020)
      expect(getComputedStyle(login).display).not.toBe('none');
    } finally {
      restore();
    }
  });

  it('angemeldet bei 360px: die Textlinks sind in der Zeile ausgeblendet, die Zeile laeuft nicht ueber', async () => {
    const restore = await narrowViewport(360);
    try {
      const fixture = setup(PARTNER, true);
      const host = fixture.nativeElement as HTMLElement;
      host.style.width = '360px';
      host.style.display = 'block';
      fixture.detectChanges();
      const toolbar = host.querySelector('mat-toolbar') as HTMLElement;
      expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
      expect(getComputedStyle(host.querySelector('.links') as HTMLElement).display).toBe('none');
    } finally {
      restore();
    }
  });

  it('das ☰-Menue traegt die drei Wege, den RookHub-Sprung, Design und Sprache', () => {
    const fixture = setup(PARTNER, true);
    const host = fixture.nativeElement as HTMLElement;
    const trigger = host.querySelector('button[aria-label="nav.menu"]') as HTMLButtonElement;
    expect(trigger).withContext('☰ fehlt').toBeTruthy();

    trigger.click();
    fixture.detectChanges();
    const items = overlayItems();
    const hrefs = items.map(i => i.getAttribute('href')).filter(Boolean);
    expect(hrefs).toEqual(['/tournaments/calendar', '/tournaments', '/tournaments/history']);
    const texts = items.map(i => i.textContent ?? '');
    // Uebersetzungen sind im Test nicht geladen — die Pipe liefert die Schluessel.
    expect(texts.some(t => t.includes('turnier.toRookHub'))).withContext('RookHub-Sprung').toBeTrue();
    expect(texts.some(t => t.includes('nav.language'))).withContext('Sprache als Untermenue').toBeTrue();
    // Design als Untermenü: benannt nach der Sache, nicht nach dem Zustand.
    expect(texts.some(t => t.trim() === 'nav.theme')).withContext('Design').toBeTrue();
    // DESIGN 5.5: ein Symbol traegt nur das externe Ziel.
    expect(items.filter(i => i.querySelector('mat-icon')).map(i => i.querySelector('mat-icon')!.textContent!.trim())).toEqual(['open_in_new']);
    expect(items.find(i => i.querySelector('mat-icon'))!.textContent).toContain('turnier.toRookHub');
    // Anmelden gehoert NICHT ins Menue — es bleibt als Knopf in der Zeile.
    expect(hrefs).not.toContain('/login');

    trigger.click();
    fixture.detectChanges();
  });

  /**
   * F6-019: Die Marke fuehrte auf /tournaments (die Merkliste), die Startseite ist aber der Kalender; die Merkliste
   * hiess „Turniere" und war neben „Meine Turniere" (dem Verlauf) nicht als „gemerkt" zu erkennen.
   */
  it('Marke fuehrt zur Startseite, die Merkliste heisst „Gemerkt", Kalender steht vorn (F6-019)', () => {
    const fixture = setup(null, true);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('a.brand')!.getAttribute('href')).toBe('/');

    const links = Array.from(host.querySelectorAll<HTMLAnchorElement>('nav.links a'));
    expect(links.map(a => a.getAttribute('href'))).toEqual(['/tournaments/calendar', '/tournaments', '/tournaments/history']);
    // Uebersetzungen sind nicht geladen — die Pipe liefert die Schluessel.
    expect(links.map(a => a.textContent?.trim())).toEqual(['nav.tournamentCalendar', 'nav.tournamentBookmarks', 'nav.tournamentHistory']);

    const trigger = host.querySelector('button[aria-label="nav.menu"]') as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();
    const bookmarks = overlayItems().find(i => i.getAttribute('href') === '/tournaments')!;
    expect(bookmarks.textContent).toContain('nav.tournamentBookmarks');
    trigger.click();
    fixture.detectChanges();
  });

  /**
   * F6-020/UX-073: Das Menue bot fest „EN/DE/HR" ohne Markierung. Die Startsprache kommt aber aus dem geteilten
   * Cookie, dem Geraet oder dem Browser und kann jede der 25 Sprachen sein — wer so auf Ungarisch kam, sah nicht,
   * was eingestellt ist, und fand nach einem Wechsel keinen Weg zurueck.
   */
  it('Sprachmenue: gepflegte Sprachen oben, darunter „Teilweise übersetzt“ mit Prozent (F8-009)', () => {
    const fixture = setup(null);
    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('mat-toolbar button.wide[aria-label="nav.language"]')!.click();
    fixture.detectChanges();
    const panel = document.querySelector('.cdk-overlay-container .mat-mdc-menu-content')!;
    const rows = Array.from(panel.children).map(e => e.textContent!.trim().replace(/^(check|translate)\s*/, ''));
    const head = rows.indexOf('nav.languagePartial');
    expect(rows.slice(0, head)).toEqual(['English', 'Deutsch', 'Hrvatski', 'Magyar']);
    expect(rows.slice(head + 1).length).toBe(21);
    expect(rows.slice(head + 1).every(r => /\(\d+\s?%\)$/.test(r))).withContext(rows.slice(head + 1).join(' | ')).toBeTrue();
  });

  it('Sprachmenue: alle Sprachen mit Eigenbezeichnung wie RookHub, Haken an der aktuellen (F6-020, UX-073)', () => {
    const fixture = setup(null);
    const locale = TestBed.inject(LocaleService);
    locale.applyUnsaved('hu');   // z. B. ueber das geteilte Cookie aus RookHub
    try {
      fixture.detectChanges();
      const trigger = (fixture.nativeElement as HTMLElement)
        .querySelector('mat-toolbar button.wide[aria-label="nav.language"]') as HTMLButtonElement;
      trigger.click();
      fixture.detectChanges();

      const items = overlayItems();
      expect(items.length).withContext('alle Sprachen').toBe(locale.languages.length);
      const icon = (i: HTMLElement) => i.querySelector('mat-icon')?.textContent?.trim();
      const magyar = items.find(i => i.textContent?.includes('Magyar'));
      expect(magyar).withContext('Ungarisch waehlbar').toBeTruthy();
      expect(icon(magyar!)).toBe('check');
      expect(items.filter(i => icon(i) === 'check').length).withContext('genau ein Haken').toBe(1);
      expect(items.some(i => i.textContent?.trim() === 'EN')).withContext('keine nackten Kuerzel').toBeFalse();

      const use = spyOn(locale, 'use');
      items.find(i => i.textContent?.includes('Deutsch'))!.click();
      expect(use).toHaveBeenCalledWith('de');
    } finally {
      locale.applyUnsaved('en');
    }
  });

  it('Sprachmenue: Haken als gewaehlter Eintrag gemeldet, kein Symbol an den uebrigen, Name getrennt vom Anteil', () => {
    const fixture = setup(null);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('mat-toolbar button.wide[aria-label="nav.language"]')!.click();
    fixture.detectChanges();
    const items = overlayItems();
    expect(items.every(i => i.getAttribute('role') === 'menuitemradio')).toBeTrue();
    expect(items.filter(i => i.getAttribute('aria-checked') === 'true').length).toBe(1);
    expect(new Set(items.map(i => i.querySelector('mat-icon')!.textContent!.trim()))).toEqual(new Set(['check', '']));
    expect(items.filter(i => i.classList.contains('lang-partial-item')).every(i => !!i.querySelector('bdi')?.textContent)).toBeTrue();
  });

  it('Design: Knopf in der Leiste oeffnet System/Hell/Dunkel mit Haken, die Wahl gilt sofort', () => {
    const fixture = setup(null);
    const theme = TestBed.inject(ThemeService);
    const set = spyOn(theme, 'setPreference');
    const btn = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('mat-toolbar button.theme-icon')!;
    expect(btn.getAttribute('aria-label')).toBe('nav.theme');
    btn.click();
    fixture.detectChanges();
    const options = overlayItems();
    expect(options.map(o => o.querySelector('span')!.textContent!.trim()))
      .toEqual(['profile.theme.system', 'profile.theme.light', 'profile.theme.dark']);
    const checked = options.filter(o => o.getAttribute('aria-checked') === 'true');
    expect(checked.map(o => o.textContent)).toEqual([jasmine.stringContaining('profile.theme.' + theme.preference)]);
    options[1].click();
    expect(set).toHaveBeenCalledOnceWith('light');
  });

  it('E-Ink-Modus: keine Design-Wahl, im ☰ steht der Grund', () => {
    const fixture = setup(null, false, true);
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('button.theme-icon')).toBeNull();
    host.querySelector<HTMLButtonElement>('button.narrow')!.click();
    fixture.detectChanges();
    expect(document.querySelector('.cdk-overlay-container .theme-menu-trigger')).toBeNull();
    expect(document.querySelector('.cdk-overlay-container .theme-eink-note')!.textContent).toContain('profile.theme.einkForcesLight');
  });

  it('Konto-Menue: der Benutzername ist kein gesperrter Eintrag', () => {
    const fixture = setup(null, true);
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button[aria-label="nav.account"]')!.click();
    fixture.detectChanges();
    const who = document.querySelector('.cdk-overlay-container .who')!;
    expect(who.textContent).toBe('tester');
    expect(who.hasAttribute('mat-menu-item')).toBeFalse();
    expect(overlayItems().some(i => i.getAttribute('aria-disabled') === 'true')).toBeFalse();
  });

  for (const dark of [false, true]) {
    it(`Benutzername und Menue-Ueberschriften ≥ 4,5:1 (${dark ? 'dunkel' : 'hell'})`, () => {
      const was = setDarkTheme(dark);
      const cleanup = mountWithComponentStyles(TurnierNavbarComponent,
        '<div class="who">tester</div><div class="lang-menu-label">Design</div>', 'var(--mat-sys-surface-container)');
      try {
        for (const sel of ['.who', '.lang-menu-label']) {
          expect(textContrast(document.querySelector(sel)!)).withContext(sel).toBeGreaterThanOrEqual(4.5);
        }
      } finally { cleanup(); setDarkTheme(was); }
    });
  }

  /**
   * UX-038: Links, die fuer Gaeste nur auf die Anmeldemaske fuehren, wirken tot — „Gemerkt" und „Meine Turniere"
   * bleiben deshalb angemeldet. Der KALENDER ist seit 0.643.0 ohne Anmeldung offen und steht auch fuer Gaeste da.
   */
  it('Gaeste sehen den Kalender, aber keine Wege, die ein Konto brauchen — in der Zeile und im ☰ (UX-038)', () => {
    const fixture = setup(PARTNER);
    const host = fixture.nativeElement as HTMLElement;
    const lineLinks = Array.from(host.querySelectorAll('.links a')).map(a => a.getAttribute('href'));
    expect(lineLinks).withContext('Textlinks fuer Gaeste').toEqual(['/tournaments/calendar']);
    expect(host.querySelector('a.brand')!.getAttribute('href')).toBe('/');

    const trigger = host.querySelector('button[aria-label="nav.menu"]') as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();
    const hrefs = overlayItems().map(i => i.getAttribute('href')).filter(Boolean);
    expect(hrefs.filter(h => h!.startsWith('/tournaments'))).toEqual(['/tournaments/calendar']);
    // Design und Sprache bleiben auch fuer Gaeste erreichbar.
    expect(overlayItems().some(i => i.textContent?.includes('nav.language'))).toBeTrue();
    trigger.click();
    fixture.detectChanges();
  });

  it('ohne Schwesterseite (localhost) fehlt der RookHub-Sprung auch im Menue', () => {
    const fixture = setup(null);
    const host = fixture.nativeElement as HTMLElement;
    const trigger = host.querySelector('button[aria-label="nav.menu"]') as HTMLButtonElement;

    trigger.click();
    fixture.detectChanges();
    expect(overlayItems().some(i => i.textContent?.includes('turnier.toRookHub'))).toBeFalse();

    trigger.click();
    fixture.detectChanges();
  });

  it('am Schreibtisch (Karma-Fenster, breiter als 768px) bleibt alles wie bisher in der Zeile', () => {
    if (window.innerWidth <= 768) { pending('Fenster schmaler als der Bruch'); return; }
    const fixture = setup(PARTNER, true);
    const host = fixture.nativeElement as HTMLElement;

    expect(getComputedStyle(host.querySelector('.links') as HTMLElement).display).toBe('flex');
    expect(getComputedStyle(host.querySelector('button[aria-label="nav.menu"]') as HTMLElement).display).toBe('none');
    // Der RookHub-Knopf zeigt am Schreibtisch Symbol UND Text.
    const rookhub = host.querySelector('mat-toolbar button.wide') as HTMLElement;
    expect(rookhub.textContent).toContain('turnier.toRookHub');
    expect(getComputedStyle(rookhub).display).not.toBe('none');
  });
});

/** UX-020: „Anmelden“ führt zurück, z. B. auf das geteilte Turnier — bisher über den Rückfall /dashboard in den Kalender. */
describe('TurnierNavbarComponent „Anmelden“ behält das Ziel (UX-020)', () => {
  @Component({ standalone: true, template: '' })
  class StubPageComponent {}

  async function loginHrefAt(url: string): Promise<string | null> {
    localStorage.clear();   // ausgeloggt
    TestBed.configureTestingModule({
      imports: [TurnierNavbarComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideRouter([{ path: '**', component: StubPageComponent }]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: HandoffService, useValue: { partnerUrl: null, jump: () => Promise.resolve() } },
      ],
    });
    await TestBed.inject(Router).navigateByUrl(url);
    const fixture = TestBed.createComponent(TurnierNavbarComponent);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('mat-toolbar a[href^="/login"]')?.getAttribute('href') ?? null;
  }

  it('auf dem geteilten Turnier /t/42: zurück dorthin', async () => {
    expect(await loginHrefAt('/t/42')).toBe('/login?returnUrl=%2Ft%2F42');
  });

  it('auf dem Kalender: zurück dorthin', async () => {
    expect(await loginHrefAt('/tournaments/calendar')).toBe('/login?returnUrl=%2Ftournaments%2Fcalendar');
  });

  // UI-Sweep 2026-10-11 (r2-t-login-headbtn): auf /login und /register zeigte der Kopf „Anmelden“ — ein Link auf die
  // Seite, auf der man schon ist, bzw. neben „Bereits ein Konto? Anmelden“ doppelt.
  it('auf /login und /register gibt es oben keinen „Anmelden“-Link', async () => {
    expect(await loginHrefAt('/login')).toBeNull();
    TestBed.resetTestingModule();
    expect(await loginHrefAt('/register?returnUrl=%2Ft%2F42')).toBeNull();
  });

  // a1-t-reset-kopf-anmelden: die Passwort-Masken tragen „Zurück zur Anmeldung“ in der Karte — oben kein zweites „Anmelden“.
  it('auf /forgot-password und /reset-password gibt es oben keinen „Anmelden“-Link', async () => {
    expect(await loginHrefAt('/forgot-password')).toBeNull();
    TestBed.resetTestingModule();
    expect(await loginHrefAt('/reset-password?token=abc')).toBeNull();
  });
});

/** a1-t-navbar-tablet-en: zwischen 769 und 1023 px „Zu RookHub“ nur als Symbol, Spacer mit Mindestabstand. */
describe('TurnierNavbarComponent Tablet-Zwischenbreite (a1-t-navbar-tablet-en)', () => {
  const css = ((TurnierNavbarComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
  it('blendet nur zwischen 769 und 1023 px die Beschriftung des RookHub-Knopfs aus', () => {
    const at = css.indexOf('@media (min-width: 769px) and (max-width: 1023.98px)');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at)).toMatch(/\.to-rh[^{]*\.to-rh-label[^{]*\{ ?display: none/);
    // Ausserhalb der Stufe wird die Beschriftung nie versteckt.
    expect(css.slice(0, at)).not.toContain('to-rh-label');
  });
  it('zeichnet das Symbol in der Stufe so gross wie die Symbolknoepfe daneben (24 px in 48 px)', () => {
    const cleanup = mountWithComponentStyles(TurnierNavbarComponent,
      '<div class="tb"><button class="to-rh mat-mdc-button"><span class="mat-icon">x</span></button></div>');
    try {
      const icon = document.querySelector('.to-rh .mat-icon')!;
      const size = (w: number) => atWindowWidth(w, () => [getComputedStyle(icon).fontSize, getComputedStyle(icon.parentElement!).width]);
      expect(size(900)).toEqual(['24px', '48px']);
      expect(size(1200)[0]).not.toBe('24px');
    } finally { cleanup(); }
  });
  it('haelt mindestens 24 px zwischen den Wegen und den Kopfknoepfen', () => {
    expect(css).toMatch(/\.spacer[^{]*\{ ?flex: 1 1 auto; min-width: 24px/);
  });
  it('der Knopf behaelt seinen Namen auch ohne sichtbaren Text (title + aria-label)', () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [TurnierNavbarComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: HandoffService, useValue: { partnerUrl: 'https://rookhub.test', jump: () => Promise.resolve() } },
      ],
    });
    const fixture = TestBed.createComponent(TurnierNavbarComponent);
    fixture.detectChanges();
    const btn = (fixture.nativeElement as HTMLElement).querySelector('button.to-rh')!;
    expect(btn.getAttribute('aria-label')).toBe('turnier.toRookHub');
    expect(btn.getAttribute('title')).toBe('turnier.toRookHub');
  });
});

/** UI-Sweep u1 (u1-rk-navbar-raender): ab 2400 px rückt der Leisteninhalt auf die Kante des breiten Inhalts (1 880 px). */
describe('TurnierNavbarComponent Breitbild-Stufe (u1-rk-navbar-raender)', () => {
  const css = ((TurnierNavbarComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
  it('polstert die Leiste erst ab 2400 px auf die Inhaltskante (--nav-edge, Rückfall 1 880 px), darunter unverändert', () => {
    const at = css.indexOf('@media (min-width: 2400px)');
    expect(at).toBeGreaterThan(-1);
    // Sass schreibt calc() in max() als reinen Ausdruck aus — beides ist gültiges CSS.
    const m = /\.tb[^{]*\{ ?padding-inline: (max\(16px, (?:calc\()?\(100% - var\(--(?:%NS%)?nav-edge, var\(--(?:%NS%)?page-max-width-wide, 1880px\)\)\) \/ 2 \+ 16px\)?\))/.exec(css.slice(at));
    expect(m).not.toBeNull();
    expect(CSS.supports('padding-inline', m![1].replace(/%NS%/g, ''))).toBeTrue();
    expect(css.slice(0, at)).not.toContain('padding-inline');
  });
});


/** d4-t-navbar-aktiv-marker-fehlt: „Kalender“, „Gemerkt“ und „Meine Turniere“ sahen auf jeder Seite gleich aus. */
describe('TurnierNavbarComponent aktiver Weg (d4-t-navbar-aktiv-marker-fehlt)', () => {
  @Component({ standalone: true, template: '' })
  class StubComponent {}

  async function at(url: string): Promise<ComponentFixture<TurnierNavbarComponent>> {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [TurnierNavbarComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideRouter([{ path: '**', component: StubComponent }]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: HandoffService, useValue: { partnerUrl: null, jump: () => Promise.resolve() } },
        { provide: AuthService, useValue: { isLoggedIn: true, isAdmin: false, currentUser: { username: 'tester' }, logout: () => {} } },
      ],
    });
    await TestBed.inject(Router).navigateByUrl(url);
    const fixture = TestBed.createComponent(TurnierNavbarComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('auf /tournaments/history trägt genau „Meine Turniere“ aria-current und sieht anders aus als die übrigen', async () => {
    const fixture = await at('/tournaments/history');
    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.links a'));
    expect(links.length).toBe(3);
    const current = links.filter(a => a.getAttribute('aria-current') === 'page');
    expect(current.map(a => a.getAttribute('href'))).toEqual(['/tournaments/history']);
    const [cal, , hist] = links.map(a => getComputedStyle(a));
    expect(hist.color).not.toBe(cal.color);
    expect(hist.boxShadow).not.toBe('none');
    expect(cal.boxShadow).toBe('none');
  });

  it('„Gemerkt“ (/tournaments) nur exakt — und das ☰-Menü markiert denselben Weg', async () => {
    const fixture = await at('/tournaments');
    const el = fixture.nativeElement as HTMLElement;
    expect(Array.from(el.querySelectorAll('.links a[aria-current="page"]')).map(a => a.getAttribute('href'))).toEqual(['/tournaments']);
    (el.querySelector('button[aria-label="nav.menu"]') as HTMLElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    const marked = Array.from(document.querySelectorAll<HTMLElement>('.cdk-overlay-container a[mat-menu-item].on'));
    expect(marked.map(a => a.getAttribute('href'))).toEqual(['/tournaments']);
    expect(marked[0].getAttribute('aria-current')).toBe('page');
  });
});

/** UI-Größe 200 % am Handy (DESIGN 3.7): 195 CSS-px — die Leiste passt, „Anmelden“ steht dann im ☰. */
describe('TurnierNavbarComponent bei 195 px', () => {
  it('Gast: Leiste nicht breiter als das Fenster, Anmelden im ☰, ab 320 px wieder in der Leiste', () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [TurnierNavbarComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { turnier: { brand: 'Turniere' }, nav: { login: 'Anmelden' } });
    const fixture = TestBed.createComponent(TurnierNavbarComponent);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    host.querySelector<HTMLElement>('button.narrow')!.click();
    fixture.detectChanges();
    const state = (w: number) => {
      host.style.width = `${w}px`;
      return atWindowWidth(w, () => ({
        fits: host.querySelector('mat-toolbar')!.scrollWidth <= w,
        bar: getComputedStyle(host.querySelector('.login-wide')!).display !== 'none',
        menu: getComputedStyle(document.querySelector('.cdk-overlay-container .login-narrow')!).display !== 'none',
      }));
    };
    expect(state(195)).toEqual({ fits: true, bar: false, menu: true });
    expect(state(390)).toEqual({ fits: true, bar: true, menu: false });
  });
});
