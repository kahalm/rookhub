import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { HandoffService } from '@rh/core/handoff.service';
import { LocaleService } from '@rh/core/locale.service';
import { ThemeService } from '@rh/core/theme.service';
import { LeagueHubAppComponent } from './app.component';
import { LeagueApiService } from './core/league-api.service';
import { SHARE_REVOKES_KEY, ShareRevokeFailures } from './core/share-revoke-failures';
import { ClubContextService } from './core/club-context.service';
import { TEST_CLUB, provideTestClub } from './core/club-context.testing';

@Component({ standalone: true, template: '' })
class StubPageComponent {}

/** UX-020: „Anmelden“ in der Kopfzeile hatte fest returnUrl „/“ — auch von /verein/neu, /s/<token> oder der Registrierung. */
describe('LeagueHubAppComponent „Anmelden“ behält das Ziel (UX-020)', () => {
  async function loginHrefAt(url: string): Promise<string | null> {
    TestBed.configureTestingModule({
      imports: [LeagueHubAppComponent],
      providers: [
        provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: AuthService, useValue: { currentUser$: of(null), currentUser: null, has: () => false, logout: () => {} } },
        { provide: HandoffService, useValue: { consumeIncoming: () => Promise.resolve(false) } },
        { provide: LocaleService, useValue: { init: () => {}, applyUnsaved: () => {} } },
        { provide: ThemeService, useValue: {} },
        provideTestClub(null),
      ],
    });
    const fixture = TestBed.createComponent(LeagueHubAppComponent);
    await TestBed.inject(Router).navigateByUrl(url);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('header a.btn-sec')!.getAttribute('href');
  }

  it('auf dem Teilen-Link: zurück zur Begegnung', async () => {
    expect(await loginHrefAt('/s/abc123')).toBe('/login?returnUrl=%2Fs%2Fabc123');
  });

  it('auf der Registrierung mit Ziel: dieses Ziel; ohne Ziel „/“ (LeagueHub hat kein /dashboard)', async () => {
    expect(await loginHrefAt('/register?returnUrl=%2Fverein%2Fneu')).toBe('/login?returnUrl=%2Fverein%2Fneu');
    TestBed.resetTestingModule();
    expect(await loginHrefAt('/register')).toBe('/login?returnUrl=%2F');
  });
});

/** UX-036: auf „Formular prüfen" kostete der Werbesatz am Handy drei Zeilen über Prüfteil und Brett. */
describe('LeagueHubAppComponent Werbesatz auf „Formular prüfen" (UX-036)', () => {
  async function ledeAt(url: string): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      imports: [LeagueHubAppComponent],
      providers: [
        provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: AuthService, useValue: { currentUser$: of(null), currentUser: null, has: () => false, logout: () => {} } },
        { provide: HandoffService, useValue: { consumeIncoming: () => Promise.resolve(false) } },
        { provide: LocaleService, useValue: { init: () => {}, applyUnsaved: () => {} } },
        { provide: ThemeService, useValue: {} },
        provideTestClub(null),
      ],
    });
    const fixture = TestBed.createComponent(LeagueHubAppComponent);
    await TestBed.inject(Router).navigateByUrl(url);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('p.lede') as HTMLElement;
  }

  it('angemeldet und über den Teilen-Link als Arbeitsseite markiert (am Handy ausgeblendet), sonst nicht', async () => {
    expect((await ledeAt('/verein/formular/7')).classList).toContain('work');
    TestBed.resetTestingModule();
    expect((await ledeAt('/s/abc123/formular/k1')).classList).toContain('work');
    TestBed.resetTestingModule();
    expect((await ledeAt('/verein')).classList).not.toContain('work');
    TestBed.resetTestingModule();
    expect((await ledeAt('/s/abc123')).classList).not.toContain('work');
    // d2-l-korrigieren-layout: die Korrektur einer Vereinspartie ist dieselbe Prüfseite
    TestBed.resetTestingModule();
    expect((await ledeAt('/verein/partie/12/korrigieren')).classList).toContain('work');
  });

  // UI-Sweep 2026-10-11 (d2-l-kopf-lede-mobile): abgemeldet trägt der Satz „anon" (am Handy sichtbar), angemeldet nicht
  it('abgemeldet als „anon" markiert (am Handy sichtbar)', async () => {
    expect((await ledeAt('/s/abc123')).classList).toContain('anon');
  });

  // z3-l-kopf-lede-laptop: angemeldet fällt der Werbesatz in jeder Breite weg (vorher nur am Handy, Laptop-Vorlauf 45–47 %).
  it('angemeldet ist der Werbesatz in jeder Breite ausgeblendet, abgemeldet sichtbar', async () => {
    const lede = await ledeAt('/s/abc123');
    expect(getComputedStyle(lede).display).not.toBe('none');
    lede.classList.remove('anon');
    expect(getComputedStyle(lede).display).toBe('none');
  });
});

