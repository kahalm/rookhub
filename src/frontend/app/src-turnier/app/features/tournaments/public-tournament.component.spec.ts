import { SnackbarService } from '@rh/core/snackbar.service';
import { of } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { TournamentTablesComponent } from './tournament-tables.component';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { PublicTournamentComponent } from './public-tournament.component';
import { AuthService } from '@rh/core/auth.service';
import { NotificationService } from '@rh/core/notification.service';

describe('PublicTournamentComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [PublicTournamentComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(PublicTournamentComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('Merkstatus nicht geladen: Hinweis statt still „Merken“ (F4-007)', async () => {
    await TestBed.configureTestingModule({
      imports: [PublicTournamentComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '990025' }) } } },
      ],
    }).compileComponents();
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.returnValue(true);
    const info = spyOn(TestBed.inject(SnackbarService), 'info');
    const fixture = TestBed.createComponent(PublicTournamentComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.match(r => r.url === '/api/subscriptions').forEach(r => r.flush('x', { status: 503, statusText: 'down' }));
    expect(info).toHaveBeenCalledWith('tournaments.detail.loadSubscriptionFailed');
  });

  // ----- Favoriten-Ansicht ueber tournament-favorites.util, gecacht (W5 F6-024) -----

  const id = '990024';
  const keys = [`public_fav_players_${id}`, `public_fav_teams_${id}`, `public_fav_filter_${id}`];
  const players = [
    { snr: 1, name: 'Alice', teamName: 'Red' },
    { snr: 2, name: 'Bob', teamName: 'Red' },
    { snr: 3, name: 'Carol', teamName: 'Blue' },
  ];
  const teams = [{ snr: 10, name: 'Red' }, { snr: 11, name: 'Blue' }];

  afterEach(() => keys.forEach(k => localStorage.removeItem(k)));

  /** Oeffentliche Seite mit Alice als lokalem Favoriten und eingeschaltetem Filter; Spieler/Teams bleiben offen. */
  async function render() {
    localStorage.setItem(keys[0], JSON.stringify([1]));
    localStorage.setItem(keys[2], JSON.stringify(true));
    await TestBed.configureTestingModule({
      imports: [PublicTournamentComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id }) } } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(PublicTournamentComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges(); // ngOnInit
    http.expectOne(`/api/tournaments/${id}`).flush({ id: 1, name: 'Open', chessResultsId: id, totalRounds: 0 });
    return { fixture, http, c: fixture.componentInstance };
  }

  it('reicht mat-table bei aktivem Filter je Aenderungslauf DASSELBE Array (kein Getter, der neu filtert)', async () => {
    const { fixture, http, c } = await render();
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    fixture.detectChanges();

    expect(c.displayedPlayers.map(p => p.name)).toEqual(['Alice', 'Bob']);
    expect(c.displayedPlayers).toBe(c.displayedPlayers);
    expect(c.displayedTeams).toBe(c.displayedTeams);
    expect(c.displayedPairings).toBe(c.displayedPairings);
  });

  // d8-t-teilen-link-abgeschnitten / d8-t-share-url-mobil-abgeschnitten
  it('öffnet „Teilen“ ohne Fokus im Linkfeld (autoFocus dialog)', async () => {
    const { fixture, http } = await render();
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    const open = spyOn((fixture.componentInstance as unknown as { dialog: MatDialog }).dialog, 'open').and.returnValue({} as never);
    fixture.componentInstance.share();
    expect(open.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ autoFocus: 'dialog' }));
    expect((open.calls.mostRecent().args[1]!.data as { name: string }).name).withContext('nennt das Turnier').toBe(fixture.componentInstance.tournament!.name);
  });

  // d9-t-team-dialog-schliessen-gefuellt
  it('öffnet das Mannschaftsfenster mit Fokus auf der Dialogfläche (autoFocus dialog)', async () => {
    const { fixture, http } = await render();
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    const c = fixture.componentInstance as unknown as { dialog: MatDialog; tournaments: { getTeam: unknown } };
    spyOn(c.tournaments as never, 'getTeam').and.returnValue(of({ name: 'Red', players: [] }) as never);
    const open = spyOn(c.dialog, 'open').and.returnValue({} as never);
    fixture.componentInstance.showTeamPlayers('Red');
    expect(open.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ autoFocus: 'dialog' }));
  });

  /** b1-t-paarungen-leer-ohne-weg: hier gibt es kein „Aktualisieren" — leere Paarungen verweisen auf die volle Ansicht. */
  it('gibt den Tabellen statt „Aktualisieren" den Link zur vollen Ansicht', async () => {
    const { fixture, http } = await render();
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    fixture.detectChanges();
    const tables = fixture.debugElement.query(By.directive(TournamentTablesComponent)).componentInstance as TournamentTablesComponent;
    expect(tables.canRefresh).toBeFalse();
    expect(tables.fullViewLink).toEqual(['/tournaments', id]);
  });

  it('hat neben dem Titel ein ⋮-Menue mit Teilen und chess-results (t-head-buttons, am Handy statt der Symbolkreise)', async () => {
    const { fixture, http } = await render();
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    fixture.detectChanges();
    const more = (fixture.nativeElement as HTMLElement).querySelector('.title-row .more-actions') as HTMLButtonElement;
    expect(more.getAttribute('aria-label')).toBe('common.moreActions');
    more.click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll('.mat-mdc-menu-panel [mat-menu-item]')).map(i => i.textContent!);
    expect(items.length).toBe(3);
    expect(items[0]).toContain('tournaments.actions.share');
    expect(items[1]).toContain('tournamentDirectory.openChessResults');
    // d2-t-detail-vorlauf: „Volle Ansicht" steht am Handy im ⋮-Menue statt als eigene Knopfzeile.
    expect(items[2]).toContain('tournaments.actions.openFull');
  });

  it('nimmt „Volle Ansicht" am Handy aus der Knopfreihe (d2-t-detail-vorlauf)', async () => {
    const frame = window.frameElement as HTMLElement | null;
    if (!frame) pending('Karma laeuft nicht im iframe — der Viewport laesst sich nicht verstellen');
    const prev = frame!.style.width;
    frame!.style.width = '360px';
    await new Promise<void>(r => requestAnimationFrame(() => r()));
    try {
      const { fixture, http } = await render();
      http.expectOne(`/api/tournaments/${id}/players`).flush(players);
      http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
      fixture.detectChanges();
      const full = (fixture.nativeElement as HTMLElement).querySelector('.action-bar .full-view') as HTMLElement;
      expect(getComputedStyle(full).display).toBe('none');
      const el = fixture.nativeElement as HTMLElement;
      const gap = el.querySelector('.action-bar .keep-label')!.getBoundingClientRect().top - el.querySelector('mat-card-title')!.getBoundingClientRect().bottom;
      expect(gap).withContext('Knöpfe kleben nicht am Titel (d14)').toBeGreaterThanOrEqual(8);
    } finally {
      frame!.style.width = prev;
    }
  });

  it('Teams vor Spielern geladen: das Team des favorisierten Spielers steht trotzdem in der Teamliste', async () => {
    const { http, c } = await render();
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    expect(c.displayedTeams).toEqual([]);
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    expect(c.displayedTeams.map(t => t.name)).toEqual(['Red']);
  });

  it('Rundenwechsel: eine spätere Antwort der älteren Runde überschreibt die gewählte nicht (G3-005)', async () => {
    const { http, c } = await render();
    c.onRoundChange(6);
    c.onRoundChange(7);
    const r6 = http.expectOne(`/api/tournaments/${id}/pairings?round=6`);
    const r7 = http.expectOne(`/api/tournaments/${id}/pairings?round=7`);
    r7.flush([{ boardNumber: 1, white: 'Runde7-W', black: 'Runde7-S', result: '' }]);
    if (!r6.cancelled) r6.flush([{ boardNumber: 1, white: 'Runde6-W', black: 'Runde6-S', result: '1-0' }]);

    expect(r6.cancelled).toBeTrue();
    expect(c.pairings.map(p => p.white)).toEqual(['Runde7-W']);
  });

  it('Sortieren, Filter und Sterne berechnen die angezeigten Zeilen neu', async () => {
    const { http, c } = await render();
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);

    c.onPlayerSort({ active: 'name', direction: 'desc' });
    expect(c.displayedPlayers.map(p => p.name)).toEqual(['Bob', 'Alice']);

    c.toggleTeamFavorite(teams[1] as any);
    expect(c.displayedPlayers.map(p => p.name)).toEqual(['Carol', 'Bob', 'Alice']);
    expect(c.displayedTeams.map(t => t.name)).toEqual(['Red', 'Blue']);

    c.onFavoritesToggle(false);
    c.onPlayerSort({ active: '', direction: '' });
    expect(c.displayedPlayers.length).toBe(3);
    expect(localStorage.getItem(keys[1])).toBe('[11]');
  });

  // UI-Sweep 2026-10-11 (r2-t-public-actions): dieselbe Knopfreihe wie /tournaments/:id — Merken primaer, Beobachten,
  // „Volle Ansicht", Teilen umrandet, Chess-Results als Textlink zuletzt; abgemeldet fuehren Merken und Beobachten zur Anmeldung.
  it('Knopfreihe: Merken, Beobachten, Volle Ansicht, Teilen, Chess-Results — in dieser Reihenfolge und diesen Stilen', async () => {
    const { fixture, http } = await render();
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    fixture.detectChanges();
    const bar = (fixture.nativeElement as HTMLElement).querySelector('.action-bar')!;
    const items = Array.from(bar.children) as HTMLElement[];
    expect(items.map(i => i.textContent!.trim())).toEqual([
      'bookmark_add tournamentDirectory.bookmark', 'notifications_active tournaments.actions.monitor',
      'open_in_full tournaments.actions.openFull',
      'share tournaments.actions.share', 'open_in_new tournaments.actions.chessResults']);
    expect(items[0].hasAttribute('mat-flat-button')).toBeTrue();
    expect(items[1].hasAttribute('mat-stroked-button')).toBeTrue();
    expect(items[1].getAttribute('aria-label')).toBe('tournaments.actions.monitor');
    expect(items[2].getAttribute('href')).toBe(`/tournaments/${id}`);
    expect(items[3].hasAttribute('mat-stroked-button')).toBeTrue();
    expect(items[4].hasAttribute('mat-button')).toBeTrue();
  });

  it('Beobachten ohne Anmeldung fuehrt zur Anmeldung (mit Ruecksprung), ohne einen Monitor anzulegen', async () => {
    localStorage.removeItem('rookhub_user');
    const { fixture, http, c } = await render();
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    c.monitor.toggle();
    expect(String(nav.calls.mostRecent().args[0])).toContain('/login?returnUrl=');
    http.expectNone(`/api/tournament-monitors/${id}`);
    fixture.destroy();
  });

  it('angemeldet: laedt den Stand der Beobachtung und schaltet sie mit demselben Endpunkt wie die Detailansicht ein', async () => {
    await TestBed.configureTestingModule({
      imports: [PublicTournamentComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id }) } } },
      ],
    }).compileComponents();
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.returnValue(true);
    spyOn(TestBed.inject(NotificationService), 'requestPermission').and.resolveTo('denied');
    const fixture = TestBed.createComponent(PublicTournamentComponent);
    const http = TestBed.inject(HttpTestingController);
    const c = fixture.componentInstance;
    fixture.detectChanges(); // ngOnInit
    http.expectOne('/api/subscriptions').flush([]);
    http.expectOne(`/api/tournament-monitors/${id}`).flush({ active: false, activeUntil: null, lastKnownRounds: 0 });
    http.expectOne(`/api/tournaments/${id}`).flush({ id: 1, name: 'Open', chessResultsId: id, totalRounds: 0 });
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    expect(c.monitor.monitoring()).toBeFalse();

    c.monitor.toggle();
    const start = http.expectOne(r => r.method === 'POST' && r.url === `/api/tournament-monitors/${id}`);
    start.flush({ active: true, activeUntil: '2026-10-11T20:00:00Z', lastKnownRounds: 3 });
    fixture.detectChanges();
    expect(c.monitor.monitoring()).toBeTrue();
    const monitorBtn = (fixture.nativeElement as HTMLElement).querySelector('.action-bar .monitor')!;
    expect(monitorBtn.getAttribute('aria-label')).toBe('tournaments.actions.monitoringUntil');
    expect(monitorBtn.querySelector('mat-icon')!.textContent!.trim()).toBe('notifications_off');
    fixture.destroy(); // beendet auch die 30-s-Abfrage (DestroyRef)
  });

  it('Merken ohne Anmeldung fuehrt zur Anmeldung, ohne etwas zu speichern', async () => {
    localStorage.removeItem('rookhub_user');
    const { fixture, http, c } = await render();
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    const router = TestBed.inject(Router);
    const nav = spyOn(router, 'navigateByUrl').and.resolveTo(true);
    c.subscribe();
    expect(nav).toHaveBeenCalled();
    expect(String(nav.calls.mostRecent().args[0])).toContain('/login');
    http.expectNone('/api/subscriptions');
    fixture.destroy();
  });

  // UI-Sweep u1 (u1-t-turnier-paarungen): auf /t/:id genauso — ab 2400 px Paarungen neben den Spielern, gleich geladen
  it('breit: lädt die Paarungen sofort und zeigt sie neben den Spielern', async () => {
    spyOn(window, 'matchMedia').and.callFake((q: string) => ({
      matches: q === '(min-width: 2400px)', media: q,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
    }) as unknown as MediaQueryList);
    const { fixture, http, c } = await render();
    http.expectOne(`/api/tournaments/${id}/players`).flush(players);
    http.expectOne(`/api/tournaments/${id}/teams`).flush(teams);
    http.expectOne(r => r.url.startsWith(`/api/tournaments/${id}/pairings`)).flush([]);
    fixture.detectChanges();
    expect(c.split()).toBeTrue();
    expect((fixture.nativeElement as HTMLElement).querySelector('.split-tables .split-pairings')).not.toBeNull();
  });

  // ----- d15-t-turnier-t-nicht-gefunden: 404 und Ladefehler sind zweierlei -----

  async function renderFailing(status: number) {
    await TestBed.configureTestingModule({
      imports: [PublicTournamentComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id }) } } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(PublicTournamentComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(`/api/tournaments/${id}`).flush('x', { status, statusText: 'x' });
    fixture.detectChanges();
    return { fixture, http, page: fixture.nativeElement as HTMLElement };
  }

  it('404: Karte „nicht gefunden“ mit Weg zum Turnierkalender', async () => {
    const { page } = await renderFailing(404);
    expect(page.querySelector('[role="alert"] app-share-unavailable')?.textContent).toContain('tournaments.detail.notFound');
    expect(page.querySelector('app-share-unavailable a[href="/tournaments/calendar"]')).toBeTruthy();
    expect(page.querySelector('app-load-error')).toBeNull();
  });

  it('Serverfehler: Ladefehler mit „Erneut versuchen“, das neu lädt', async () => {
    const { fixture, http, page } = await renderFailing(500);
    expect(page.querySelector('app-share-unavailable')).toBeNull();
    expect(page.querySelector('.load-failed a[href="/tournaments/calendar"]')).toBeTruthy();
    page.querySelector<HTMLButtonElement>('app-load-error button.retry')!.click();
    http.expectOne(`/api/tournaments/${id}`).flush({ id: 1, name: 'Open', chessResultsId: id, totalRounds: 0 });
    fixture.detectChanges();
    expect(page.querySelector('app-load-error')).toBeNull();
    expect(page.textContent).toContain('Open');
  });
});
