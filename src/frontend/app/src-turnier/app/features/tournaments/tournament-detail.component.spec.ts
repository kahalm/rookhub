import { of } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { TournamentTablesComponent } from './tournament-tables.component';
import { By } from '@angular/platform-browser';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '@rh/core/auth.service';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { TournamentDetailComponent } from './tournament-detail.component';
import { Subscription, TournamentGroup, TournamentPlayer, TournamentTeam } from '@rh/core/models';
import { SnackbarService } from '@rh/core/snackbar.service';
import { OpenTournamentService } from '../../core/open-tournament.service';
import { flexAlign } from '@rh/testing/flex-align';
import { setEinkActive } from '@rh/core/eink';

/** Live-Bretter (1.014.0): die Detailseite fragt nach dem Turnier, ob eine Übertragung verknüpft ist — hier: keine. */
function flushLive(http: HttpTestingController): void {
  for (const r of http.match(req => req.url.startsWith('/api/live-boards/'))) r.flush({ linked: false, manual: false, rounds: [], currentRound: null });
}

describe('TournamentDetailComponent', () => {
  /** Angemeldet? Gast-Tests setzen das vor dem Aufbau auf false (Turnierseite seit 0.643.0 ohne Konto offen). */
  let signedIn = true;
  beforeEach(() => { signedIn = true; });

  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [TournamentDetailComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    // Diese Specs pruefen das ANGEMELDETE Verhalten (Gaeste: eigene Tests, seit 0.643.0 ohne Anmeldung offen).
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    const fixture = TestBed.createComponent(TournamentDetailComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  /**
   * Ohne Konto (seit 0.643.0): Teilnehmer, Teams und Paarungen laden wie sonst, aber KEIN persoenlicher Abruf
   * (Favoriten, Merkliste, Beobachtung — die endeten nur in 401 und „Abo-Status konnte nicht geladen werden").
   * Sterne liegen auf dem Geraet, mit denselben Schluesseln wie die oeffentliche Ansicht /t/{id}; Merken fuehrt zur
   * Anmeldung.
   */
  it('laesst Gaeste ohne persoenliche Abrufe hinein, Sterne auf dem Geraet, Merken zur Anmeldung', async () => {
    signedIn = false;
    localStorage.removeItem('public_fav_players_4711');
    await TestBed.configureTestingModule({
      imports: [TournamentDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '4711' }), queryParams: {} } } },
      ],
    }).compileComponents();
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    const fixture = TestBed.createComponent(TournamentDetailComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/tournaments/4711').flush({
      id: 1, name: 'Schach Tirol Open', chessResultsId: '4711', location: null, date: null, totalRounds: 0, knownRounds: 0, createdAt: '', updatedAt: '',
    });
    http.expectOne('/api/tournaments/4711/players').flush([{ id: 1, snr: 7, title: null, name: 'Anna', fideId: null, elo: 1900, country: 'AUT', teamName: null, boardNumber: null }]);
    http.expectOne('/api/tournaments/4711/teams').flush([]);
    flushLive(http);
    http.verify();   // keine Favoriten, keine Merkliste, keine Beobachtung

    const component = fixture.componentInstance;
    component.toggleFavorite(component.players[0]);
    expect(JSON.parse(localStorage.getItem('public_fav_players_4711')!)).toEqual([7]);

    const navigate = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    component.subscribe();
    expect(String(navigate.calls.mostRecent().args[0])).toContain('/login?returnUrl=');
    flushLive(http);
    http.verify();
    localStorage.removeItem('public_fav_players_4711');
  });

  /** Live-Bretter (1.014.0): mit verknüpfter Übertragung ein Knopf „Live-Bretter“ auf /tournaments/:id/live, sonst keiner. */
  it('zeigt „Live-Bretter“ nur mit verknüpfter Übertragung', async () => {
    signedIn = false;
    await TestBed.configureTestingModule({
      imports: [TournamentDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '4711' }), queryParams: {} } } },
      ],
    }).compileComponents();
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    const fixture = TestBed.createComponent(TournamentDetailComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/tournaments/4711').flush({
      id: 1, name: 'Bundesliga', chessResultsId: '4711', location: null, date: null, totalRounds: 0, knownRounds: 0, createdAt: '', updatedAt: '',
    });
    http.expectOne('/api/tournaments/4711/players').flush([]);
    http.expectOne('/api/tournaments/4711/teams').flush([]);
    http.expectOne('/api/live-boards/4711').flush({ linked: true, manual: false, tourId: 'IjDgZVUR', tourName: 'BL', url: null, rounds: [], currentRound: 1 });
    fixture.detectChanges();
    const btn = (fixture.nativeElement as HTMLElement).querySelector('a.live-btn');
    expect(btn).not.toBeNull();
    expect(btn!.getAttribute('href')).toBe('/tournaments/4711/live');
    http.verify();
  });

  /** Rendert die Detailseite bis zur Aktionsleiste; alle Start-Requests werden mit Leerdaten beantwortet. */
  async function render(monitor: { active: boolean; activeUntil: string | null }, groups?: TournamentGroup[],
                        opts: { chessResultsId?: string; subscriptions?: Subscription[]; favoritesError?: boolean } = {}): Promise<ComponentFixture<TournamentDetailComponent>> {
    await TestBed.configureTestingModule({
      imports: [TournamentDetailComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '4711' }), queryParams: {} } } },
      ],
    }).compileComponents();
    // Diese Specs pruefen das ANGEMELDETE Verhalten (Gaeste: eigene Tests, seit 0.643.0 ohne Anmeldung offen).
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    const fixture = TestBed.createComponent(TournamentDetailComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges(); // ngOnInit
    const favs = http.expectOne('/api/tournament-favorites?tournamentId=4711');
    if (opts.favoritesError) favs.flush('x', { status: 503, statusText: 'down' }); else favs.flush([]);
    http.expectOne('/api/tournament-favorites/settings/4711').flush({ showFavoritesOnly: false });
    http.expectOne('/api/tournaments/4711').flush({
      id: 1, name: 'Schach Tirol Open', chessResultsId: opts.chessResultsId ?? '4711', location: null, date: null, totalRounds: 0, knownRounds: 0, createdAt: '', updatedAt: '',
      groups,
    });
    http.expectOne('/api/subscriptions').flush(opts.subscriptions ?? []);
    // lastKnownRounds 0 => kein Monitor-Poll, der im Test weiterliefe.
    http.expectOne('/api/tournament-monitors/4711').flush({ ...monitor, lastKnownRounds: 0 });
    http.expectOne('/api/tournaments/4711/players').flush([]);
    http.expectOne('/api/tournaments/4711/teams').flush([]);
    fixture.detectChanges();
    return fixture;
  }

  const actionsOf = (fixture: ComponentFixture<TournamentDetailComponent>): HTMLElement[] =>
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.action-bar a, .action-bar button'));

  /** b1-t-paarungen-leer-ohne-weg: die Detailseite gibt „Aktualisieren" an den leeren Paarungen frei und verdrahtet es. */
  it('reicht „Aktualisieren" an die Tabellen weiter (leere Paarungen bieten den Knopf selbst an)', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const tables = fixture.debugElement.query(By.directive(TournamentTablesComponent)).componentInstance as TournamentTablesComponent;
    expect(tables.canRefresh).toBeTrue();
    expect(tables.fullViewLink).toBeNull();
    const refresh = spyOn(fixture.componentInstance, 'refresh');
    tables.refresh.emit();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  // d8-t-teilen-link-abgeschnitten: Fokus auf die Dialogfläche, sonst springt das Linkfeld ans Ende („s://…“)
  it('öffnet „Teilen“ ohne Fokus im Linkfeld (autoFocus dialog)', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const open = spyOn((fixture.componentInstance as unknown as { dialog: MatDialog }).dialog, 'open').and.returnValue({} as never);
    fixture.componentInstance.share();
    expect(open.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ autoFocus: 'dialog' }));
    expect((open.calls.mostRecent().args[1]!.data as { name: string }).name).withContext('nennt das Turnier').toBe(fixture.componentInstance.tournament!.name);
  });

  // d9-t-team-dialog-schliessen-gefuellt: sonst bekommt „Schließen“ den Fokus und erscheint als Tonfläche
  it('öffnet das Mannschaftsfenster mit Fokus auf der Dialogfläche (autoFocus dialog)', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const c = fixture.componentInstance as unknown as { dialog: MatDialog; api: { getTeamDetails: unknown }; teams: unknown[] };
    c.teams = [{ snr: 3, name: 'Reinter Snina' }];
    spyOn(c.api as never, 'getTeamDetails').and.returnValue(of({ name: 'Reinter Snina', players: [] }) as never);
    const open = spyOn(c.dialog, 'open').and.returnValue({} as never);
    fixture.componentInstance.showTeamPlayers('Reinter Snina');
    expect(open.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ autoFocus: 'dialog' }));
  });

  /**
   * Mobil sind die Aktionen nackte Icon-Kreise (.btn-label display:none nimmt den Text auch aus dem
   * Accessibility-Tree): jeder Knopf braucht aria-label + Tooltip (Tooltip-Trigger-Klasse = Modul verdrahtet).
   */
  it('beschriftet alle Aktionen per aria-label und Tooltip', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const actions = actionsOf(fixture);
    expect(actions.length).toBe(5);
    for (const a of actions) {
      expect(a.getAttribute('aria-label')).withContext(a.outerHTML).toBeTruthy();
      expect(a.classList.contains('mat-mdc-tooltip-trigger')).withContext(a.outerHTML).toBeTrue();
    }
    // Ohne Theme-Farbe: color="primary"/"warn" war unter M3 wirkungslos und ist weg.
    expect(actions.some(a => a.hasAttribute('color'))).toBeFalse();
  });

  /** Aus: Icon 'notifications_active' (die Glocke gehoert seit F6-011 allein dem Beobachten), Beschriftung 'Beobachten'. */
  it('zeigt bei inaktiver Beobachtung die Glocke und die Start-Beschriftung', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const monitorBtn = actionsOf(fixture).find(a => a.getAttribute('aria-label') === 'tournaments.actions.monitor');
    expect(monitorBtn).toBeTruthy();
    expect(monitorBtn!.querySelector('mat-icon')!.textContent!.trim()).toBe('notifications_active');
  });

  /**
   * An: Icon 'notifications_off' (= Aktion 'Beobachtung beenden'), Beschriftung mit Endzeit — vorher
   * sahen an und aus auf dem Handy identisch aus (gleiches Icon, Label weg, color="primary" faerbte nichts).
   * Bis F6-011 war es 'visibility_off' — dasselbe Symbol heisst in der Kurzansicht „Für mich ausblenden".
   */
  it('zeigt bei aktiver Beobachtung die durchgestrichene Glocke und die Endzeit-Beschriftung', async () => {
    const fixture = await render({ active: true, activeUntil: '2026-09-09T18:30:00' });
    const monitorBtn = actionsOf(fixture).find(a => a.getAttribute('aria-label') === 'tournaments.actions.monitoringUntil');
    expect(monitorBtn).withContext('Monitor-Knopf mit monitoringUntil-Label').toBeTruthy();
    expect(monitorBtn!.querySelector('mat-icon')!.textContent!.trim()).toBe('notifications_off');
    expect(actionsOf(fixture).some(a => a.getAttribute('aria-label') === 'tournaments.actions.monitor')).toBeFalse();
  });

  // ----- Ein Begriff, eine Rangfolge (F6-011) --------------------------------

  const icons = (fixture: ComponentFixture<TournamentDetailComponent>): string[] =>
    actionsOf(fixture).map(a => a.querySelector('mat-icon')!.textContent!.trim());

  /**
   * Gemerkt wird im Kalender mit dem Lesezeichen („Merken"); hier hiess dieselbe Aktion „Abonnieren" mit Glocke —
   * man hielt es fuer ein zweites Abo. Und das durchgestrichene Auge (Kurzansicht: „Für mich ausblenden") stand
   * hier fuer „Beobachtung beenden".
   */
  it('nennt das Abo „Merken" mit Lesezeichen wie der Kalender, ohne Glocke und Auge dafuer', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const bookmark = actionsOf(fixture).find(a => a.getAttribute('aria-label') === 'tournamentDirectory.bookmark');
    expect(bookmark).withContext('Merken-Knopf').toBeTruthy();
    expect(bookmark!.querySelector('mat-icon')!.textContent!.trim()).toBe('bookmark_add');
    expect(actionsOf(fixture).some(a => (a.getAttribute('aria-label') ?? '').startsWith('tournaments.actions.subscribe'))).toBeFalse();
    expect(icons(fixture)).not.toContain('notifications');
    expect(icons(fixture).some(i => i.startsWith('visibility'))).toBeFalse();
  });

  it('zeigt ein gemerktes Turnier mit vollem Lesezeichen und „Merken aufheben"', async () => {
    const fixture = await render({ active: true, activeUntil: '2026-09-09T18:30:00' }, undefined, {
      subscriptions: [{ id: 9, crawlerTournamentId: '4711', tournamentName: 'Schach Tirol Open', subscribedAt: '', tournamentDbId: null, eventDate: null }],
    });
    const remove = actionsOf(fixture).find(a => a.getAttribute('aria-label') === 'tournamentDirectory.bookmarkRemove');
    expect(remove).withContext('Merken-aufheben-Knopf').toBeTruthy();
    expect(remove!.querySelector('mat-icon')!.textContent!.trim()).toBe('bookmark');
    expect(icons(fixture).some(i => i.startsWith('visibility'))).toBeFalse();
  });

  /** UI-Dichte-Regel: vorher fuenf gleich gewichtete mat-raised-button. Jetzt 1 primaer, 3 sekundaer, 1 Textlink. */
  it('stuft die Aktionen: Merken primaer, drei umrandet, Chess-Results als Textlink', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const actions = actionsOf(fixture);
    const has = (cls: string) => actions.filter(a => a.classList.contains(cls));
    expect(has('mat-mdc-raised-button').length).withContext('keine erhabenen Knoepfe mehr').toBe(0);
    expect(has('mat-mdc-unelevated-button').map(a => a.getAttribute('aria-label'))).toEqual(['tournamentDirectory.bookmark']);
    expect(has('mat-mdc-outlined-button').map(a => a.getAttribute('aria-label')))
      .toEqual(['tournaments.actions.monitor', 'tournaments.actions.refresh', 'tournaments.actions.share']);
    const link = actions.find(a => a.getAttribute('aria-label') === 'tournaments.actions.chessResults')!;
    expect(link.classList.contains('mat-mdc-button')).toBeTrue();
    expect(link.classList.contains('mat-mdc-outlined-button')).toBeFalse();
  });

  // ----- Handy (UX-042) -------------------------------------------------------

  /** Viewport des Test-Dokuments (das Karma-iframe) auf Handybreite stellen; Rueckgabe = zuruecksetzen (Muster turnier-navbar.spec). */
  async function narrowViewport(width: number): Promise<() => void> {
    const frame = window.frameElement as HTMLElement | null;
    if (!frame) pending('Karma laeuft nicht im iframe — der Viewport laesst sich nicht verstellen');
    const prev = frame!.style.width;
    frame!.style.width = `${width}px`;
    await new Promise<void>(r => requestAnimationFrame(() => r()));
    expect(window.innerWidth).withContext('Viewport nicht verstellt').toBeLessThanOrEqual(width);
    return () => { frame!.style.width = prev; };
  }

  /**
   * Am Handy waren alle fuenf Aktionen nackte Symbolkreise — Glocke („Abonnieren") und Auge („Beobachten") nicht zu
   * unterscheiden; die Gruppenleiste endete abgeschnitten ohne Hinweis, dass sie scrollt.
   */
  it('am Handy behalten Merken und Beobachten ihren Text, die Gruppenleiste blendet am Rand aus', async () => {
    const restore = await narrowViewport(360);
    try {
      const fixture = await render({ active: false, activeUntil: null }, rally);
      const labelShown = (aria: string) => {
        const btn = actionsOf(fixture).find(a => a.getAttribute('aria-label') === aria)!;
        return getComputedStyle(btn.querySelector('.btn-label')!).display !== 'none';
      };
      expect(labelShown('tournamentDirectory.bookmark')).withContext('Merken mit Text').toBeTrue();
      expect(labelShown('tournaments.actions.monitor')).withContext('Beobachten mit Text').toBeTrue();
      // UI-Sweep t-head-buttons: Aktualisieren, Teilen und chess-results stehen am Handy im ⋮-Menue neben dem Titel,
      // Merken und Beobachten teilen sich die Zeile je zur Haelfte.
      const shown = (aria: string) =>
        getComputedStyle(actionsOf(fixture).find(a => a.getAttribute('aria-label') === aria)!).display !== 'none';
      expect(shown('tournaments.actions.refresh')).toBeFalse();
      expect(shown('tournaments.actions.share')).toBeFalse();
      expect(shown('tournaments.actions.chessResults')).toBeFalse();
      const more = (fixture.nativeElement as HTMLElement).querySelector('.title-row .more-actions') as HTMLElement;
      expect(getComputedStyle(more).display).not.toBe('none');
      const bar = (fixture.nativeElement as HTMLElement).querySelector('.action-bar') as HTMLElement;
      expect(getComputedStyle(bar).gridTemplateColumns.split(' ').length).toBe(2);
      const title = (fixture.nativeElement as HTMLElement).querySelector('mat-card-title')!.getBoundingClientRect();
      expect(bar.querySelector('.keep-label')!.getBoundingClientRect().top - title.bottom).withContext('Knöpfe kleben nicht am Titel (d14)').toBeGreaterThanOrEqual(8);

      const strip = (fixture.nativeElement as HTMLElement).querySelector('.group-switch') as HTMLElement;
      const style = getComputedStyle(strip);
      const mask = style.getPropertyValue('mask-image') || style.getPropertyValue('-webkit-mask-image');
      expect(mask).withContext('Rand blendet aus').toContain('linear-gradient');
    } finally {
      restore();
    }
  });

  it('d16: Rückpfeil zum Kalender links vom Titel, auf Höhe der ersten Titelzeile', async () => {
    for (const width of [0, 390]) {
      const restore = width ? await narrowViewport(width) : () => {};
      try {
        const el = (await render({ active: false, activeUntil: null })).nativeElement as HTMLElement;
        const back = el.querySelector<HTMLElement>('.title-row > a.detail-back:first-child')!;
        expect(back.getAttribute('href')).toBe('/tournaments/calendar');
        expect(back.getAttribute('aria-label')).toBe('tournamentDirectory.detail.back');
        const b = back.getBoundingClientRect(), title = el.querySelector('mat-card-title')!;
        const t = title.getBoundingClientRect(), line = parseFloat(getComputedStyle(title).lineHeight);
        expect(t.left).toBeGreaterThanOrEqual(b.right);
        if (width) expect(Math.abs((b.top + b.bottom) / 2 - (t.top + line / 2))).toBeLessThanOrEqual(2);
      } finally { restore(); TestBed.resetTestingModule(); }
    }
  });

  it('d16: Boox 200 % (480 × 640) — neben Rückpfeil und ⋮ bleibt „1. BUNDESLIGA AUT 2026/2027 Runden 1-5“ einzeilig', async () => {
    const restore = await narrowViewport(480);
    const frame = window.frameElement as HTMLElement, prev = frame.style.height;
    frame.style.height = '640px';
    try {
      const fixture = await render({ active: false, activeUntil: null });
      const el = fixture.nativeElement as HTMLElement;
      await new Promise(r => requestAnimationFrame(r));
      expect(window.innerHeight).toBeLessThanOrEqual(720);
      const title = el.querySelector<HTMLElement>('mat-card-title')!;
      title.textContent = '1. BUNDESLIGA AUT 2026/2027 Runden 1-5';
      const t = title.getBoundingClientRect();
      expect(t.height).withContext('eine Zeile').toBeLessThan(1.5 * parseFloat(getComputedStyle(title).lineHeight));
      // 352 px ist die Breite des Titels in Roboto 18 px (Aufnahme boox) — unabhängig von der Schrift des Testrechners
      expect(el.querySelector('.title-row mat-card-header .mat-mdc-card-header-text')!.parentElement!.clientWidth
        - parseFloat(getComputedStyle(el.querySelector('.title-row mat-card-header')!).paddingLeft)
        - parseFloat(getComputedStyle(el.querySelector('.title-row mat-card-header')!).paddingRight)).toBeGreaterThanOrEqual(354);
      const back = el.querySelector('.detail-back')!.getBoundingClientRect(), more = el.querySelector('.more-actions')!.getBoundingClientRect();
      expect(t.left).toBeGreaterThanOrEqual(back.right);
      expect(more.left).toBeGreaterThanOrEqual(t.right);
    } finally { frame.style.height = prev; restore(); }
  });

  /** d2-t-detail-vorlauf: am Laptop stehen Titel und Knopfreihe in EINER Zeile (DESIGN 5.1). */
  it('stellt ab 769 px Titel und Knopfreihe in eine Zeile', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const el = fixture.nativeElement as HTMLElement;
    const bar = el.querySelector('.action-bar') as HTMLElement;
    expect(bar.parentElement!.classList).toContain('title-row');
    if (window.innerWidth > 768) {
      // Die Breite haengt an den (im Test ungeuebersetzten, langen) Beschriftungen — geprueft wird die Anordnung.
      const row = getComputedStyle(bar.parentElement!);
      expect(row.display).toBe('flex');
      expect(row.flexWrap).toBe('wrap');
      expect(getComputedStyle(bar).flexGrow).toBe('0');
      expect(flexAlign(getComputedStyle(bar).justifyContent)).toBe('flex-end');
    }
  });

  it('am Breitbild kein ⋮-Menue, alle Aktionen in der Leiste; das Menue enthaelt die drei Nebenaktionen', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const el = fixture.nativeElement as HTMLElement;
    if (window.innerWidth > 768) {
      expect(getComputedStyle(el.querySelector('.more-actions')!).display).toBe('none');
    }
    (el.querySelector('.more-actions') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll('.mat-mdc-menu-panel [mat-menu-item]')).map(i => i.textContent!.trim());
    expect(items.length).toBe(3);
    ['tournaments.actions.refresh', 'tournaments.actions.share', 'tournamentDirectory.openChessResults']
      .forEach((k, i) => expect(items[i]).toContain(k));
  });

  // ----- Gruppen derselben Veranstaltung -----------------------------------

  const rally: TournamentGroup[] = [
    { chessResultsId: '1503214', label: 'Gruppe A', current: false },
    { chessResultsId: '1503215', label: 'Gruppe B', current: false },
    { chessResultsId: '1503219', label: 'Mädchen', current: false },
    { chessResultsId: '4711', label: 'Schnellschach', current: true },
  ];

  /** Vier Gruppen am selben Rallye-Tag: eine Leiste, die eigene ist gewaehlt. */
  it('zeigt die Gruppen der Veranstaltung als Umschalter, die eigene gewaehlt', async () => {
    const fixture = await render({ active: false, activeUntil: null }, rally);
    const toggles = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.group-switch mat-button-toggle'));

    expect(toggles.map(t => t.textContent?.trim())).toEqual(['Gruppe A', 'Gruppe B', 'Mädchen', 'Schnellschach']);
    expect(toggles[3].classList.contains('mat-button-toggle-checked')).toBeTrue();
  });

  it('E-Ink: Gruppenleiste am Handy mit harter Kante statt weicher Maske, auch unter der gewählten Gruppe (d16)', async () => {
    const restore = await narrowViewport(360);
    try {
      const strip = ((await render({ active: false, activeUntil: null }, rally)).nativeElement as HTMLElement).querySelector('.group-switch')!;
      expect(getComputedStyle(strip).maskImage).toContain('linear-gradient');
      setEinkActive(true);
      const style = getComputedStyle(strip);
      expect(style.maskImage).toBe('none');
      expect(style.backgroundImage).toContain('linear-gradient(rgb(0, 0, 0), rgb(0, 0, 0))');
      expect(style.backgroundAttachment).toBe('local, local, scroll, scroll');
      for (const el of Array.from(strip.querySelectorAll('mat-button-toggle-group, mat-button-toggle, button'))) {
        expect(getComputedStyle(el).backgroundColor).withContext(el.className + ' deckt die Kante zu').toBe('rgba(0, 0, 0, 0)');
      }
    } finally { setEinkActive(false); restore(); }
  });

  /** Ein Klick oeffnet die andere Gruppe — auf demselben Reiter —, die Leiste bleibt bis dahin bei der eigenen. */
  it('oeffnet eine andere Gruppe auf demselben Reiter', async () => {
    const fixture = await render({ active: false, activeUntil: null }, rally);
    const open = spyOn(TestBed.inject(OpenTournamentService), 'open');
    fixture.componentInstance.selectedTabIndex = 2;

    const button = (fixture.nativeElement as HTMLElement).querySelectorAll('.group-switch mat-button-toggle button')[1] as HTMLButtonElement;
    button.click();
    fixture.detectChanges();

    expect(open).toHaveBeenCalledWith('1503215', 'pairings');
    const checked = (fixture.nativeElement as HTMLElement).querySelector('.group-switch .mat-button-toggle-checked');
    expect(checked?.textContent?.trim()).toBe('Schnellschach');
  });

  it('zeigt ohne Gruppen keine Leiste', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    expect((fixture.nativeElement as HTMLElement).querySelector('.group-switch')).toBeNull();
  });

  // ----- Rundenwechsel: nur die zuletzt gewählte Runde zählt (G3-005) ----------
  it('zeigt nach schnellem Rundenwechsel die Paarungen der gewählten Runde, auch wenn die ältere Antwort später kommt', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const http = TestBed.inject(HttpTestingController);
    const c = fixture.componentInstance;

    c.onRoundChange(6);
    c.onRoundChange(7);
    const r6 = http.expectOne('/api/tournaments/4711/pairings?round=6');
    const r7 = http.expectOne('/api/tournaments/4711/pairings?round=7');
    r7.flush([{ boardNumber: 1, white: 'Runde7-W', black: 'Runde7-S', result: '' }]);
    if (!r6.cancelled) r6.flush([{ boardNumber: 1, white: 'Runde6-W', black: 'Runde6-S', result: '1-0' }]);

    expect(r6.cancelled).toBeTrue();
    expect(c.selectedRound).toBe(7);
    expect(c.pairings.map(p => p.white)).toEqual(['Runde7-W']);
    expect(c.pairingsLoading).toBeFalse();
    flushLive(http);
    http.verify();
  });

  // ----- Aktualisieren, waehrend schon ein Auftrag laeuft (I2-009) ----------

  /**
   * Runden-Monitor, Nachtabruf oder ein anderer Nutzer haben den Crawl schon angestossen — der
   * Crawler antwortet 409. Das hiess bisher „Aktualisierung konnte nicht gestartet werden",
   * obwohl die frischen Daten eine Minute spaeter da waren.
   */
  it('meldet „läuft schon" statt eines Fehlschlags, wenn der Crawl bereits läuft (409)', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const http = TestBed.inject(HttpTestingController);
    const info = spyOn(TestBed.inject(SnackbarService), 'info');
    const c = fixture.componentInstance;

    c.refresh();
    expect(c.refreshing).toBeTrue();
    http.expectOne({ method: 'POST', url: '/api/tournaments/crawl' })
      .flush({ error: "A crawl job for '4711' is already running." }, { status: 409, statusText: 'Conflict' });

    expect(c.refreshing).toBeFalse();
    expect(info).toHaveBeenCalledWith('tournaments.detail.refreshAlreadyRunning');
    expect(info).not.toHaveBeenCalledWith('tournaments.detail.refreshStartFailed');
    flushLive(http);
    http.verify();
  });

  /** Nennt der Crawler die Nummer des laufenden Auftrags, wird er verfolgt wie ein eigener. */
  it('verfolgt bei 409 mit Auftragsnummer den laufenden Auftrag', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const http = TestBed.inject(HttpTestingController);
    const info = spyOn(TestBed.inject(SnackbarService), 'info');
    const c = fixture.componentInstance;
    jasmine.clock().install();
    try {
      c.refresh();
      http.expectOne({ method: 'POST', url: '/api/tournaments/crawl' })
        .flush({ message: 'already running', jobId: 42 }, { status: 409, statusText: 'Conflict' });
      expect(c.refreshing).toBeTrue();
      expect(info).not.toHaveBeenCalled();

      jasmine.clock().tick(2000);
      http.expectOne('/api/tournaments/crawl/42').flush({ id: 42, status: 'Running' });
      expect(c.refreshing).toBeTrue();
    } finally {
      c.ngOnDestroy();
      jasmine.clock().uninstall();
    }
    flushLive(http);
    http.verify();
  });

  /** Codereview F6-012: das Verfolgen hat einen Deckel — danach „läuft im Hintergrund weiter", Knopf wieder frei. */
  it('hört nach dem Deckel auf zu fragen und meldet „läuft weiter"', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const http = TestBed.inject(HttpTestingController);
    const info = spyOn(TestBed.inject(SnackbarService), 'info');
    const c = fixture.componentInstance;
    jasmine.clock().install();
    try {
      c.refresh();
      http.expectOne({ method: 'POST', url: '/api/tournaments/crawl' }).flush({ id: 42, status: 'Pending' });
      let polls = 0;
      for (let t = 0; t < 30 * 60_000 && c.refreshing; t += 2000) {
        jasmine.clock().tick(2000);
        http.match('/api/tournaments/crawl/42').forEach(r => { polls++; r.flush({ id: 42, status: 'Running' }); });
      }
      expect(c.refreshing).toBeFalse();
      expect(polls).toBeGreaterThan(10);
      expect(polls).toBeLessThanOrEqual(200);
      expect(info).toHaveBeenCalledWith('turnier.history.fetchSlow');
      jasmine.clock().tick(60_000);
      http.expectNone('/api/tournaments/crawl/42');
    } finally {
      c.ngOnDestroy();
      jasmine.clock().uninstall();
    }
    flushLive(http);
    http.verify();
  });

  it('meldet andere Fehler beim Starten weiter als Fehlschlag', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const http = TestBed.inject(HttpTestingController);
    const info = spyOn(TestBed.inject(SnackbarService), 'info');
    const c = fixture.componentInstance;

    c.refresh();
    http.expectOne({ method: 'POST', url: '/api/tournaments/crawl' })
      .flush({ error: 'Crawl queue is full. Try again later.' }, { status: 429, statusText: 'Too Many Requests' });

    expect(c.refreshing).toBeFalse();
    expect(info).toHaveBeenCalledWith('tournaments.detail.refreshStartFailed');
    flushLive(http);
    http.verify();
  });

  // ----- Abo: eine Kennung je Turnier (A5-001) ------------------------------

  const sub = (id: number, crawlerTournamentId: string): Subscription => ({
    id, crawlerTournamentId, tournamentName: 'Schach Tirol Open', subscribedAt: '', tournamentDbId: null, eventDate: null,
  });

  /**
   * Die Route traegt die Crawler-DB-Id (4711), der Server speichert das Abo aber unter der
   * chess-results-Nummer — vorher erkannte die Seite es dann nicht und zeigte „nicht gemerkt".
   */
  it('erkennt ein Abo unter der chess-results-Nummer, obwohl die Route die DB-Id traegt', async () => {
    const fixture = await render({ active: false, activeUntil: null }, undefined,
      { chessResultsId: '1234567', subscriptions: [sub(9, '1234567')] });
    expect(fixture.componentInstance.subscription?.id).toBe(9);
  });

  /** Ein Alt-Abo steht noch unter der DB-Id aus der Route — das gilt weiter. */
  it('erkennt ein Alt-Abo unter der DB-Id der Route', async () => {
    const fixture = await render({ active: false, activeUntil: null }, undefined,
      { chessResultsId: '1234567', subscriptions: [sub(3, '4711')] });
    expect(fixture.componentInstance.subscription?.id).toBe(3);
  });

  it('nimmt kein fremdes Abo', async () => {
    const fixture = await render({ active: false, activeUntil: null }, undefined,
      { chessResultsId: '1234567', subscriptions: [sub(5, '7654321')] });
    expect(fixture.componentInstance.subscription).toBeNull();
  });

  // ----- Favoriten: kein vorgetaeuschtes Speichern (W3 F6-004) ---------------

  const kollege = { snr: 7, name: 'Kollege' } as TournamentPlayer;
  const verein = { snr: 3, name: 'SK Schwaz' } as TournamentTeam;

  /** Codereview F4-007: ein gescheiterter Abruf der Favoriten sah wie „keine Favoriten“ aus. */
  it('Favoriten nicht geladen: Hinweis mit Wiederholen, ein Stern setzt bis dahin nichts', async () => {
    const fixture = await render({ active: false, activeUntil: null }, undefined, { favoritesError: true });
    const http = TestBed.inject(HttpTestingController);
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.fav-failed')?.textContent).toContain('tournaments.favorites.loadFailed');

    fixture.componentInstance.toggleFavorite(kollege);
    expect(fixture.componentInstance.isFavorite(kollege)).toBeFalse();
    expect(warn).toHaveBeenCalledWith('tournaments.favorites.loadFailed');
    http.expectNone(r => r.method === 'POST' && r.url === '/api/tournament-favorites');

    (el.querySelector('.fav-failed button') as HTMLButtonElement).click();
    http.expectOne('/api/tournament-favorites?tournamentId=4711').flush([{ id: 1, playerSnr: 7 }]);
    http.expectOne('/api/tournament-favorites/settings/4711').flush({ showFavoritesOnly: false });
    fixture.detectChanges();
    expect(el.querySelector('.fav-failed')).toBeNull();
    expect(fixture.componentInstance.isFavorite(kollege)).toBeTrue();
  });

  /** Erfolg: Stern an, die Bestaetigung erst mit der Serverantwort. */
  it('bestaetigt einen Spieler-Favoriten erst nach der Serverantwort', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const http = TestBed.inject(HttpTestingController);
    const snackbar = TestBed.inject(SnackbarService);
    const quick = spyOn(snackbar, 'quick');
    const c = fixture.componentInstance;

    c.toggleFavorite(kollege);
    expect(c.isFavorite(kollege)).toBeTrue();
    expect(quick).not.toHaveBeenCalled();

    http.expectOne(r => r.method === 'POST' && r.url === '/api/tournament-favorites').flush({ id: 1, playerSnr: 7 });
    expect(c.isFavorite(kollege)).toBeTrue();
    expect(quick).toHaveBeenCalledWith('tournaments.favorites.added');
  });

  /** Netzfehler beim Hinzufuegen: Stern springt zurueck, Warnung statt „hinzugefuegt". */
  it('nimmt den Spieler-Stern zurueck und warnt, wenn das Hinzufuegen scheitert', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const http = TestBed.inject(HttpTestingController);
    const snackbar = TestBed.inject(SnackbarService);
    const quick = spyOn(snackbar, 'quick');
    const warn = spyOn(snackbar, 'warn');
    const c = fixture.componentInstance;

    c.toggleFavorite(kollege);
    http.expectOne(r => r.method === 'POST' && r.url === '/api/tournament-favorites')
      .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });

    expect(c.isFavorite(kollege)).toBeFalse();
    expect(c.hasFavorites).toBeFalse();
    expect(warn).toHaveBeenCalledWith('tournaments.favorites.saveFailed');
    expect(quick).not.toHaveBeenCalled();
  });

  /** 409 = war schon Favorit: der Server hat den gewuenschten Stand, der Stern bleibt. */
  it('behandelt 409 beim Hinzufuegen als Erfolg', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const http = TestBed.inject(HttpTestingController);
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    const c = fixture.componentInstance;

    c.toggleFavorite(kollege);
    http.expectOne(r => r.method === 'POST' && r.url === '/api/tournament-favorites')
      .flush({ message: 'Already favorited.' }, { status: 409, statusText: 'Conflict' });

    expect(c.isFavorite(kollege)).toBeTrue();
    expect(warn).not.toHaveBeenCalled();
  });

  /** 500 beim Entfernen eines Team-Favoriten: der Stern kommt wieder. */
  it('stellt den Team-Stern wieder her, wenn das Entfernen scheitert', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const http = TestBed.inject(HttpTestingController);
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    const c = fixture.componentInstance;
    c.favoriteTeamSnrs = new Set([3]);

    c.toggleTeamFavorite(verein);
    expect(c.isTeamFavorite(verein)).toBeFalse();
    http.expectOne(r => r.method === 'DELETE' && r.url === '/api/tournament-favorites/by-team/4711/3')
      .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });

    expect(c.isTeamFavorite(verein)).toBeTrue();
    expect(warn).toHaveBeenCalledWith('tournaments.favorites.saveFailed');
  });

  /** Filter „nur Favoriten": bleibt an, aber der Nutzer erfaehrt, dass er nicht gespeichert ist. */
  it('warnt, wenn der Favoriten-Filter nicht gespeichert werden kann', async () => {
    const fixture = await render({ active: false, activeUntil: null });
    const http = TestBed.inject(HttpTestingController);
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    const c = fixture.componentInstance;

    c.onFavoritesToggle(true);
    http.expectOne(r => r.method === 'PUT' && r.url === '/api/tournament-favorites/settings/4711')
      .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });

    expect(c.showFavoritesOnly).toBeTrue();
    expect(warn).toHaveBeenCalledWith('tournaments.favorites.filterSaveFailed');
  });

  // ----- Kein Turnier: Fehlerkarte statt leerer Seite (Codereview F6-013) -----

  /** Wie `render`, aber das Turnier selbst antwortet mit `status`. */
  async function renderFailing(status: number): Promise<ComponentFixture<TournamentDetailComponent>> {
    await TestBed.configureTestingModule({
      imports: [TournamentDetailComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '4711' }), queryParams: {} } } },
      ],
    }).compileComponents();
    // Diese Specs pruefen das ANGEMELDETE Verhalten (Gaeste: eigene Tests, seit 0.643.0 ohne Anmeldung offen).
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    const fixture = TestBed.createComponent(TournamentDetailComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges(); // ngOnInit
    http.expectOne('/api/tournament-favorites?tournamentId=4711').flush([]);
    http.expectOne('/api/tournament-favorites/settings/4711').flush({ showFavoritesOnly: false });
    http.expectOne('/api/tournaments/4711').flush({ message: 'boom' }, { status, statusText: 'x' });
    http.expectOne('/api/subscriptions').flush([]);
    http.expectOne('/api/tournament-monitors/4711').flush({ active: false, activeUntil: null, lastKnownRounds: 0 });
    fixture.detectChanges();
    return fixture;
  }

  it('zeigt bei einem Serverfehler eine Fehlerkarte mit „Erneut versuchen" und Weg zum Kalender', async () => {
    const fixture = await renderFailing(500);
    const http = TestBed.inject(HttpTestingController);
    const page = fixture.nativeElement as HTMLElement;

    expect(fixture.componentInstance.loadFailure).toBe('error');
    expect(page.textContent).toContain('tournaments.detail.loadTournamentFailed');
    expect(page.querySelector('.load-failed a[href="/tournaments/calendar"]'))
      .withContext('Weg zum Kalender fehlt').toBeTruthy();

    expect(page.querySelector('.load-failed app-load-error .cause')?.textContent)
      .withContext('Ursache fehlt').toContain('common.loadCause.status');
    expect(page.querySelectorAll('[role="alert"]').length).withContext('nur EINE Ansage').toBe(1);

    const retry = page.querySelector<HTMLButtonElement>('.load-failed app-load-error button.retry');
    expect(retry).withContext('Erneut-versuchen-Knopf fehlt').toBeTruthy();
    retry!.click();
    http.expectOne('/api/tournaments/4711').flush({
      id: 1, name: 'Schach Tirol Open', chessResultsId: '4711', location: null, date: null, totalRounds: 0, knownRounds: 0, createdAt: '', updatedAt: '',
    });
    http.expectOne('/api/tournaments/4711/players').flush([]);
    http.expectOne('/api/tournaments/4711/teams').flush([]);
    fixture.detectChanges();

    expect(fixture.componentInstance.loadFailure).toBeNull();
    expect(page.querySelector('.load-failed')).toBeNull();
    expect(page.textContent).toContain('Schach Tirol Open');
    flushLive(http);
    http.verify();
  });

  it('sagt bei 404, dass es das Turnier hier nicht gibt, und verweist auf den Kalender', async () => {
    const fixture = await renderFailing(404);
    const page = fixture.nativeElement as HTMLElement;

    expect(fixture.componentInstance.loadFailure).toBe('notFound');
    expect(page.textContent).toContain('tournaments.detail.notFound');
    expect(page.textContent).not.toContain('tournaments.detail.loadTournamentFailed');
    expect(page.querySelector('app-load-error')).withContext('404 ist kein Ladefehler').toBeNull();
    // d15-t-detail-nicht-gefunden-ohne-muster: Karte mit Symbol wie bei den Teilen-Links
    expect(page.querySelector('[role="alert"] app-share-unavailable mat-icon')?.textContent).toBe('link_off');
    expect(page.querySelector('app-share-unavailable a[href="/tournaments/calendar"]')).toBeTruthy();
    expect(page.querySelector('.to-home')).toBeNull();
    TestBed.inject(HttpTestingController).verify();
  });

  // ----- Favoriten-Ansicht: alle drei Tabellen nach jedem Laden neu (W5 F6-024) -----

  /** Vorher frischte das Laden der Spieler nur die Spielerliste auf — die Teamliste blieb auf dem Stand ohne Spieler. */
  it('Teams vor Spielern geladen: das Team des favorisierten Spielers steht trotzdem in der Teamliste', async () => {
    await TestBed.configureTestingModule({
      imports: [TournamentDetailComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '4711' }), queryParams: {} } } },
      ],
    }).compileComponents();
    // Diese Specs pruefen das ANGEMELDETE Verhalten (Gaeste: eigene Tests, seit 0.643.0 ohne Anmeldung offen).
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    const fixture = TestBed.createComponent(TournamentDetailComponent);
    const http = TestBed.inject(HttpTestingController);
    const c = fixture.componentInstance;
    fixture.detectChanges(); // ngOnInit
    http.expectOne('/api/tournament-favorites?tournamentId=4711').flush([{ id: 1, playerSnr: 1 }]);
    http.expectOne('/api/tournament-favorites/settings/4711').flush({ showFavoritesOnly: true });
    http.expectOne('/api/tournaments/4711').flush({
      id: 1, name: 'Mannschaftsmeisterschaft', chessResultsId: '4711', location: null, date: null, totalRounds: 0, knownRounds: 0, createdAt: '', updatedAt: '',
    });
    http.expectOne('/api/subscriptions').flush([]);
    http.expectOne('/api/tournament-monitors/4711').flush({ active: false, activeUntil: null, lastKnownRounds: 0 });

    http.expectOne('/api/tournaments/4711/teams').flush([{ snr: 10, name: 'Red' }, { snr: 11, name: 'Blue' }]);
    expect(c.displayedTeams).toEqual([]);
    http.expectOne('/api/tournaments/4711/players').flush([
      { snr: 1, name: 'Alice', teamName: 'Red' }, { snr: 2, name: 'Bob', teamName: 'Red' }, { snr: 3, name: 'Carol', teamName: 'Blue' },
    ]);

    expect(c.displayedPlayers.map(p => p.name)).toEqual(['Alice', 'Bob']);
    expect(c.displayedTeams.map(t => t.name)).toEqual(['Red']);
  });

  /** UI-Sweep u1 (u1-t-turnier-paarungen): ab 2400 px stehen die Paarungen neben den Spielern — gleich mitladen. */
  async function openAt(wide: boolean) {
    signedIn = false;
    spyOn(window, 'matchMedia').and.callFake((q: string) => ({
      matches: q === '(min-width: 2400px)' ? wide : false, media: q,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
    }) as unknown as MediaQueryList);
    await TestBed.configureTestingModule({
      imports: [TournamentDetailComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '4711' }), queryParams: {} } } },
      ],
    }).compileComponents();
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    const fixture = TestBed.createComponent(TournamentDetailComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/tournaments/4711').flush({
      id: 1, name: 'Schach Tirol Open', chessResultsId: '4711', location: null, date: null, totalRounds: 5, knownRounds: 2, createdAt: '', updatedAt: '',
    });
    http.expectOne('/api/tournaments/4711/players').flush([]);
    http.expectOne('/api/tournaments/4711/teams').flush([]);
    return { fixture, http };
  }

  it('breit: lädt die Paarungen sofort und reicht die geteilte Ansicht an die Tabellen', async () => {
    const { fixture, http } = await openAt(true);
    http.expectOne(r => r.url.startsWith('/api/tournaments/4711/pairings')).flush([]);
    fixture.detectChanges();
    flushLive(http);
    http.verify();
    expect(fixture.componentInstance.split()).toBeTrue();
    expect((fixture.nativeElement as HTMLElement).querySelector('.split-tables .split-pairings')).not.toBeNull();
  });

  it('schmal: Paarungen erst beim Reiter, keine geteilte Ansicht', async () => {
    const { fixture, http } = await openAt(false);
    fixture.detectChanges();
    flushLive(http);
    http.verify();
    expect((fixture.nativeElement as HTMLElement).querySelector('.split-tables')).toBeNull();
  });
});

// 0.808.x · Boox 200 % Falz (DESIGN 4.6 „Niedrige Fenster“): in 480 × 640 begann die erste Spielerzeile bei 46 % — der
// gemeinsame Kopf (_tournament-head.scss, auch /t/{id}) rückt oben auf 8 px, die Karte 8 px vor die Reiter, der Titel
// 1,125 rem, das ⋮ ohne Rand oben (es bestimmte die Höhe der Titelzeile).
describe('TournamentDetailComponent Kopf im niedrigen Fenster', () => {
  const LOW = '@media (max-width: 768px) and (max-height: 720px)';
  const css = () => ((TournamentDetailComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
    .replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');

  it('Kopfkarte straffer: oben 8 px, Karte 8 px Abstand, Titel 1,125 rem, ⋮ ohne Rand', () => {
    const all = css();
    const block = all.slice(all.lastIndexOf(LOW));
    expect(block).toMatch(/\.detail-container \{ ?padding-top: 0\.5rem/);
    expect(block).toMatch(/mat-card \{ ?margin-bottom: 0\.5rem/);
    expect(block).toMatch(/--mat-card-title-text-size: 1\.125rem/);
    expect(block).toMatch(/\.more-actions \{ ?margin-top: 0/);
  });
});