/** Vereine als Mandanten (0.698.0): bei mehreren Vereinen ein Umschalter im Kopf (gemerkt, Seite neu), sonst keiner. */
describe('LeagueHubAppComponent Umschalter zwischen Vereinen', () => {
  const OTHER = { id: 2, name: 'SK Weiler', anonName: 'Weiler', teamPrefix: 'SK Weiler', region: 'bayern' };

  async function create(clubs: typeof TEST_CLUB[]) {
    const user = { userId: 7, username: 'patrik' };
    TestBed.configureTestingModule({
      imports: [LeagueHubAppComponent],
      providers: [
        provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: AuthService, useValue: { currentUser$: of(user), currentUser: user, has: () => true, logout: () => {} } },
        { provide: HandoffService, useValue: { consumeIncoming: () => Promise.resolve(false) } },
        { provide: LocaleService, useValue: { init: () => {}, applyUnsaved: () => {} } },
        { provide: ThemeService, useValue: {} },
        provideTestClub(clubs[0] ?? null, clubs),
      ],
    });
    const fixture = TestBed.createComponent(LeagueHubAppComponent);
    await TestBed.inject(Router).navigateByUrl('/');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  // UI-Sweep 2026-10-11 (r2-l-subtitle): die Zeile ist für alle Vereine dieselbe, allgemeine
  it('ein Verein: kein Umschalter; die Zeile spricht allgemein von Mannschaftskämpfen', async () => {
    const f = await create([TEST_CLUB]);
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.club-switch')).toBeNull();
    expect(el.querySelector('.lede')!.textContent).toContain('Aufstellungs-Prognosen für eure Mannschaftskämpfe');
    expect(el.querySelector('.lede')!.textContent).not.toContain('Tirol');
  });

  beforeEach(() => sessionStorage.removeItem(SHARE_REVOKES_KEY));
  afterEach(() => sessionStorage.removeItem(SHARE_REVOKES_KEY));

  it('gescheiterter Widerruf eines Teilen-Links steht über jeder Seite, bis er klappt oder geschlossen wird', async () => {
    const f = await create([TEST_CLUB]);
    const el = f.nativeElement as HTMLElement;
    const failures = TestBed.inject(ShareRevokeFailures);
    const again = spyOn(TestBed.inject(LeagueApiService), 'deleteShare').and.rejectWith({ status: 500 });
    await failures.revoke(failures.ref('T1', 'Schwaz – Absam (Landesliga, Runde 1)'));
    await failures.revoke(failures.ref('T2', 'Schwaz – Hall (Landesliga, Runde 2)'));
    f.detectChanges();
    const notes = () => Array.from(el.querySelectorAll('.revoke-failed[role="alert"] .err')).map(p => p.textContent!.trim());
    expect(notes()[0]).toBe('Der Teilen-Link zu Schwaz – Absam (Landesliga, Runde 1) ließ sich nicht widerrufen und gilt weiter.');
    const [retry, close] = Array.from(el.querySelectorAll<HTMLButtonElement>('.revoke-failed button'));
    retry.click(); await f.whenStable(); f.detectChanges();
    expect([notes().length, retry.disabled]).toEqual([2, false]);
    let answer!: (r: unknown) => void;
    again.and.returnValue(new Promise(r => { answer = r; }));
    const buttons = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.revoke-failed')).find(n => n.textContent!.includes('Absam'))!.querySelectorAll('button');
    buttons()[0].click(); f.detectChanges();
    expect(Array.from(buttons()).map(b => b.disabled)).withContext('beide Knöpfe gesperrt').toEqual([true, true]);
    answer({}); await f.whenStable(); f.detectChanges();
    expect(notes()).toEqual([jasmine.stringContaining('Hall')]);
    expect(close.isConnected).toBeFalse();
    el.querySelectorAll<HTMLButtonElement>('.revoke-failed button')[1].click(); f.detectChanges();
    expect(notes()).toEqual([]);
  });

  it('zwei Vereine: Umschalter; Wechsel merkt den Verein und lädt neu', async () => {
    const f = await create([TEST_CLUB, OTHER]);
    const el = f.nativeElement as HTMLElement;
    const select = el.querySelector('.club-switch select') as HTMLSelectElement;
    expect(Array.from(select.options).map(o => o.textContent!.trim())).toEqual(['SK Testdorf', 'SK Weiler']);
    const reload = spyOn(f.componentInstance, 'reload');
    f.componentInstance.switchClub(1);              // derselbe: nichts
    expect(reload).not.toHaveBeenCalled();
    f.componentInstance.switchClub(2);
    expect(reload).toHaveBeenCalled();
    expect(TestBed.inject(ClubContextService).current()?.id).toBe(2);
    f.detectChanges();
    expect(el.querySelector('.lede')!.textContent).toContain('eure Mannschaftskämpfe');
  });
});

