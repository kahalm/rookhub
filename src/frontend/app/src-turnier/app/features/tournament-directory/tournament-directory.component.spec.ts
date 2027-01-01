import { Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { ComponentFixture, DeferBlockBehavior, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { SnackbarService } from '@rh/core/snackbar.service';
import { GeolocationService } from '../../core/geolocation.service';
import { TournamentDirectoryComponent } from './tournament-directory.component';
import { DirectoryEntry, SearchProfile } from './tournament-directory.model';
import { TournamentMapComponent } from './tournament-map.component';
import { coarseRuleFor } from '@rh/testing/coarse-pointer-rules';

function profile(id: number, name: string): SearchProfile {
  return {
    id, name, placeQuery: null, lat: 47.8, lon: 13.04, radiusKm: 100,
    federations: [], speeds: [], weekendOnly: false, minPlayers: null, notifyNew: true, sortOrder: 0,
  };
}

function entry(id: string, name = 'Open Braunau'): DirectoryEntry {
  return {
    id, chessResultsId: id, name, federation: 'AUT', state: 'Salzburg',
    startDate: '2026-12-18', endDate: '2026-12-20', location: 'Ranshofen',
    timeControl: '90 min', speed: 'Standard', organizer: null, director: null, chiefArbiter: null,
    rounds: 7, playerCount: 20, lat: 48.2, lon: 13.0, geoSource: 'City', geoPlaceName: 'Ranshofen',
    distanceKm: 12.5, cancelled: false, subscribed: false, groupSize: 1, groups: [], venues: [],
    kind: 'Individual', isLeague: false, ageGroups: [], gender: 'Open',
    ignored: false, roundDates: [], sources: [],
  };
}

/**
 * Statt der Leaflet-Karte: die echte meldet ihren Ausschnitt selbst (nach dem ersten Zeichnen und
 * bei jeder Groessenaenderung) und loeste damit eigene, zeitabhaengige Kartenabfragen aus. Die
 * Markerliste wird wie in `groupByPoint` durchlaufen — ein Objekt statt einer Liste fiele hier auf.
 */
@Component({ selector: 'app-tournament-map', template: '' })
class MapStubComponent implements OnInit {
  private _entries: DirectoryEntry[] = [];
  @Input() set entries(value: DirectoryEntry[]) { this._entries = [...value]; }
  get entries(): DirectoryEntry[] { return this._entries; }
  @Input() centre: unknown;
  @Input() colourBy: unknown;
  @Input() initialView: unknown;
  @Output() colourByChange = new EventEmitter<unknown>();
  @Output() viewChanged = new EventEmitter<unknown>();
  @Output() boundsChanged = new EventEmitter<string>();
  @Output() tilesFailed = new EventEmitter<void>();
  @Output() entryIgnored = new EventEmitter<void>();
  @Output() entrySelected = new EventEmitter<DirectoryEntry>();
  /**
   * Der Umkreis beim AUFBAU. Die echte Karte liest `initialView` nur dann und vergleicht ihn mit
   * diesem Umkreis — kommt der Umkreis erst danach, passt sie ein (F6-018).
   */
  centreAtInit: unknown = 'nie gebaut';
  ngOnInit(): void { this.centreAtInit = this.centre; }
}

describe('TournamentDirectoryComponent', () => {
  /** Angemeldet? Gast-Tests setzen das vor dem Aufbau auf false (Turnierseite seit 0.643.0 ohne Konto offen). */
  let signedIn = true;
  beforeEach(() => { signedIn = true; });

  let fixture: ComponentFixture<TournamentDirectoryComponent>;
  let component: TournamentDirectoryComponent;
  let http: HttpTestingController;
  let navigate: jasmine.Spy;

  /** Die angemeldete Kennung der Tests — die gemerkte Ansicht liegt je Nutzer. */
  const ME = 1;
  const LOCAL_KEY = TournamentDirectoryComponent.viewKeyFor(ME)!;

  // Die Ansicht ueberlebt einen Seitenwechsel im localStorage — ohne Aufraeumen faerbte der
  // Zustand eines Tests auf den naechsten ab.
  const clearViewKeys = () => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith(TournamentDirectoryComponent.ViewKey)) localStorage.removeItem(k);
  };
  beforeEach(clearViewKeys);
  afterEach(clearViewKeys);

  async function setup(queryParams: Record<string, string> = {}, user: { id: number; impersonating?: boolean } = { id: ME },
                       viewState: 'none' | 'fail' | 'hold' = 'none') {
    await TestBed.configureTestingModule({
      imports: [TournamentDirectoryComponent],
      // Abschnitt „Live: Spieler, denen du folgst“ (1.066.0, @defer) hat eigene Specs — hier bleibt er zu.
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } },
        },
      ],
    }).compileComponents();

    const auth = TestBed.inject(AuthService);
    spyOnProperty(auth, 'currentUser', 'get').and.returnValue({
      token: 't', username: `u${user.id}`, userId: user.id, isAdmin: false, impersonating: !!user.impersonating,
    });
    spyOnProperty(auth, 'isImpersonating', 'get').and.returnValue(!!user.impersonating);

    // Diese Specs pruefen das ANGEMELDETE Verhalten (Gaeste: eigene Tests, seit 0.643.0 ohne Anmeldung offen).
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    fixture = TestBed.createComponent(TournamentDirectoryComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.detectChanges();
    if (viewState === 'fail') http.expectOne('/api/view-state/turnier.directory').flush('x', { status: 500, statusText: 'Server Error' });
    else if (viewState === 'none') flushViewState();
  }

  /**
   * Ohne Konto (seit 0.643.0): der Kalender laedt, aber kein Server-Stand und keine Suchprofile (beide gehoeren
   * einem Konto, die Abrufe endeten nur in 401). Die Filter merkt sich das Geraet unter dem Gast-Schluessel; „Neues
   * Suchprofil" fuehrt zur Anmeldung, und ein Hinweis sagt einmal, was ein Konto dazu bringt.
   */
  it('laesst Gaeste ohne Server-Stand und Suchprofile suchen und merkt die Filter auf dem Geraet', async () => {
    signedIn = false;
    await TestBed.configureTestingModule({
      imports: [TournamentDirectoryComponent],
      // Abschnitt „Live: Spieler, denen du folgst“ (1.066.0, @defer) hat eigene Specs — hier bleibt er zu.
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      ],
    }).compileComponents();
    const auth = TestBed.inject(AuthService);
    spyOnProperty(auth, 'currentUser', 'get').and.returnValue(null);
    spyOnProperty(auth, 'isLoggedIn', 'get').and.callFake(() => signedIn);
    fixture = TestBed.createComponent(TournamentDirectoryComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    const navigateByUrl = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.detectChanges();

    http.expectNone('/api/view-state/turnier.directory');
    http.expectNone('/api/tournament-search-profiles');
    flushList([]);
    fixture.detectChanges();

    // z1-t-calendar-gast-vorlauf: kein Kasten ueber den Reitern, sondern „Anmelden ⓘ" (Satz im ⓘ)
    expect(fixture.nativeElement.querySelector('.guest-hint')).toBeNull();
    const guest = fixture.nativeElement.querySelector('.profile-note.guest-note') as HTMLElement;
    expect(guest).not.toBeNull();
    expect(guest.querySelector('[aria-label="tournamentDirectory.guestHint"]')).not.toBeNull();
    expect(guest.querySelector('button.link-btn')!.textContent).toContain('nav.login');
    expect(localStorage.getItem(TournamentDirectoryComponent.viewKeyFor(null))).withContext('Gast-Stand').not.toBeNull();
    component.newProfile();
    expect(String(navigateByUrl.calls.mostRecent().args[0])).toContain('/login?returnUrl=');
    http.verify();
  });

  /**
   * Die Filterleiste fragt beim Start den beim NUTZER gespeicherten Zustand ab. In den Tests
   * antwortet er mit 204 („nichts gespeichert") — der interessante Fall ist der eigene Test
   * weiter unten, hier wuerde er nur jede Erwartung verschieben.
   *
   * <p>Auf das 204 folgt ein PUT (der lokale Zustand wird hinaufgeschoben) — der ist gedrosselt
   * und faellt in den Tests nie an, weil dort keine Zeit vergeht.</p>
   */
  function flushViewState(state: Record<string, unknown> | null = null) {
    const req = http.expectOne('/api/view-state/turnier.directory');
    if (state) req.flush(state);
    else req.flush(null, { status: 204, statusText: 'No Content' });
  }

  function flushProfiles(profiles: SearchProfile[]) {
    http.expectOne('/api/tournament-search-profiles').flush(profiles);
  }

  function flushList(items: DirectoryEntry[], total = items.length, truncated = false) {
    const req = http.expectOne(r => r.url === '/api/tournament-directory');
    req.flush({ items, total, truncated });
    return req;
  }

  it('lädt Profile und danach die Liste', async () => {
    await setup();
    flushProfiles([profile(1, 'Zuhause')]);
    flushList([entry('111')]);

    expect(component.profiles().length).toBe(1);
    expect(component.entries().length).toBe(1);
    http.verify();
  });

  it('wählt ohne Deep-Link das erste Suchprofil vor', async () => {
    // Ohne Vorauswahl sähe man beim ersten Öffnen alle Turniere Europas — der Umkreis ist
    // der eigentliche Zweck der Seite.
    await setup();
    flushProfiles([profile(3, 'Zuhause'), profile(4, 'Ferienhaus')]);
    const req = flushList([]);

    expect(component.filter.profileId).toBe(3);
    expect(req.request.params.get('profileId')).toBe('3');
    http.verify();
  });

  it('übernimmt ein Suchprofil aus dem Deep-Link der Umkreis-Meldung', async () => {
    await setup({ profile: '4' });
    flushProfiles([profile(3, 'Zuhause'), profile(4, 'Ferienhaus')]);
    flushList([]);

    expect(component.filter.profileId).toBe(4);
    http.verify();
  });

  it('ignoriert ein fremdes Profil im Deep-Link und fällt auf das erste zurück', async () => {
    await setup({ profile: '999' });
    flushProfiles([profile(3, 'Zuhause')]);
    flushList([]);

    expect(component.filter.profileId).toBe(3);
    http.verify();
  });

  it('führt ein per Deep-Link gemeldetes Turnier direkt auf seine Detailseite', async () => {
    // Das Turnier aus einer Absage- oder Änderungsmeldung liegt womöglich ausserhalb des
    // Umkreises oder ist abgesagt — in der gefilterten Liste wäre es nicht zu finden.
    await setup({ t: '1457129' });
    flushProfiles([]);

    expect(navigate).toHaveBeenCalledWith(['/tournaments/calendar', '1457129']);
    // Und die Liste darunter wird gar nicht erst geholt — man bleibt nicht hier.
    http.verify();
  });

  it('öffnet ein angeklicktes Turnier als eigene Seite', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    component.select(entry('42'));
    expect(navigate).toHaveBeenCalledWith(['/tournaments/calendar', '42']);
    http.verify();
  });

  /**
   * Codereview 2026-09-29, F6-008: im Kalender-Fenster gemerkt, Fenster zu, dasselbe Turnier
   * wieder geoeffnet — die neue Kurzansicht las das unveraenderte `subscribed: false`, zeigte
   * „Merken", und der Klick lief auf „schon gemerkt" (409).
   */
  it('schreibt „gemerkt" aus dem Kalender-Fenster in den Eintrag zurück', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    const closed = new Subject<DirectoryEntry | null>();
    const ref = { afterClosed: () => closed, componentInstance: { subscribed: true as boolean | null, ignored: false } };
    spyOn((component as any).dialog, 'open').and.returnValue(ref);

    const e = entry('77');
    component.openFromCalendar(e);
    closed.next(null);

    expect(e.subscribed).toBeTrue();
    // Nur gemerkt, nichts ausgeblendet: kein Neuladen, keine Navigation.
    expect(navigate).not.toHaveBeenCalled();
    http.verify();
  });

  it('lässt den Eintrag unberührt, wenn im Kalender-Fenster nichts gemerkt wurde', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    const closed = new Subject<DirectoryEntry | null>();
    const ref = { afterClosed: () => closed, componentInstance: { subscribed: null, ignored: false } };
    spyOn((component as any).dialog, 'open').and.returnValue(ref);

    const e = { ...entry('78'), subscribed: true };
    component.openFromCalendar(e);
    closed.next(null);

    expect(e.subscribed).toBeTrue();
    http.verify();
  });

  /**
   * Codereview 2026-09-29, F6-003: der Suchprofil-Dialog speichert selbst und schliesst mit dem
   * GESPEICHERTEN Profil; die Seite uebernimmt es nur noch — ohne eigene Anfrage.
   */
  it('übernimmt das im Dialog gespeicherte Suchprofil und wählt es', async () => {
    await setup();
    flushProfiles([profile(3, 'Zuhause')]);
    flushList([]);

    const open = spyOn((component as any).dialog, 'open').and.returnValue({ afterClosed: () => of(profile(21, 'Zweitwohnsitz')) });
    component.newProfile();

    expect(open).toHaveBeenCalled();
    // Kein POST von hier — gespeichert hat der Dialog.
    http.expectNone({ method: 'POST', url: '/api/tournament-search-profiles' });
    const req = flushList([]);
    expect(component.profiles().map(p => p.id)).toEqual([3, 21]);
    expect(component.filter.profileId).toBe(21);
    expect(req.request.params.get('profileId')).toBe('21');
    http.verify();
  });

  /**
   * Codereview 2026-09-29, F6-014: „Löschen" steht im Menü direkt unter „Bearbeiten" — ein
   * Fehlgriff ist per Rückgängig zurückzuholen, und ein Fehlschlag sagt „löschen", nicht „speichern".
   */
  it('löscht ein Suchprofil mit Rückgängig: gleiche Felder neu angelegt, alter Platz, wieder gewählt', async () => {
    await setup();
    flushProfiles([profile(3, 'Zuhause'), profile(4, 'Ferienhaus')]);
    flushList([]);
    const action = new Subject<void>();
    const show = spyOn(TestBed.inject(SnackbarService), 'show').and.returnValue({ onAction: () => action } as any);

    component.deleteProfile(profile(3, 'Zuhause'));
    http.expectOne({ method: 'DELETE', url: '/api/tournament-search-profiles/3' }).flush(null);
    flushList([]);   // das gewählte Profil ist weg → ohne Umkreis neu laden

    expect(component.profiles().map(p => p.id)).toEqual([4]);
    expect(component.filter.profileId).toBeNull();
    expect(show).toHaveBeenCalledWith('tournamentDirectory.profile.deleted', { action: 'common.undo', duration: 6000 });

    action.next();
    const post = http.expectOne({ method: 'POST', url: '/api/tournament-search-profiles' });
    const { id: _id, ...fields } = profile(3, 'Zuhause');
    expect(post.request.body).toEqual(fields);
    post.flush(profile(30, 'Zuhause'));
    const req = flushList([]);

    expect(component.profiles().map(p => p.id)).toEqual([30, 4]);
    expect(component.filter.profileId).toBe(30);
    expect(req.request.params.get('profileId')).toBe('30');
    http.verify();
  });

  it('ein gescheitertes Löschen meldet „nicht gelöscht" und lässt das Profil stehen', async () => {
    await setup();
    flushProfiles([profile(3, 'Zuhause')]);
    flushList([]);
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');

    component.deleteProfile(profile(3, 'Zuhause'));
    http.expectOne({ method: 'DELETE', url: '/api/tournament-search-profiles/3' })
      .flush('kaputt', { status: 500, statusText: 'Server Error' });

    expect(warn).toHaveBeenCalledWith('tournamentDirectory.profile.deleteError');
    expect(component.profiles().map(p => p.id)).toEqual([3]);
    expect(component.filter.profileId).toBe(3);
    http.verify();
  });

  it('ersetzt beim Bearbeiten das Profil durch die gespeicherte Fassung', async () => {
    await setup();
    flushProfiles([profile(3, 'Zuhause'), profile(4, 'Ferienhaus')]);
    flushList([]);

    spyOn((component as any).dialog, 'open').and.returnValue({ afterClosed: () => of({ ...profile(4, 'Ferienhaus'), radiusKm: 50 }) });
    component.editProfile(profile(4, 'Ferienhaus'));
    flushList([]);

    expect(component.profiles().find(p => p.id === 4)?.radiusKm).toBe(50);
    expect(component.profiles().length).toBe(2);
    http.verify();
  });

  it('lässt alles, wie es ist, wenn der Suchprofil-Dialog abgebrochen wird', async () => {
    await setup();
    flushProfiles([profile(3, 'Zuhause')]);
    flushList([]);

    spyOn((component as any).dialog, 'open').and.returnValue({ afterClosed: () => of(null) });
    component.newProfile();

    expect(component.profiles().length).toBe(1);
    expect(component.filter.profileId).toBe(3);
    http.verify();
  });

  it('baut nach der Rückkehr dieselbe Ansicht wieder auf', async () => {
    // Ohne das fiele der Weg „Turnier öffnen → zurück" auf die Vorgabefilter zurück.
    await setup();
    flushProfiles([profile(3, 'Zuhause'), profile(4, 'Ferienhaus')]);
    flushList([]);

    component.filter.profileId = 4;
    component.searchText = 'Braunau';
    component.applyRangePreset('year');
    http.expectOne(r => r.url === '/api/tournament-directory').flush({ items: [], total: 0, truncated: false });
    http.verify();

    // Seite verlassen und neu betreten — der TestBed muss dafuer wirklich zurueckgesetzt werden.
    TestBed.resetTestingModule();
    await setup();
    flushProfiles([profile(3, 'Zuhause'), profile(4, 'Ferienhaus')]);
    const req = flushList([]);

    expect(component.filter.profileId).toBe(4);
    expect(component.searchText).toBe('Braunau');
    expect(component.rangePreset).toBe('year');
    expect(req.request.params.get('q')).toBe('Braunau');
    http.verify();
  });

  it('vergisst ein gelöschtes Suchprofil und nimmt das erste, das es noch gibt', async () => {
    // Sonst suchte die Seite weiter um Koordinaten, zu denen es kein Profil mehr gibt.
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ profileId: 99 }));
    await setup();
    flushProfiles([profile(3, 'Zuhause')]);
    flushList([]);

    expect(component.filter.profileId).toBe(3);
    http.verify();
  });

  it('behält „kein Umkreis" als getroffene Wahl bei', async () => {
    // Null ist hier etwas anderes als „noch nichts gewählt" — sonst schnappt die Vorauswahl
    // bei jeder Rückkehr wieder zu.
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ profileId: null }));
    await setup();
    flushProfiles([profile(3, 'Zuhause')]);
    const req = flushList([]);

    expect(component.filter.profileId).toBeNull();
    expect(req.request.params.has('profileId')).toBeFalse();
    http.verify();
  });

  /** UX-041: „Rückgängig" nach dem Ausblenden setzt die Zeile an ihren alten Platz zurück. */
  it('setzt eine ausgeblendete Zeile nach „Rückgängig" wieder an ihren Platz', async () => {
    await setup();
    flushProfiles([]);
    flushList([entry('1'), entry('2'), entry('3')], 3);

    const undone = new Subject<void>();
    const middle = component.entries()[1];
    component.onIgnoredChanged({ entry: middle, ignored: true, undone });
    expect(component.entries().map(e => e.id)).toEqual(['1', '3']);
    expect(component.total()).toBe(2);

    undone.next();
    expect(component.entries().map(e => e.id)).toEqual(['1', '2', '3']);
    expect(component.total()).toBe(3);
    http.verify();
  });

  it('setzt beim Filterwechsel wieder auf Seite 1', async () => {
    await setup();
    flushProfiles([]);
    flushList([entry('1')], 200);

    component.loadMore();
    let req = http.expectOne(r => r.url === '/api/tournament-directory');
    expect(req.request.params.get('page')).toBe('2');
    req.flush({ items: [entry('2')], total: 200, truncated: false });
    expect(component.entries().length).toBe(2);

    component.searchText = 'Braunau';
    component.reload();
    req = http.expectOne(r => r.url === '/api/tournament-directory');
    expect(req.request.params.get('page')).toBe('1');
    expect(req.request.params.get('q')).toBe('Braunau');
    req.flush({ items: [entry('3')], total: 1, truncated: false });
    // Seite 1 ersetzt, statt an die alte Liste anzuhängen.
    expect(component.entries().length).toBe(1);
    http.verify();
  });

  it('lässt eine überholte Antwort die Liste NICHT ersetzen', async () => {
    // „Mehr laden" (Seite 2) anstossen, sofort den Filter wechseln: die alte Antwort traf früher
    // auf `page === 1` und ersetzte die Liste durch Seite 2 des vorigen Filters.
    await setup();
    flushProfiles([]);
    flushList([entry('1')], 200);

    component.loadMore();
    const stale = http.expectOne(r => r.url === '/api/tournament-directory');
    expect(stale.request.params.get('page')).toBe('2');

    component.searchText = 'Braunau';
    component.reload();
    const fresh = http.expectOne(r => r.url === '/api/tournament-directory');

    // Erst die ÜBERHOLTE Antwort, dann die aktuelle.
    stale.flush({ items: [entry('alt')], total: 200, truncated: false });
    fresh.flush({ items: [entry('neu')], total: 1, truncated: false });

    expect(component.entries().map(e => e.id)).toEqual(['neu']);
    expect(component.total()).toBe(1);
    http.verify();
  });

  it('hängt weitere Seiten an, statt sie zu ersetzen', async () => {
    await setup();
    flushProfiles([]);
    flushList([entry('1')], 100);

    component.loadMore();
    http.expectOne(r => r.url === '/api/tournament-directory')
      .flush({ items: [entry('2')], total: 100, truncated: false });

    expect(component.entries().map(e => e.id)).toEqual(['1', '2']);
    http.verify();
  });

  it('meldet den Kartenausschnitt und lädt nur dann Pins', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onBoundsChanged('47.0,12.0,48.0,14.0');
    const req = http.expectOne(r => r.url === '/api/tournament-directory/map');
    expect(req.request.params.get('bbox')).toBe('47.0,12.0,48.0,14.0');
    req.flush({ items: [entry('1')], truncated: false });

    expect(component.pins().length).toBe(1);
    expect(component.mapTruncated()).toBeFalse();
    http.verify();
  });

  /**
   * Die Karte kappt nach Startdatum. Unter einer gekappten Karte stand bisher nur „N Turniere im
   * Ausschnitt" — ganze Monate wirkten leer. Jetzt steht dort derselbe Hinweis wie in der Liste,
   * und er verschwindet wieder, sobald der Ausschnitt passt.
   */
  it('zeigt unter der Karte einen Hinweis, wenn der Ausschnitt gekappt ist', async () => {
    TestBed.overrideComponent(TournamentDirectoryComponent, {
      remove: { imports: [TournamentMapComponent] },
      add: { imports: [MapStubComponent] },
    });
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onTabChange(1);
    fixture.detectChanges();
    await fixture.whenStable();
    const hint = () => (fixture.nativeElement as HTMLElement).querySelector('.map-truncated');

    component.onBoundsChanged('46.0,5.0,55.0,17.0');
    http.expectOne(r => r.url === '/api/tournament-directory/map')
      .flush({ items: [entry('1'), entry('2')], truncated: true });
    fixture.detectChanges();

    expect(component.pins().map(e => e.id)).toEqual(['1', '2']);
    expect(component.mapTruncated()).toBeTrue();
    expect(hint()?.textContent).toContain('tournamentDirectory.mapTruncated');

    component.onBoundsChanged('47.0,12.0,48.0,14.0');
    http.expectOne(r => r.url === '/api/tournament-directory/map')
      .flush({ items: [entry('1')], truncated: false });
    fixture.detectChanges();

    expect(component.mapTruncated()).toBeFalse();
    expect(hint()).toBeNull();
    http.verify();
  });

  it('Kalender: ein gekappter Monat sagt es, der nächste vollständige nicht mehr', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    // Der Reiterwechsel lädt, und die Reitergruppe meldet ihn beim Zeichnen noch einmal.
    const month = (truncated: boolean) => http.match(r => r.url === '/api/tournament-directory/calendar')
      .filter(r => !r.cancelled).forEach(r => r.flush({ tournaments: [], days: [], truncated }));
    component.onTabChange(2);
    fixture.detectChanges();
    await fixture.whenStable();
    month(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const hint = () => fixture.nativeElement.querySelector('.calendar-truncated');
    expect(hint()?.textContent).toContain('tournamentDirectory.calendarTruncated');
    component.onMonthChanged({ year: 2027, month: 1 });
    month(false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(hint()).toBeNull();
    http.verify();
  });

  it('lädt beim Monatswechsel den Kalender neu', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onMonthChanged({ year: 2027, month: 1 });
    const req = http.expectOne(r => r.url === '/api/tournament-directory/calendar');
    expect(req.request.params.get('year')).toBe('2027');
    expect(req.request.params.get('month')).toBe('1');
    req.flush({ tournaments: [], days: [] });
    http.verify();
  });

  /**
   * Zweimal schnell weitergeblaettert (November, Dezember), und die November-Antwort kommt NACH der
   * Dezember-Antwort: vorher stand dann Dezember im Kopf und die November-Tage im Raster — leer,
   * die Agenda „kein Turnier" (Codereview F6-005).
   */
  it('lässt eine überholte Kalender-Antwort den angezeigten Monat NICHT überschreiben', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    const calendarReq = () => http.expectOne(r => r.url === '/api/tournament-directory/calendar');
    const month = (date: string, id: string) => ({ tournaments: [entry(id)], days: [{ date, ids: [id] }] });

    component.onMonthChanged({ year: 2026, month: 11 });
    const stale = calendarReq();
    component.onMonthChanged({ year: 2026, month: 12 });
    const fresh = calendarReq();
    expect(fresh.request.params.get('month')).toBe('12');

    // Erst die AKTUELLE, dann die überholte Antwort.
    fresh.flush(month('2026-12-18', 'dez'));
    stale.flush(month('2026-11-14', 'nov'));

    expect(component.calendarDays().map(d => d.date)).toEqual(['2026-12-18']);
    expect(component.calendarLoading()).toBeFalse();
    http.verify();
  });

  it('beendet das Laden des Kalenders erst mit der Antwort der aktuellen Anfrage', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    const calendarReq = () => http.expectOne(r => r.url === '/api/tournament-directory/calendar');

    component.onMonthChanged({ year: 2026, month: 11 });
    const stale = calendarReq();
    component.onMonthChanged({ year: 2026, month: 12 });
    const fresh = calendarReq();

    stale.flush({ tournaments: [entry('nov')], days: [{ date: '2026-11-14', ids: ['nov'] }] });
    expect(component.calendarDays()).toEqual([]);
    expect(component.calendarLoading()).withContext('überholte Antwort beendet das Laden nicht').toBeTrue();

    fresh.flush({ tournaments: [entry('dez')], days: [{ date: '2026-12-18', ids: ['dez'] }] });
    expect(component.calendarDays().map(d => d.date)).toEqual(['2026-12-18']);
    expect(component.calendarLoading()).toBeFalse();
    expect(component.calendarFailed()).toBeFalse();
    http.verify();
  });

  it('ignoriert den Fehler einer überholten Kalender-Anfrage', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    const calendarReq = () => http.expectOne(r => r.url === '/api/tournament-directory/calendar');

    component.onMonthChanged({ year: 2026, month: 11 });
    const stale = calendarReq();
    component.onMonthChanged({ year: 2026, month: 12 });
    const fresh = calendarReq();

    fresh.flush({ tournaments: [entry('dez')], days: [{ date: '2026-12-18', ids: ['dez'] }] });
    stale.flush('kaputt', { status: 500, statusText: 'Server Error' });

    expect(component.calendarFailed()).toBeFalse();
    expect(component.calendarDays().map(d => d.date)).toEqual(['2026-12-18']);
    http.verify();
  });

  /**
   * Der retryInterceptor haelt einen 502/503/504 bis zu ~3,5 s zurueck — ein scheiternder Monat
   * kommt so oft NACH dem Weiterblaettern an, aber auch davor. Scheitert der ueberholte Monat
   * ZUERST, darf ueber dem danach geladenen Monat kein Fehlerbalken stehen bleiben (UX-040).
   */
  it('lässt über einem geladenen Monat keinen Fehlerbalken einer überholten Anfrage stehen', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    component.onTabChange(2);
    http.expectOne(r => r.url === '/api/tournament-directory/calendar').flush({ tournaments: [], days: [] });
    const calendarReq = () => http.expectOne(r => r.url === '/api/tournament-directory/calendar');

    component.onMonthChanged({ year: 2026, month: 11 });
    const stale = calendarReq();
    component.onMonthChanged({ year: 2026, month: 12 });
    const fresh = calendarReq();

    // Erst scheitert die ÜBERHOLTE, dann kommt die aktuelle Antwort.
    stale.flush('kaputt', { status: 503, statusText: 'Service Unavailable' });
    expect(component.calendarFailed()).withContext('überholter Fehler zählt nicht').toBeFalse();
    fresh.flush({ tournaments: [entry('dez')], days: [{ date: '2026-12-18', ids: ['dez'] }] });
    fixture.detectChanges();

    expect(component.calendarFailed()).toBeFalse();
    expect(component.calendarDays().map(d => d.date)).toEqual(['2026-12-18']);
    expect((fixture.nativeElement as HTMLElement).querySelector('.load-failed')).toBeNull();
    http.verify();
  });

  it('schränkt standardmäßig aufs kommende Quartal ein', async () => {
    // Ohne Vorgabe stehen über tausend Turniere bis weit ins nächste Jahr in der Liste.
    await setup();
    flushProfiles([]);
    const req = flushList([]);

    const from = new Date(req.request.params.get('from')!);
    const to = new Date(req.request.params.get('to')!);
    const monate = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
    expect(component.rangePreset).toBe('quarter');
    expect(monate).toBe(3);
    http.verify();
  });

  /**
   * Codereview UX-039: der Server liefert erst, was im Zeitraum BEGINNT, dann was schon laeuft.
   * Die Liste setzt den zweiten Teil als eigenen Block „laeuft bereits" ab — sonst sehen die
   * Saisonligen wie Termine der naechsten Wochen aus.
   */
  it('zeigt bereits laufende Wettbewerbe als eigenen Block unter den kommenden', async () => {
    await setup();
    flushProfiles([]);
    flushList([entry('111', 'Open Braunau'), { ...entry('222', 'Landesliga'), ongoing: true }], 30);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const block = root.querySelector('.ongoing-block') as HTMLElement;
    expect(block).withContext('Block „laeuft bereits"').not.toBeNull();
    expect(block.querySelector('.block-title')?.textContent?.trim()).toBe('tournamentDirectory.ongoing.title');
    expect([...block.querySelectorAll('.tc-name')].map(n => n.textContent?.trim())).toEqual(['Landesliga']);
    const upcoming = root.querySelector('.tab-body > .entry-grid') as HTMLElement;
    expect([...upcoming.querySelectorAll('.tc-name')].map(n => n.textContent?.trim())).toEqual(['Open Braunau']);
    // Die Zahl darueber zaehlt beide Bloecke zusammen.
    expect(component.entries().length).toBe(2);
    http.verify();
  });

  it('zeigt ohne laufende Wettbewerbe keinen zweiten Block', async () => {
    await setup();
    flushProfiles([]);
    flushList([entry('111')]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.ongoing-block')).toBeNull();
    http.verify();
  });

  /**
   * Codereview UX-039: unplausible Laufzeiten sind standardmaessig aus; der Schalter holt sie
   * zurueck, zaehlt als Zusatzfilter und ueberlebt den Seitenwechsel wie „Ligen ausblenden".
   */
  it('blendet unplausible Zeiträume standardmäßig aus und holt sie auf Wunsch zurück', async () => {
    await setup();
    flushProfiles([]);
    const first = flushList([]);
    expect(first.request.params.has('includeImplausible')).toBeFalse();
    expect(component.activeExtraFilters).toBe(0);

    component.onIncludeImplausibleChange(true);
    const req = http.expectOne(r => r.url === '/api/tournament-directory');
    expect(req.request.params.get('includeImplausible')).toBe('true');
    req.flush({ items: [], total: 0, truncated: false });

    expect(component.activeExtraFilters).toBe(1);
    expect(JSON.parse(localStorage.getItem(LOCAL_KEY)!).includeImplausible).toBeTrue();
    http.verify();
  });

  it('übernimmt „unplausible zeigen" aus der gemerkten Ansicht', async () => {
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ tab: 'list', includeImplausible: true }));

    await setup();
    flushProfiles([]);
    const req = flushList([]);

    expect(component.filter.includeImplausible).toBeTrue();
    expect(req.request.params.get('includeImplausible')).toBe('true');
    http.verify();
  });

  /**
   * Codereview UX-039: die Vorgabe heisst „Naechste drei Monate", denn so rechnet `rangeFor`
   * (heute + 3 Monate). „Naechstes Quartal" las sich wie das Kalenderquartal Q4.
   */
  it('beschriftet die Vorgabe als die nächsten drei Monate, nicht als Quartal', async () => {
    const expected: Record<string, RegExp> = { en: /three months/i, de: /drei Monate/i, hr: /tri mjeseca/i, hu: /három hónap/i };
    for (const [lang, pattern] of Object.entries(expected)) {
      let json: { tournamentDirectory: { range: { quarter: string } } } | null = null;
      for (const url of [`/i18n/${lang}.json`, `/base/i18n/${lang}.json`]) {
        const res = await fetch(url);
        if (res.ok) { json = await res.json(); break; }
      }
      expect(json?.tournamentDirectory.range.quarter).withContext(lang).toMatch(pattern);
    }
  });

  it('lässt „Alles Kommende" das Enddatum weg', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    component.applyRangePreset('all');
    const req = http.expectOne(r => r.url === '/api/tournament-directory');
    expect(req.request.params.has('from')).toBeTrue();
    expect(req.request.params.has('to')).toBeFalse();
    req.flush({ items: [], total: 0, truncated: false });
    http.verify();
  });

  it('zählt nur die eingeklappten Zusatzfilter', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    expect(component.activeExtraFilters).toBe(0);
    component.filter.speed = 'Blitz';
    component.filter.weekendOnly = true;
    expect(component.activeExtraFilters).toBe(2);
    // Der Zeitraum gehört zur immer sichtbaren Zeile und zählt deshalb nicht mit.
    component.applyRangePreset('year');
    http.expectOne(r => r.url === '/api/tournament-directory').flush({ items: [], total: 0, truncated: false });
    expect(component.activeExtraFilters).toBe(2);
    http.verify();
  });

  it('setzt den Filter zurück und landet wieder beim Quartal', async () => {
    await setup();
    flushProfiles([profile(1, 'Zuhause')]);
    flushList([]);

    component.filter.text = 'Braunau';
    component.filter.speed = 'Blitz';
    component.applyRangePreset('all');
    http.expectOne(r => r.url === '/api/tournament-directory').flush({ items: [], total: 0, truncated: false });

    component.resetFilter();
    const req = http.expectOne(r => r.url === '/api/tournament-directory');

    expect(component.filter.speed).toBeNull();
    expect(component.filter.profileId).toBeNull();
    expect(component.rangePreset).toBe('quarter');
    expect(req.request.params.has('to')).toBeTrue();
    req.flush({ items: [], total: 0, truncated: false });
    http.verify();
  });

  it('meldet fehlgeschlagene Kartenkacheln, statt schwarz zu bleiben', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    expect(component.tilesFailed()).toBeFalse();
    component.onTilesFailed();
    expect(component.tilesFailed()).toBeTrue();
    http.verify();
  });

  it('verkraftet einen Fehler beim Laden der Profile und zeigt trotzdem die Liste', async () => {
    await setup();
    http.expectOne('/api/tournament-search-profiles').flush('kaputt', { status: 500, statusText: 'Server Error' });
    flushList([entry('1')]);

    expect(component.entries().length).toBe(1);
    http.verify();
  });

  // ----- Fehler sehen nicht wie „leer" aus (Codereview UX-040) ---------------

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const serverError = { status: 500, statusText: 'Server Error' };

  it('zeigt bei gescheiterter Liste „Erneut versuchen" statt „keine Turniere"', async () => {
    await setup();
    flushProfiles([profile(1, 'Zuhause')]);
    http.expectOne(r => r.url === '/api/tournament-directory').flush('kaputt', serverError);
    fixture.detectChanges();

    expect(component.listFailed()).toBeTrue();
    expect(text()).toContain('tournamentDirectory.loadError');
    expect(text()).not.toContain('tournamentDirectory.empty');
    // geteilter Fehlerblock mit Ursache (UX-040/UX-074, Entscheidung 25.10.)
    expect((fixture.nativeElement as HTMLElement).querySelector('app-load-error .cause')?.textContent).toContain('common.loadCause.status');

    const retry = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.load-failed button');
    expect(retry).withContext('Erneut-versuchen-Knopf fehlt').toBeTruthy();
    retry!.click();
    flushList([entry('1')]);
    fixture.detectChanges();

    expect(component.listFailed()).toBeFalse();
    expect(component.entries().length).toBe(1);
    expect((fixture.nativeElement as HTMLElement).querySelector('.load-failed')).toBeNull();
    http.verify();
  });

  it('leere Antwort: Leer-Text, kein Fehlerblock (UX-040)', async () => {
    await setup();
    flushProfiles([profile(1, 'Zuhause')]);
    flushList([]);
    fixture.detectChanges();
    expect(text()).toContain('tournamentDirectory.empty');
    expect((fixture.nativeElement as HTMLElement).querySelector('app-load-error')).toBeNull();
  });

  it('räumt bei gescheitertem Filterwechsel die Liste des alten Filters ab', async () => {
    await setup();
    flushProfiles([]);
    flushList([entry('1')]);

    component.searchText = 'Braunau';
    component.reload();
    http.expectOne(r => r.url === '/api/tournament-directory').flush('kaputt', serverError);

    expect(component.entries()).toEqual([]);
    expect(component.listFailed()).toBeTrue();
    http.verify();
  });

  it('behält die Liste, wenn nur „Mehr anzeigen" scheitert', async () => {
    await setup();
    flushProfiles([]);
    flushList([entry('1')], 100);

    component.loadMore();
    http.expectOne(r => r.url === '/api/tournament-directory').flush('kaputt', serverError);

    expect(component.entries().map(e => e.id)).toEqual(['1']);
    expect(component.listFailed()).toBeFalse();

    // Der zweite Klick ist der Erholungsweg: er muss Seite 2 erneut anfragen, nicht still Seite 3.
    expect(component.page).toBe(1);
    component.loadMore();
    const retry = http.expectOne(r => r.url === '/api/tournament-directory');
    expect(retry.request.params.get('page')).toBe('2');
    retry.flush({ items: [entry('2')], total: 100, truncated: false });
    expect(component.entries().map(e => e.id)).toEqual(['1', '2']);
    http.verify();
  });

  it('zeigt „Noch kein Suchprofil" nur, wenn die Profile wirklich geladen wurden', async () => {
    await setup();
    http.expectOne('/api/tournament-search-profiles').flush('kaputt', serverError);
    flushList([entry('1')]);
    fixture.detectChanges();

    expect(component.profilesLoaded()).toBeFalse();
    expect(fixture.nativeElement.querySelector('.profile-note')).toBeNull();
    http.verify();
  });

  it('zeigt „Noch kein Suchprofil" bei geladener, leerer Profilliste', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    fixture.detectChanges();

    // d2-t-calendar-filter-mobile: kein Banner mehr, sondern „Neues Suchprofil" + ⓘ (der Satz steht im ⓘ).
    const note = fixture.nativeElement.querySelector('.profile-note') as HTMLElement;
    expect(note).not.toBeNull();
    expect(note.querySelector('[aria-label="tournamentDirectory.noProfileHint"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('p.hint')?.textContent ?? '').not.toContain('tournamentDirectory.noProfileHint');
    http.verify();
  });

  it('haengt „Neues Suchprofil" an die Trefferzahl statt als Banner ueber die Reiter (d2-t-calendar-filter-mobile)', async () => {
    await setup();
    flushProfiles([]);
    flushList([entry('1')], 10);
    fixture.detectChanges();

    const count = fixture.nativeElement.querySelector('.tab-body .count') as HTMLElement;
    expect(count.querySelector('.profile-note')).not.toBeNull();
    // z1-t-calendar-count-link: Trennpunkt zwischen Zaehltext und Link
    expect(getComputedStyle(count.querySelector('.profile-note')!, '::before').content).toBe('"·"');
    http.verify();
  });

  // d3-t-kalender-vorlauf-zu-hoch: Boox 200 % (480 × 640) — die erste Karte begann bei 48 %. Im niedrigen Fenster steht der
  // Titel nur für Vorleser, sein ⓘ hinter der Zählzeile; im hohen Handyfenster bleibt alles wie gehabt.
  it('niedriges Fenster (480 × 640): Titel nur für Vorleser, ⓘ hinter der Trefferzahl', async () => {
    const frame = window.frameElement as HTMLElement | null;
    if (!frame) pending('Karma läuft nicht im iframe');
    await setup();
    flushProfiles([]);
    flushList([entry('1')], 10);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const prev = [frame!.style.width, frame!.style.height];
    try {
      frame!.style.width = '480px';
      frame!.style.height = '640px';
      await new Promise<void>(r => requestAnimationFrame(() => r()));
      expect(el.querySelector('.header h1')!.getBoundingClientRect().height).toBeLessThanOrEqual(1);
      // d8-t-doppeltes-info-symbol: steht „Neues Suchprofil ⓘ“ in der Zeile, trägt dessen ⓘ den Seitentext — EIN ⓘ statt zwei
      const shown = () => Array.from(el.querySelectorAll<HTMLElement>('.count app-help-hint'))
        .filter(h => getComputedStyle(h).display !== 'none');
      expect(el.querySelector('.count .profile-note')).not.toBeNull();
      expect(shown().length).toBe(1);
      expect(shown()[0].classList).toContain('note-help-low');
      expect(shown()[0].querySelector('[aria-label]')?.getAttribute('aria-label'))
        .toBe('tournamentDirectory.noProfileHint\n\ntournamentDirectory.help');
      frame!.style.height = '900px';
      await new Promise<void>(r => requestAnimationFrame(() => r()));
      expect(el.querySelector('.header h1')!.getBoundingClientRect().height).toBeGreaterThan(10);
      expect(getComputedStyle(el.querySelector('.count .low-help')!).display).toBe('none');
      expect(shown().map(h => h.classList.contains('note-help'))).toEqual([true]);
    } finally {
      [frame!.style.width, frame!.style.height] = prev;
    }
    http.verify();
  });

  // d8-t-doppeltes-info-symbol: ohne Hinweis in der Zeile (Profil vorhanden) bleibt das Seiten-ⓘ hinter der Trefferzahl
  it('niedriges Fenster mit Suchprofil: Seiten-ⓘ hinter der Trefferzahl', async () => {
    const frame = window.frameElement as HTMLElement | null;
    if (!frame) pending('Karma läuft nicht im iframe');
    await setup();
    flushProfiles([profile(1, 'Zuhause')]);
    flushList([entry('1')], 10);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const prev = [frame!.style.width, frame!.style.height];
    try {
      frame!.style.width = '480px';
      frame!.style.height = '640px';
      await new Promise<void>(r => requestAnimationFrame(() => r()));
      expect(el.querySelector('.count .profile-note')).toBeNull();
      expect(getComputedStyle(el.querySelector('.count .low-help')!).display).not.toBe('none');
    } finally {
      [frame!.style.width, frame!.style.height] = prev;
    }
    http.verify();
  });

  // d15-t-seitenhilfe-karte-kalender-niedrig, d15-t-kalender-filterknopf-hoehe-boox
  for (const [tab, name] of [[1, 'Karte'], [2, 'Kalender']] as const) {
    it(`niedriges Fenster: ${name} zeigt genau ein Seiten-ⓘ, der Filterknopf ist 44 px hoch`, async () => {
      const frame = window.frameElement as HTMLElement | null;
      if (!frame) pending('Karma läuft nicht im iframe');
      TestBed.overrideComponent(TournamentDirectoryComponent, {
        remove: { imports: [TournamentMapComponent] },
        add: { imports: [MapStubComponent] },
      });
      await setup();
      flushProfiles([profile(1, 'Zuhause')]);
      flushList([entry('1')], 10);
      const settle = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        http.match(r => r.url === '/api/tournament-directory/calendar').filter(r => !r.cancelled)
          .forEach(r => r.flush({ tournaments: [], days: [] }));
        fixture.detectChanges();
      };
      component.onTabChange(tab);
      await settle();
      await settle();
      const el = fixture.nativeElement as HTMLElement;
      const shown = () => [...el.querySelectorAll<HTMLElement>('app-help-hint')]
        .filter(h => h.getClientRects().length > 0 && h.querySelector('[aria-label]')?.getAttribute('aria-label')?.includes('tournamentDirectory.help'));
      const prev = [frame!.style.width, frame!.style.height];
      try {
        frame!.style.width = '480px';
        frame!.style.height = '640px';
        await new Promise<void>(r => requestAnimationFrame(() => r()));
        expect(shown().length).toBe(1);
        const low = shown()[0].closest('.low-help')!;
        expect(low).not.toBeNull();
        expect(getComputedStyle(low, '::before').content).toBe('none');
        // d16-t-karte-hilfezeichen-allein: hängt am letzten Wort, sonst brach es allein in eine neue Zeile um
        if (tab === 1) expect(shown()[0].closest('.located-only > .rh-nowrap')).withContext('im Satz').not.toBeNull();
        expect(el.querySelector('.filter-bar > .filter-toggle')!.getBoundingClientRect().height).toBe(44);
        const toolbar = el.querySelector('.cal-toolbar');
        if (toolbar) expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
        frame!.style.height = '900px';
        await new Promise<void>(r => requestAnimationFrame(() => r()));
        expect(shown().map(h => !!h.closest('.low-help'))).toEqual([false]);
      } finally {
        [frame!.style.width, frame!.style.height] = prev;
      }
    });
  }

  // d15-t-kalender-textlink-tippziel
  it('Wertechips unter der Suchleiste: mit dem Finger 44 px hoch (d16)', async () => {
    await setup();
    const rule = coarseRuleFor('.value-chip', '::after');
    expect(rule?.style.position).toBe('absolute');
    expect(rule?.style.inset).toBe('-7px 0px');
  });

  // d16-t-leerzustand-link-links, d16-t-leerzustand-aktion-linksbuendig
  it('Leerzustand: die Aktion steht mittig unter dem Satz', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const mid = (sel: string) => { const r = el.querySelector(sel)!.getBoundingClientRect(); return r.left + r.width / 2; };
    expect(Math.abs(mid('.profile-note') - mid('.empty-state'))).toBeLessThanOrEqual(1);
    const gap = el.querySelector('.profile-note')!.getBoundingClientRect().top - el.querySelector('.empty-state')!.getBoundingClientRect().bottom;
    expect(gap).withContext('rückt ins untere Polster (32 px) des Satzes').toBeLessThan(0);
    http.verify();
  });

  // d16-t-quelle-knopf-zweizeilig-gequetscht
  it('„Quelle vorschlagen“: zweizeilig wächst der Knopf mit dem Text', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.missing-row button')!;
    button.style.width = '200px';
    const label = button.querySelector<HTMLElement>('.mdc-button__label')!;
    label.textContent = 'Ein langer Knopftext, der in dieser Breite sicher in mehrere Zeilen umbricht';
    expect(label.getBoundingClientRect().height).withContext('bricht um').toBeGreaterThan(36);
    expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(label.getBoundingClientRect().height + 12);
    http.verify();
  });

  it('Textlinks in der Trefferzeile: mit dem Finger mindestens 44 px hoch', async () => {
    await setup();
    const rule = coarseRuleFor('.link-btn', '::after');
    expect(rule?.style.position).toBe('absolute');
    expect(rule?.style.inset).toBe('-10px 0px');
  });

  /** d2-t-calendar-filter-mobile: am Handy EINE Filterzeile; Zeitraum und Umkreis im Filterfeld, ihre Werte als Chips. */
  it('zeigt am Handy Zeitraum und Umkreis als Chips und legt die Felder ins Filterfeld', async () => {
    await setup();
    flushProfiles([]);
    flushList([entry('1')], 10);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const chips = [...root.querySelectorAll('.bar-chips .value-chip')].map(c => c.textContent!.trim());
    expect(chips.length).toBe(2);
    expect(chips[0]).toContain('tournamentDirectory.range.' + component.rangePreset);
    expect(chips[1]).toContain('tournamentDirectory.radius.any');

    (root.querySelector('.bar-chips .value-chip') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.filtersOpen).toBeTrue();
    expect(root.querySelectorAll('.filter-extra .extra-narrow').length).toBe(2);

    // Die Regel selbst (ein 390-px-Fenster laesst sich in Karma nicht herstellen).
    const hidden: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const rule of Array.from(rules)) {
        if (!(rule instanceof CSSMediaRule) || !rule.media.mediaText.includes('max-width: 768px')) continue;
        for (const inner of Array.from(rule.cssRules)) {
          if (inner instanceof CSSStyleRule && inner.selectorText.includes('.bar-wide') && inner.style.display === 'none') {
            hidden.push(inner.selectorText);
          }
        }
      }
    }
    expect(hidden.length).withContext('Zeitraum/Umkreis in der Leiste am Handy ausgeblendet').toBeGreaterThan(0);
    http.verify();
  });

  it('meldet einen gescheiterten Kalendermonat mit „Erneut versuchen"', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onTabChange(2);
    http.expectOne(r => r.url === '/api/tournament-directory/calendar').flush('kaputt', serverError);
    fixture.detectChanges();

    expect(component.calendarFailed()).toBeTrue();
    const retry = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.load-failed button');
    expect(retry).withContext('Erneut-versuchen-Knopf fehlt').toBeTruthy();
    expect(text()).not.toContain('tournamentDirectory.calendar.empty');

    retry!.click();
    http.expectOne(r => r.url === '/api/tournament-directory/calendar').flush({ tournaments: [], days: [] });
    expect(component.calendarFailed()).toBeFalse();
    http.verify();
  });

  /**
   * Codereview 2026-09-29, F6-018: die Karte wird bei jedem Reiterwechsel und nach „Turnier
   * öffnen → zurück" neu gebaut. Ohne gemerkten Ausschnitt begann sie jedes Mal bei Österreich.
   */
  it('reicht den gemerkten Kartenausschnitt nach Reiterwechsel und Rückkehr an die neue Karte', async () => {
    TestBed.overrideComponent(TournamentDirectoryComponent, {
      remove: { imports: [TournamentMapComponent] },
      add: { imports: [MapStubComponent] },
    });
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onTabChange(1);
    fixture.detectChanges();
    const bayern = { lat: 48.5, lon: 11.5, zoom: 9, centre: null };
    component.onMapViewChanged(bayern);
    component.onBoundsChanged('48.0,10.5,49.0,12.5');
    http.expectOne(r => r.url === '/api/tournament-directory/map').flush({ items: [], truncated: false });

    // Liste und zurueck zur Karte: eine NEUE Karte, die beim gemerkten Ausschnitt anfaengt.
    component.onTabChange(0);
    flushList([]);
    fixture.detectChanges();
    component.onTabChange(1);
    http.expectOne(r => r.url === '/api/tournament-directory/map').flush({ items: [], truncated: false });
    fixture.detectChanges();
    const stub = fixture.debugElement.query(By.directive(MapStubComponent)).componentInstance as MapStubComponent;
    expect(stub.initialView).toEqual(bayern);

    // Seite verlassen (Turnier geoeffnet) und neu betreten.
    TestBed.resetTestingModule();
    TestBed.overrideComponent(TournamentDirectoryComponent, {
      remove: { imports: [TournamentMapComponent] },
      add: { imports: [MapStubComponent] },
    });
    await setup();
    flushProfiles([]);
    fixture.detectChanges();
    expect(component.tab).toBe('map');
    expect(component.mapView).toEqual(bayern);
    const again = fixture.debugElement.query(By.directive(MapStubComponent)).componentInstance as MapStubComponent;
    expect(again.initialView).toEqual(bayern);
  });

  /**
   * Nachtrag F6-018, der Normalfall: Nutzer MIT Suchprofil. Die Karte entstand im ersten Durchlauf,
   * also bevor die Profile da waren — ohne Umkreis. Der gemerkte Ausschnitt (zum Profil-Umkreis)
   * galt dann nicht als eingepasst, und als das Profil eintraf, passte die Karte auf den ganzen
   * Kreis ein: nach „Turnier öffnen → zurück" war der Ausschnitt doch wieder weg.
   */
  it('baut die Karte nach der Rückkehr erst, wenn der Umkreis des Suchprofils feststeht', async () => {
    TestBed.overrideComponent(TournamentDirectoryComponent, {
      remove: { imports: [TournamentMapComponent] },
      add: { imports: [MapStubComponent] },
    });
    const view = { lat: 47.95, lon: 13.3, zoom: 13, centre: '47.8|13.04|100' };
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ tab: 'map', profileId: 3, mapView: view }));
    await setup();
    const stub = () => fixture.debugElement.query(By.directive(MapStubComponent))?.componentInstance as
      MapStubComponent | undefined;

    expect(stub()).withContext('Karte vor den Suchprofilen gebaut').toBeUndefined();
    expect((fixture.nativeElement as HTMLElement).querySelector('app-loading-spinner')).toBeTruthy();

    flushProfiles([profile(3, 'Zuhause')]);
    fixture.detectChanges();

    expect(stub()?.centreAtInit).toEqual({ lat: 47.8, lon: 13.04, radiusKm: 100 });
    expect(stub()?.initialView).toEqual(view);
    // Und nur EINE Pins-Abfrage beim Einstieg: die kommt mit dem ersten Ausschnitt der Karte,
    // nicht schon vorher aus einer Karte, die gleich darauf neu einpasst.
    http.verify();
  });

  /**
   * Nachtrag F6-018: Karte verschoben und gleich ein Turnier geöffnet — der Server-Stand ist
   * gedrosselt, und das Verlassen der Seite verwarf ihn. Beim Zurückkommen war der Server-Stand
   * dann der ÄLTERE, wich vom lokalen ab und überschrieb ihn.
   */
  it('schickt einen noch gedrosselten Ausschnitt beim Verlassen der Seite ab', async () => {
    TestBed.overrideComponent(TournamentDirectoryComponent, {
      remove: { imports: [TournamentMapComponent] },
      add: { imports: [MapStubComponent] },
    });
    // Uhr wie beim Drossel-Test: ohne sie liefe die Drossel in Echtzeit ab.
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 8, 30, 12, 0, 0));
    try {
      await setup();
      flushProfiles([]);
      flushList([]);
      component.onTabChange(1);
      fixture.detectChanges();
      const bayern = { lat: 48.5, lon: 11.5, zoom: 9, centre: null };
      component.onMapViewChanged(bayern);
      component.select(entry('42'));
      http.expectNone(r => r.method === 'PUT' && r.url === '/api/view-state/turnier.directory');

      fixture.destroy();

      const put = http.expectOne(r => r.method === 'PUT' && r.url === '/api/view-state/turnier.directory');
      expect(put.request.body).toEqual(jasmine.objectContaining({ tab: 'map', mapView: bayern }));
      put.flush(null, { status: 204, statusText: 'No Content' });
    } finally {
      jasmine.clock().uninstall();
    }
    http.verify();
  });

  it('startet ohne gemerkten Ausschnitt wie bisher und verwirft unbrauchbare Werte', async () => {
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ tab: 'list', mapView: { lat: 'x', lon: 11, zoom: 9 } }));
    await setup();
    flushProfiles([]);
    flushList([]);

    expect(component.mapView).toBeNull();
    http.verify();
  });

  it('meldet einen gescheiterten Kartenausschnitt statt „0 Turniere im Ausschnitt"', async () => {
    TestBed.overrideComponent(TournamentDirectoryComponent, {
      remove: { imports: [TournamentMapComponent] },
      add: { imports: [MapStubComponent] },
    });
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onTabChange(1);
    component.onBoundsChanged('47.0,12.0,48.0,14.0');
    http.expectOne(r => r.url === '/api/tournament-directory/map')
      .flush({ items: [entry('1')], truncated: true });
    expect(component.pins().length).toBe(1);

    // Neuer Ausschnitt scheitert: die alten Punkte gehören zu einem anderen Ausschnitt.
    component.onBoundsChanged('46.0,12.0,47.0,14.0');
    http.expectOne(r => r.url === '/api/tournament-directory/map').flush('kaputt', serverError);
    fixture.detectChanges();

    expect(component.mapFailed()).toBeTrue();
    expect(component.pins()).toEqual([]);
    expect(component.mapTruncated()).toBeFalse();
    expect(text()).toContain('tournamentDirectory.loadError');
    expect(text()).not.toContain('tournamentDirectory.pins');
    expect(text()).not.toContain('tournamentDirectory.mapTruncated');
    http.verify();
  });

  // ----- Ort, Umkreis und Standort ---------------------------------------

  it('nimmt einen Ort aus der Ortsliste als Suchmittelpunkt', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onPlaceInput('Hallein');
    // Die Ortssuche laeuft entprellt — ohne Warten liegt noch keine Anfrage vor.
    await new Promise(resolve => setTimeout(resolve, 300));
    const suggest = http.expectOne(r => r.url === '/api/tournament-directory/places');
    expect(suggest.request.params.get('q')).toBe('Hallein');
    suggest.flush([{ label: '5400 Hallein (AT)', country: 'AT', postalCode: '5400', lat: 47.68, lon: 13.1 }]);

    component.choosePlace(component.placeSuggestions()[0]);
    const req = flushList([]);

    expect(req.request.params.get('lat')).toBe('47.68');
    expect(req.request.params.get('lon')).toBe('13.1');
    // Ohne Vorgabe waere ein Mittelpunkt ohne Radius eine Angabe ohne Wirkung.
    expect(req.request.params.get('radiusKm')).toBe('100');
    http.verify();
  });

  // ----- Ortssuche ohne Treffer bzw. mit Fehler (Codereview F6-007) -----------

  it('sagt „kein Ort gefunden", statt nach der Sanduhr nichts zu zeigen', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onPlaceInput('Kleinstdorf');
    await new Promise(resolve => setTimeout(resolve, 300));
    http.expectOne(r => r.url === '/api/tournament-directory/places').flush([]);

    expect(component.placeSearching()).toBeFalse();
    expect(component.placeNoMatch()).toBeTrue();
    expect(component.placeSearchFailed()).toBeFalse();
    http.verify();
  });

  it('übersteht einen Fehler der Ortssuche — die nächste Eingabe sucht wieder', async () => {
    // Vorher beendete der erste Fehler den ganzen Such-Strom: danach setzte jede Eingabe nur
    // noch die Sanduhr, und sie blieb bis zum Neuladen stehen.
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onPlaceInput('Hallein');
    await new Promise(resolve => setTimeout(resolve, 300));
    http.expectOne(r => r.url === '/api/tournament-directory/places')
      .flush('kaputt', { status: 500, statusText: 'Server Error' });

    expect(component.placeSearching()).toBeFalse();
    expect(component.placeSearchFailed()).toBeTrue();
    expect(component.placeNoMatch()).toBeFalse();

    component.onPlaceInput('Halleinx');
    await new Promise(resolve => setTimeout(resolve, 300));
    http.expectOne(r => r.url === '/api/tournament-directory/places')
      .flush([{ label: '5400 Hallein (AT)', country: 'AT', postalCode: '5400', lat: 47.68, lon: 13.1 }]);

    expect(component.placeSuggestions().length).toBe(1);
    expect(component.placeSearchFailed()).toBeFalse();
    expect(component.placeSearching()).toBeFalse();
    http.verify();
  });

  /** Stellt „Kein Ort gefunden" her — Ausgangslage der drei folgenden Tests. */
  async function produceNoMatch() {
    component.onPlaceInput('Kleinstdorf');
    await new Promise(resolve => setTimeout(resolve, 300));
    http.expectOne(r => r.url === '/api/tournament-directory/places').flush([]);
    expect(component.placeNoMatch()).toBeTrue();
  }

  it('räumt „Kein Ort gefunden" ab, sobald der Standort im Feld steht', async () => {
    // Der Hinweis empfiehlt selbst den Standort-Knopf — danach darf er nicht weiter behaupten,
    // es sei kein Ort gefunden, waehrend im Feld schon einer steht.
    await setup();
    flushProfiles([]);
    flushList([]);
    await produceNoMatch();

    const geolocation = TestBed.inject(GeolocationService);
    spyOnProperty(geolocation, 'supported').and.returnValue(true);
    spyOn(geolocation, 'current').and.returnValue(of({ lat: 47.27, lon: 11.39, accuracyM: 30 }));

    component.useCurrentLocation();
    flushList([]);
    http.expectOne(r => r.url === '/api/tournament-directory/places/nearest')
      .flush({ label: '6020 Innsbruck (AT)', country: 'AT', postalCode: '6020', lat: 47.27, lon: 11.39 });

    expect(component.placeNoMatch()).toBeFalse();
    expect(component.placeSearchFailed()).toBeFalse();
    expect(component.placeSuggestions()).toEqual([]);
    http.verify();
  });

  it('räumt „Kein Ort gefunden" beim Zurücksetzen ab', async () => {
    // Sonst zeigt der naechste Fokus auf das leere Feld wieder „Kein Ort gefunden".
    await setup();
    flushProfiles([]);
    flushList([]);
    await produceNoMatch();

    component.resetFilter();
    flushList([]);

    expect(component.placeNoMatch()).toBeFalse();
    expect(component.placeSearchFailed()).toBeFalse();
    http.verify();
  });

  it('räumt „Kein Ort gefunden" beim Wechsel des Suchprofils ab', async () => {
    await setup();
    flushProfiles([profile(3, 'Zuhause')]);
    flushList([]);
    await produceNoMatch();

    component.onProfileChange(3);
    flushList([]);

    expect(component.placeLabel).toBe('Zuhause');
    expect(component.placeNoMatch()).toBeFalse();
    http.verify();
  });

  it('sagt unter der Karte, dass dort nur verortete Turniere stehen', async () => {
    TestBed.overrideComponent(TournamentDirectoryComponent, {
      remove: { imports: [TournamentMapComponent] },
      add: { imports: [MapStubComponent] },
    });
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onTabChange(1);
    component.onBoundsChanged('47.0,12.0,48.0,14.0');
    http.expectOne(r => r.url === '/api/tournament-directory/map').flush({ items: [], truncated: false });
    fixture.detectChanges();

    const count = (fixture.nativeElement as HTMLElement).querySelector('.count.map-count');
    expect(count?.textContent).toContain('tournamentDirectory.pinsLocatedOnly');
    // d12-t-karte-hinweis-punkt-am-zeilenanfang: Trenner per .rh-dots, kein „·“ als Text
    expect(count?.classList).toContain('rh-dots');
    expect(count?.textContent).not.toContain('·');
    expect(getComputedStyle(count!).marginTop).withContext('klebt nicht am Kartenrand (d14)').toBe('8px');
    http.verify();
  });

  /**
   * Ein selbst gewaehlter Ort ERSETZT das Profil. Liefe beides mit, gewaenne serverseitig das
   * Profil — das Ortsfeld behauptete dann etwas anderes, als die Liste darunter zeigt.
   */
  it('legt bei eigener Ortswahl das Suchprofil ab', async () => {
    await setup();
    flushProfiles([profile(3, 'Zuhause')]);
    flushList([]);
    expect(component.filter.profileId).toBe(3);

    component.choosePlace({ label: 'Wien (AT)', country: 'AT', postalCode: null, lat: 48.21, lon: 16.37 });
    const req = flushList([]);

    expect(component.filter.profileId).toBeNull();
    expect(req.request.params.get('profileId')).toBeNull();
    expect(req.request.params.get('lat')).toBe('48.21');
    http.verify();
  });

  /**
   * Text im Ortsfeld, der nicht zum gewaehlten Treffer passt, entwertet die Koordinaten. Ohne
   * das sucht die Seite weiter um Wien, waehrend „Berlin" im Feld steht.
   */
  it('verwirft die Koordinaten, sobald der Ortstext abweicht', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    component.choosePlace({ label: 'Wien (AT)', country: 'AT', postalCode: null, lat: 48.21, lon: 16.37 });
    flushList([]);

    component.onPlaceInput('Berl');
    await new Promise(resolve => setTimeout(resolve, 300));
    http.expectOne(r => r.url === '/api/tournament-directory/places').flush([]);

    expect(component.filter.lat).toBeNull();
    expect(component.filter.lon).toBeNull();
    http.verify();
  });

  it('übernimmt den Browser-Standort und trägt den nächsten Ort als Namen ein', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    const geolocation = TestBed.inject(GeolocationService);
    spyOnProperty(geolocation, 'supported').and.returnValue(true);
    spyOn(geolocation, 'current').and.returnValue(of({ lat: 47.27, lon: 11.39, accuracyM: 30 }));

    component.useCurrentLocation();

    // Die Suche laeuft SOFORT mit den Koordinaten — der Ortsname ist Beiwerk.
    const req = flushList([]);
    expect(req.request.params.get('lat')).toBe('47.27');
    expect(req.request.params.get('radiusKm')).toBe('100');

    const nearest = http.expectOne(r => r.url === '/api/tournament-directory/places/nearest');
    nearest.flush({ label: '6020 Innsbruck (AT)', country: 'AT', postalCode: '6020', lat: 47.27, lon: 11.39 });

    expect(component.placeLabel).toBe('6020 Innsbruck (AT)');
    http.verify();
  });

  /**
   * Kein Ort im Lexikon in Reichweite (Server: 204) darf die Suche nicht anhalten — die
   * Koordinaten sind ja da. Dann stehen sie selbst im Feld.
   */
  it('behält die Koordinaten, wenn kein Ortsname gefunden wird', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    const geolocation = TestBed.inject(GeolocationService);
    spyOnProperty(geolocation, 'supported').and.returnValue(true);
    spyOn(geolocation, 'current').and.returnValue(of({ lat: -33.86, lon: 151.2, accuracyM: 50 }));

    component.useCurrentLocation();
    flushList([]);
    http.expectOne(r => r.url === '/api/tournament-directory/places/nearest')
      .flush(null, { status: 204, statusText: 'No Content' });

    expect(component.filter.lat).toBe(-33.86);
    expect(component.placeLabel).toBe('-33.860, 151.200');
    http.verify();
  });

  it('meldet eine abgelehnte Standortfreigabe als solche', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    const geolocation = TestBed.inject(GeolocationService);
    spyOn(geolocation, 'current').and.returnValue(throwError(() => 'denied'));

    component.useCurrentLocation();

    // Unterschieden von „geht gerade nicht": nur hier hilft die Browser-Einstellung.
    expect(component.locationError()).toBe('denied');
    expect(component.locating()).toBeFalse();
    http.verify();
  });

  it('schickt einen selbst gewählten Umkreis mit und löst das Profil ab', async () => {
    await setup();
    flushProfiles([profile(3, 'Zuhause')]);
    flushList([]);

    component.onRadiusChange(25);
    const req = flushList([]);

    // Der Server nimmt bei gesetztem profileId DESSEN Radius — das Feld zeigte dann 25 km und
    // die Liste 100.
    expect(req.request.params.get('profileId')).toBeNull();
    expect(req.request.params.get('radiusKm')).toBe('25');
    expect(req.request.params.get('lat')).toBe('47.8');
    http.verify();
  });

  // ----- Publikum und Format ---------------------------------------------

  it('schickt Turnierart, Klassen und Geschlecht kommagetrennt mit', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onKindsChange(['Team']);
    flushList([]);
    component.onAgeGroupsChange(['U12', 'U14']);
    flushList([]);
    component.onGendersChange(['Female']);
    const req = flushList([]);

    expect(req.request.params.get('kinds')).toBe('Team');
    expect(req.request.params.get('ageGroups')).toBe('U12,U14');
    expect(req.request.params.get('genders')).toBe('Female');
    http.verify();
  });

  /**
   * „Nur Erwachsene" und eine gewaehlte Jugendklasse ergeben zwingend eine leere Liste — das
   * meint niemand, also schliessen sie sich gegenseitig aus.
   */
  it('schließt „nur Erwachsene" und eine Jugendklasse gegenseitig aus', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);

    component.onAgeGroupsChange(['U12']);
    flushList([]);
    component.onAdultsOnlyChange(true);
    let req = flushList([]);

    expect(component.filter.ageGroups).toEqual([]);
    expect(req.request.params.get('adultsOnly')).toBe('true');
    expect(req.request.params.get('ageGroups')).toBeNull();

    component.onAgeGroupsChange(['U12']);
    req = flushList([]);
    expect(component.filter.adultsOnly).toBeFalse();
    expect(req.request.params.get('adultsOnly')).toBeNull();
    http.verify();
  });

  it('sendet leere Filterlisten gar nicht', async () => {
    await setup();
    flushProfiles([]);
    const req = flushList([]);

    // Ein `kinds=` beantwortet die Frage „welche Arten" mit „keine" statt mit „alle".
    expect(req.request.params.get('kinds')).toBeNull();
    expect(req.request.params.get('ageGroups')).toBeNull();
    expect(req.request.params.get('genders')).toBeNull();
    http.verify();
  });

  /**
   * Ein Wert, den eine spaetere Fassung nicht mehr kennt, wuerde als Filter weiterlaufen, die
   * Liste unerklaerlich leer halten — und der Server wiese ihn mit 400 ab.
   */
  it('verwirft unbekannte Filterwerte aus der gemerkten Ansicht', async () => {
    localStorage.setItem(LOCAL_KEY, JSON.stringify({
      tab: 'list', ageGroups: ['U12', 'U13'], kinds: ['Team', 'Doubles'], genders: ['Mixed'],
    }));

    await setup();
    flushProfiles([]);
    const req = flushList([]);

    expect(component.filter.ageGroups).toEqual(['U12']);
    expect(component.filter.kinds).toEqual(['Team']);
    expect(req.request.params.get('genders')).toBeNull();
    http.verify();
  });

  it('merkt einen selbst gesetzten Ort über den Seitenwechsel hinweg', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    component.choosePlace({ label: 'Wien (AT)', country: 'AT', postalCode: null, lat: 48.21, lon: 16.37 });
    flushList([]);

    // Zweiter Aufbau, wie nach „Turnier oeffnen → zurueck".
    TestBed.resetTestingModule();
    await setup();
    flushProfiles([]);
    const req = flushList([]);

    expect(component.placeLabel).toBe('Wien (AT)');
    expect(req.request.params.get('lat')).toBe('48.21');
    http.verify();
  });

  /**
   * Der Hinweis steht UNTER den Reitern, gilt also fuer alle drei Ansichten. Die Luecke ist in
   * jeder gleich unsichtbar: das Verzeichnis speist sich aus chess-results, und wer dort nicht
   * ausschreibt, kommt hier nicht vor.
   */
  it('zeigt unter allen drei Ansichten den Hinweis auf ein fehlendes Turnier', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    fixture.detectChanges();

    const row = fixture.nativeElement.querySelector('.missing-row');
    expect(row).withContext('Hinweiszeile fehlt').toBeTruthy();
    expect(row.querySelector('button')).toBeTruthy();

    for (const tab of [1, 2]) {
      component.onTabChange(tab);
      if (tab === 2) {
        http.expectOne(r => r.url === '/api/tournament-directory/calendar')
          .flush({ tournaments: [], days: [] });
      }
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.missing-row')).toBeTruthy();
    }
    http.verify();
  });
  /**
   * Die Filtereinstellung gehoert dem NUTZER, nicht dem Browser: der Umkreis, den man am Rechner
   * eingestellt hat, war am Handy weg (nur `localStorage`). Weicht der beim Nutzer gespeicherte
   * Zustand ab, ist ER der juengere — geschrieben hat ihn das Geraet, an dem zuletzt gefiltert
   * wurde.
   */
  it('übernimmt den beim Nutzer gespeicherten Zustand und lädt damit neu', async () => {
    await TestBed.configureTestingModule({
      imports: [TournamentDirectoryComponent],
      // Abschnitt „Live: Spieler, denen du folgst“ (1.066.0, @defer) hat eigene Specs — hier bleibt er zu.
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap({}) } },
        },
      ],
    }).compileComponents();

    // Diese Specs pruefen das ANGEMELDETE Verhalten (Gaeste: eigene Tests, seit 0.643.0 ohne Anmeldung offen).
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    fixture = TestBed.createComponent(TournamentDirectoryComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.detectChanges();

    // Der Server hat einen Zustand: Reiter „Karte", eigener Umkreis, Text gesetzt.
    http.expectOne('/api/view-state/turnier.directory').flush({
      tab: 'map', rangePreset: 'quarter', federation: 'GER', text: 'open',
      lat: 47.8, lon: 13.04, radiusKm: 50, placeLabel: 'Salzburg',
      kinds: [], ageGroups: [], genders: [],
    });
    flushProfiles([]);

    expect(component.tab).toBe('map');
    expect(component.filter.federation).toBe('GER');
    expect(component.filter.text).toBe('open');
    expect(component.filter.radiusKm).toBe(50);
    expect(component.filter.lat).toBe(47.8);
  });

  /**
   * Hat der Server nichts, wird der geraetelokale Zustand hinaufgeschoben — beim ersten Aufruf
   * nach dieser Aenderung steht dort noch nichts, und die bestehende Einstellung soll nicht
   * verloren gehen. Der Weg ist gedrosselt, gepruefft wird deshalb der ausgeloeste Wunsch.
   */
  it('lädt ohne gespeicherten Zustand einfach mit der Vorgabe', async () => {
    await setup();
    flushProfiles([]);

    // Kein zweiter Ladevorgang: nichts weicht ab, also nichts nachzuziehen.
    const list = flushList([]);
    expect(list.request.params.has('from')).toBeTrue();
    http.verify();
  });

  // ----- Gemerkte Ansicht gehoert dem NUTZER (W3 F6-002) ----------------------

  /**
   * Geteiltes Geraet: A stellt einen Ort ein und meldet sich ab, B meldet sich an. B bekam vorher
   * A's Umkreis samt Koordinaten angezeigt — und schob ihn in SEIN Konto.
   */
  it('zeigt dem naechsten Nutzer desselben Geraets nicht den Ort des vorigen', async () => {
    await setup();
    flushProfiles([]);
    flushList([]);
    component.choosePlace({ label: '6130 Schwaz (AT)', country: 'AT', postalCode: '6130', lat: 47.35, lon: 11.71 });
    flushList([]);
    expect(component.placeLabel).toBe('6130 Schwaz (AT)');

    TestBed.resetTestingModule();
    await setup({}, { id: 2 });
    flushProfiles([]);
    const req = flushList([]);

    expect(component.placeLabel).toBe('');
    expect(component.filter.lat).toBeNull();
    expect(req.request.params.has('lat')).toBeFalse();
    http.verify();
  });

  /** Ein alter, nutzerloser Eintrag gehoert irgendwem — er wird weder gelesen noch liegen gelassen. */
  it('liest den alten nutzerlosen Schluessel nicht mehr und entfernt ihn', async () => {
    localStorage.setItem(TournamentDirectoryComponent.ViewKey, JSON.stringify({ placeLabel: 'Fremd', lat: 47.35, lon: 11.71, radiusKm: 25 }));
    await setup();
    flushProfiles([]);
    const req = flushList([]);

    expect(component.placeLabel).toBe('');
    expect(req.request.params.has('lat')).toBeFalse();
    expect(localStorage.getItem(TournamentDirectoryComponent.ViewKey)).toBeNull();
    http.verify();
  });

  /** Gegenprobe: ohne Einstieg-als-Nutzer geht der Zustand gedrosselt zum Server. */
  it('schreibt den Zustand gedrosselt zum Server', async () => {
    // Die Uhr VOR dem Aufbau: schon der Start (204 → hinaufschieben) stellt den Drossel-Timer. Und
    // mit Datum: debounceTime misst die Ruhezeit ueber scheduler.now(), nicht ueber den Timer allein.
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 8, 30, 12, 0, 0));
    try {
      await setup();
      flushProfiles([]);
      flushList([]);
      jasmine.clock().tick(1300);
      const put = http.expectOne(r => r.method === 'PUT' && r.url === '/api/view-state/turnier.directory');
      expect(put.request.body).toEqual(jasmine.objectContaining({ tab: component.tab, rangePreset: 'quarter' }));
      put.flush(null, { status: 204, statusText: 'No Content' });
    } finally {
      jasmine.clock().uninstall();
    }
    http.verify();
  });

  /**
   * Einstieg als Nutzer: der Admin sieht sich nur um — nichts davon (auch nicht die Vorgabe des
   * ersten Aufbaus) darf im Konto des Nutzers landen, der dort noch nichts gespeichert hat.
   */
  it('schreibt beim Einstieg als Nutzer nichts in das fremde Konto', async () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 8, 30, 12, 0, 0));
    try {
      await setup({}, { id: 7, impersonating: true });
      flushProfiles([]);
      flushList([]);
      component.choosePlace({ label: 'Wien (AT)', country: 'AT', postalCode: null, lat: 48.21, lon: 16.37 });
      flushList([]);
      jasmine.clock().tick(1300);
      expect(component.placeLabel).toBe('Wien (AT)');
      http.expectNone(r => r.method === 'PUT' && r.url === '/api/view-state/turnier.directory');
    } finally {
      jasmine.clock().uninstall();
    }
    http.verify();
  });

  /**
   * W5 F6-015: Scheitert der Abruf (Funkloch, 500), ist das NICHT „der Server hat nichts". Frueher
   * wurde dann der lokale (aeltere) Zustand hinaufgeschoben und ueberschrieb den Stand, den der
   * Nutzer an einem anderen Geraet eingestellt hatte.
   */
  it('schiebt bei gescheitertem Abruf den unveraenderten Stand nicht zum Server, eine spaetere Aenderung schon', async () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 8, 30, 12, 0, 0));
    try {
      await setup({}, { id: ME }, 'fail');
      flushProfiles([]);
      flushList([]);
      jasmine.clock().tick(1300);
      http.expectNone(r => r.method === 'PUT' && r.url === '/api/view-state/turnier.directory');

      // Was der Nutzer danach einstellt, ist juenger als jeder Server-Stand — das geht hinauf.
      component.choosePlace({ label: 'Wien (AT)', country: 'AT', postalCode: null, lat: 48.21, lon: 16.37 });
      flushList([]);
      jasmine.clock().tick(1300);
      const put = http.expectOne(r => r.method === 'PUT' && r.url === '/api/view-state/turnier.directory');
      expect(put.request.body).toEqual(jasmine.objectContaining({ placeLabel: 'Wien (AT)' }));
      put.flush(null, { status: 204, statusText: 'No Content' });
    } finally {
      jasmine.clock().uninstall();
    }
    http.verify();
  });

  /** Solange der Abruf aussteht, geht der erste Aufbau nicht hinauf; das 204 schiebt ihn danach hoch. */
  it('wartet mit dem Schreiben, bis der Server-Stand bekannt ist', async () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 8, 30, 12, 0, 0));
    try {
      await setup({}, { id: ME }, 'hold');
      flushProfiles([]);
      flushList([]);
      jasmine.clock().tick(1300);
      http.expectNone(r => r.method === 'PUT' && r.url === '/api/view-state/turnier.directory');

      flushViewState();
      jasmine.clock().tick(1300);
      http.expectOne(r => r.method === 'PUT' && r.url === '/api/view-state/turnier.directory')
        .flush(null, { status: 204, statusText: 'No Content' });
    } finally {
      jasmine.clock().uninstall();
    }
    http.verify();
  });

  /**
   * W5 F6-015 Nacharbeit: Kommt der Fehler VOR den Suchprofilen, setzt der erste Aufbau danach noch
   * Profil, Ort und Umkreis — das ist keine Aenderung des Nutzers und darf den Server nicht
   * ueberschreiben. Eine echte Aenderung geht hinauf, und ihr Zuruecknehmen ebenso: sonst bliebe der
   * Server auf dem verworfenen Zwischenstand stehen.
   */
  it('zaehlt nach Abruffehler vor den Suchprofilen den Profil-Aufbau nicht als Aenderung, das Zuruecknehmen schon', async () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 8, 30, 12, 0, 0));
    const isPut = (r: { method: string; url: string }) => r.method === 'PUT' && r.url === '/api/view-state/turnier.directory';
    try {
      await setup({}, { id: ME }, 'fail');
      flushProfiles([profile(3, 'Zuhause')]);
      flushList([]);
      expect(component.filter.profileId).toBe(3);
      jasmine.clock().tick(1300);
      http.expectNone(isPut);

      component.onColourByChange('kind');
      jasmine.clock().tick(1300);
      const put = http.expectOne(isPut);
      expect(put.request.body).toEqual(jasmine.objectContaining({ mapColourBy: 'kind', profileId: 3 }));
      put.flush(null, { status: 204, statusText: 'No Content' });

      component.onColourByChange('speed');
      jasmine.clock().tick(1300);
      const back = http.expectOne(isPut);
      expect(back.request.body).toEqual(jasmine.objectContaining({ mapColourBy: 'speed', profileId: 3 }));
      back.flush(null, { status: 204, statusText: 'No Content' });
    } finally {
      jasmine.clock().uninstall();
    }
    http.verify();
  });

  /**
   * Dasselbe in der anderen Reihenfolge (erst der Aufbau mit Profil, dann der Fehler). Das
   * Zuruecknehmen einer schon gesendeten Aenderung gleicht wieder dem Aufbau — es muss trotzdem
   * hinauf, sonst bliebe der Server auf dem verworfenen Zwischenstand.
   */
  it('schiebt bei Abruffehler nach dem Aufbau mit Suchprofil nichts hinauf, eine Aenderung und ihr Zuruecknehmen schon', async () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 8, 30, 12, 0, 0));
    const isPut = (r: { method: string; url: string }) => r.method === 'PUT' && r.url === '/api/view-state/turnier.directory';
    try {
      await setup({}, { id: ME }, 'hold');
      flushProfiles([profile(3, 'Zuhause')]);
      flushList([]);
      http.expectOne('/api/view-state/turnier.directory').flush('x', { status: 500, statusText: 'Server Error' });
      jasmine.clock().tick(1300);
      http.expectNone(isPut);

      component.onColourByChange('kind');
      jasmine.clock().tick(1300);
      const put = http.expectOne(isPut);
      expect(put.request.body).toEqual(jasmine.objectContaining({ mapColourBy: 'kind', profileId: 3 }));
      put.flush(null, { status: 204, statusText: 'No Content' });

      component.onColourByChange('speed');
      jasmine.clock().tick(1300);
      http.expectOne(isPut).flush(null, { status: 204, statusText: 'No Content' });
    } finally {
      jasmine.clock().uninstall();
    }
    http.verify();
  });
});