/** Vereine verwalten (0.700.0): der Reiter „Vereine" nur für Admins mit league.manage — der Server verlangt beides. */
describe('LeagueHubAppComponent Reiter „Vereine"', () => {
  let nav: Element | null = null;
  async function tabs(isAdmin: boolean, manage: boolean, has = (p: string) => p !== 'league.manage' || manage): Promise<string[]> {
    const user = { userId: 7, username: 'patrik' };
    TestBed.configureTestingModule({
      imports: [LeagueHubAppComponent],
      providers: [
        provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: AuthService, useValue: { currentUser$: of(user), currentUser: user, isAdmin, has, logout: () => {} } },
        { provide: HandoffService, useValue: { consumeIncoming: () => Promise.resolve(false) } },
        { provide: LocaleService, useValue: { init: () => {}, applyUnsaved: () => {} } },
        { provide: ThemeService, useValue: {} },
        provideTestClub(),
      ],
    });
    const fixture = TestBed.createComponent(LeagueHubAppComponent);
    await TestBed.inject(Router).navigateByUrl('/');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    nav = (fixture.nativeElement as HTMLElement).querySelector('nav.tabs');
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('nav.tabs a')).map(a => a.textContent!.trim());
  }

  // d15-l-leere-reiterleiste
  it('ohne jedes LeagueHub-Recht keine leere Reiterleiste, mit league.view schon eine', async () => {
    await tabs(false, false, () => false);
    expect(nav).toBeNull();
    TestBed.resetTestingModule();
    expect(await tabs(false, false, p => p === 'league.view')).toContain('Prognosen');
    expect(nav).not.toBeNull();
  });

  it('Admin mit league.manage sieht ihn, ein Verwalter ohne Admin nicht', async () => {
    expect(await tabs(true, true)).toContain('Vereine');
    TestBed.resetTestingModule();
    const manager = await tabs(false, true);
    expect(manager).toContain('Übertragungen');
    expect(manager).not.toContain('Vereine');
  });
});

/** UI-Sweep 2026-10-10: Kopf auf /login ohne „Anmelden" (x-login-headbtn), am Handy ein Konto-Menü (l-nav-mobile),
 *  Vereinspartien breiter (l-club-table). */
describe('LeagueHubAppComponent Kopf (UI-Sweep 2026-10-10)', () => {
  async function create(url: string, user: { userId: number; username: string } | null, clubs = [TEST_CLUB]) {
    TestBed.configureTestingModule({
      imports: [LeagueHubAppComponent],
      providers: [
        provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: AuthService, useValue: { currentUser$: of(user), currentUser: user, has: () => !!user, logout: () => {} } },
        { provide: HandoffService, useValue: { consumeIncoming: () => Promise.resolve(false) } },
        { provide: LocaleService, useValue: { init: () => {}, applyUnsaved: () => {} } },
        { provide: ThemeService, useValue: {} },
        provideTestClub(user ? clubs[0] : null, user ? clubs : []),
      ],
    });
    const fixture = TestBed.createComponent(LeagueHubAppComponent);
    await TestBed.inject(Router).navigateByUrl(url);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('auf /login kein „Anmelden" im Kopf, auf /register und anderswo schon', async () => {
    let f = await create('/login?returnUrl=%2Fverein', null);
    expect((f.nativeElement as HTMLElement).querySelector('header a.btn-sec')).toBeNull();
    TestBed.resetTestingModule();
    f = await create('/register', null);
    expect((f.nativeElement as HTMLElement).querySelector('header a.btn-sec')?.textContent).toContain('Anmelden');
    TestBed.resetTestingModule();
    f = await create('/s/abc', null);
    expect((f.nativeElement as HTMLElement).querySelector('header a.btn-sec')?.textContent).toContain('Anmelden');
  });

  it('angemeldet: Konto-Knopf mit Menü (Name, Verein wechseln, Abmelden)', async () => {
    const OTHER = { id: 2, name: 'SK Weiler', anonName: 'Weiler', teamPrefix: 'SK Weiler', region: 'bayern' };
    const f = await create('/', { userId: 7, username: 'patrik' }, [TEST_CLUB, OTHER]);
    const el = f.nativeElement as HTMLElement;
    const btn = el.querySelector('header button.acct-btn') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(el.querySelector('header .who')?.classList).toContain('desk');
    // d16-l-konto-knopf-emoji: einfarbiges Symbol statt Emoji, der Name bleibt
    expect(btn.querySelector('svg[aria-hidden="true"] [stroke="currentColor"]')).not.toBeNull();
    expect(btn.textContent!.trim()).toBe('▾');
    expect(btn.getAttribute('aria-label')).toBe('Konto patrik');
    btn.click();
    f.detectChanges();
    const items = Array.from(document.querySelectorAll('.mat-mdc-menu-item')).map(b => b.textContent?.trim());
    expect(items).toEqual(['patrik', '✓ SK Testdorf', 'SK Weiler', 'Abmelden']);
    const reload = spyOn(f.componentInstance, 'reload');
    (Array.from(document.querySelectorAll('.mat-mdc-menu-item')).find(b => b.textContent?.includes('SK Weiler')) as HTMLButtonElement).click();
    expect(reload).toHaveBeenCalled();
  });

  // d8-l-lh-brettmenue-flaeche: jedes mat-menu in LeagueHub trägt lh-menu (Fläche --surface, 1 px --line)
  it('das Konto-Menü trägt lh-menu', async () => {
    const f = await create('/', { userId: 7, username: 'patrik' });
    (f.nativeElement.querySelector('header button.acct-btn') as HTMLButtonElement).click();
    f.detectChanges();
    expect(document.querySelector('.mat-mdc-menu-panel')?.classList).toContain('lh-menu');
  });

  // d8-l-start-reiter-ohne-aktiv: {exact:true} verglich auch die Query-Parameter — „Prognosen“ war auf /?liga=… nie aktiv
  it('aktiver Reiter nach dem Pfad, Query-Parameter zählen nicht', async () => {
    const active = async (url: string) => {
      TestBed.resetTestingModule();
      const f = await create(url, { userId: 7, username: 'patrik' });
      return Array.from((f.nativeElement as HTMLElement).querySelectorAll('nav.tabs a.on')).map(a => a.textContent!.trim());
    };
    expect(await active('/?liga=1&runde=2&verein=3')).toEqual(['Prognosen']);
    expect(await active('/verein?bearbeiten=5')).toEqual(['Vereinspartien']);
    expect(await active('/verein/uebersicht')).toEqual(['Übersicht']);
  });

  it('angemeldet: der Werbesatz ist nicht „anon" — am Handy ausgeblendet (d2-l-kopf-lede-mobile)', async () => {
    const f = await create('/verein', { userId: 7, username: 'patrik' });
    expect((f.nativeElement as HTMLElement).querySelector('p.lede')?.classList).not.toContain('anon');
  });

  // UI-Sweep 2026-10-11: Prognosen, geteilte Begegnung und Konto-Vorschläge breiter (d2-l-breit-bretter, d2-l-konten-zeilen-breit),
  // die Korrektur einer Vereinspartie so breit wie „Formular prüfen" (d2-l-korrigieren-layout); Kopf, Reiter und Fuß ziehen mit
  // (d2-l-breite-seiten-flucht).
  it('Breite je Seite gilt für Kopf, Reiter, Inhalt und Fuß gleichermaßen', async () => {
    const at = async (url: string) => {
      TestBed.resetTestingModule();
      const f = await create(url, { userId: 7, username: 'patrik' });
      const el = f.nativeElement as HTMLElement;
      return ['.top-row', 'p.lede', 'nav.tabs', 'lh-claim-prompt', 'main', 'footer.foot']
        .map(sel => { const c = el.querySelector(sel)!.classList; return c.contains('wide') ? 'wide' : c.contains('mid') ? 'mid' : '-'; });
    };
    expect(await at('/')).toEqual(Array(6).fill('mid'));
    expect(await at('/?liga=10&runde=2')).toEqual(Array(6).fill('mid'));
    expect(await at('/konten')).toEqual(Array(6).fill('mid'));
    expect(await at('/uebertragungen')).toEqual(Array(6).fill('mid'));   // z1-l-uebertragungen-breite
    expect(await at('/s/abc123')).toEqual(Array(6).fill('mid'));
    expect(await at('/partie/abc')).toEqual(Array(6).fill('mid'));   // d13-l-geteilte-partie-brett-klein
    expect(await at('/verein/partie/12/korrigieren')).toEqual(Array(6).fill('wide'));
    expect(await at('/verein/formular/7')).toEqual(Array(6).fill('wide'));
    expect(await at('/vereine')).toEqual(Array(6).fill('mid'));      // z3-l-reiter-springen
    expect(await at('/verein/neu')).toEqual(Array(6).fill('mid'));
    expect(await at('/verein/uebersicht')).toEqual(Array(6).fill('mid'));   // d12-l-nav-umbruch-einzelwort
    expect(await at('/bericht?liga=1')).toEqual(Array(6).fill('mid'));
    expect(await at('/s/abc123/hochladen')).toEqual(Array(6).fill('-'));
    // d16-l-rechtsseiten-kopf-schmal
    for (const url of ['/impressum', '/privacy', '/account-deletion?x=1']) expect(await at(url)).withContext(url).toEqual(Array(6).fill('mid'));
  });

  it('Rechtsseiten ohne Reiter (abgemeldet) bleiben in der schmalen Spalte', async () => {
    for (const url of ['/impressum', '/privacy', '/account-deletion']) {
      TestBed.resetTestingModule();
      const el = (await create(url, null)).nativeElement as HTMLElement;
      for (const sel of ['.top-row', 'main', 'footer.foot']) expect(el.querySelector(sel)!.classList).withContext(url).not.toContain('mid');
    }
  });

  // z3-l-reiter-springen: alle Reiter-Seiten in derselben Breite, damit Wortmarke und Reiter beim Wechsel nicht springen;
  // das Formular von „Partien hinzufügen" bleibt dabei schmal (leaguehub.scss).
  it('alle Reiter-Seiten in derselben Breite, Unterseiten wie „Hochladen" nicht', async () => {
    let f = await create('/verein', { userId: 7, username: 'patrik' });
    expect((f.nativeElement as HTMLElement).querySelector('main')?.classList).toContain('mid');
    TestBed.resetTestingModule();
    f = await create('/verein/neu', { userId: 7, username: 'patrik' });
    expect((f.nativeElement as HTMLElement).querySelector('main')?.classList).toContain('mid');
    TestBed.resetTestingModule();
    f = await create('/verein/neu/x', { userId: 7, username: 'patrik' });
    expect((f.nativeElement as HTMLElement).querySelector('main')?.classList).not.toContain('mid');
  });

  it('„Partien hinzufügen" bleibt in der mittleren Breite schmal (max. 748 px)', () => {
    const main = document.createElement('main');
    main.className = 'wrap mid';
    const page = document.createElement('lh-club-add-page');
    main.appendChild(page);
    document.body.appendChild(main);
    try {
      expect(getComputedStyle(page).maxWidth).toBe('748px');
      expect(getComputedStyle(page).display).toBe('block');
      // d13-l-ligapaarung-auswahl-abgeschnitten: die Importübersicht ist eine Tabelle und nutzt die Seitenbreite
      page.appendChild(document.createElement('lh-club-import-review'));
      expect(getComputedStyle(page).maxWidth).toBe('1440px');
    } finally { main.remove(); }
  });

  // d12-l-nav-umbruch-einzelwort: die Reiterleiste bricht in keiner Breite um (vorher nur unter 640 px), sie scrollt waagrecht.
  it('Reiterleiste bricht nie um', () => {
    const nav = document.createElement('nav');
    nav.className = 'wrap tabs';
    document.body.appendChild(nav);
    try {
      expect(getComputedStyle(nav).flexWrap).toBe('nowrap');
      expect(getComputedStyle(nav).overflowX).toBe('auto');
    } finally { nav.remove(); }
  });
});
