import { Type, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { OverlayContainer } from '@angular/cdk/overlay';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideTranslateService } from '@ngx-translate/core';
import { useRealTranslations } from '../testing/real-translations';
import { AuthService } from './auth.service';
import { authGuard } from './auth.guard';
import { GUEST_START_URL, HandoffService } from './handoff.service';

/**
 * Der Sprung zwischen RookHub und der Turnierseite — und die geteilte Anmeldung, die ohne Sprung
 * auskommt. Beide Wege enden in `adoptSession`; geprueft wird vor allem, dass eine BESTEHENDE
 * Anmeldung nie ueberschrieben wird und ein Fehlschlag still bleibt.
 */
describe('HandoffService', () => {
  let svc: HandoffService;
  let auth: AuthService;
  let http: HttpTestingController;
  const url = location.pathname + location.search + location.hash;

  // Ein echtes (wenn auch ungezeichnetes) JWT: AuthService prueft das Ablaufdatum im payload —
  // mit einem Platzhalter-String gilt die Sitzung sofort als ungueltig.
  const jwt = (secondsFromNow = 3600) =>
    `header.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + secondsFromNow }))}.sig`;
  const session = { token: jwt(), username: 'u', userId: 7, isAdmin: false };

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    svc = TestBed.inject(HandoffService);
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    history.replaceState({}, '', url);
    localStorage.clear();
    sessionStorage.clear();
  });

  /** adoptSession zieht die Profil-Einstellungen nach — hier nur abraeumen, nicht Gegenstand. */
  function drainPreferences(): void {
    http.match('/api/profile').forEach(r => r.flush({}));
  }

  /** Laesst die Antwort einer Anfrage bis zur naechsten durchlaufen (sie folgt erst nach einem await). */
  const settle = () => new Promise<void>(r => setTimeout(r));
  const noContent = { status: 204, statusText: 'No Content' };

  it('holt sich beim Start die Anmeldung der Schwesterseite', async () => {
    // Der Nachweis ist ein HttpOnly-Cookie auf der Elterndomaene — hier nicht lesbar, nur der
    // Server kann sagen, ob es taugt.
    const done = svc.consumeIncoming();
    http.expectOne({ method: 'POST', url: '/api/auth/rh-session' }).flush(session);

    expect(await done).toBeTrue();
    expect(auth.currentUser?.userId).toBe(7);
    drainPreferences();
    http.verify();
  });

  it('bleibt still, wenn es keine geteilte Anmeldung gibt (204 ohne Rumpf)', async () => {
    const done = svc.consumeIncoming();
    http.expectOne('/api/auth/rh-session')
      .flush(null, { status: 204, statusText: 'No Content' });

    expect(await done).toBeFalse();
    expect(auth.currentUser).toBeNull();
    // adoptSession darf mit dem leeren Rumpf gar nicht erst laufen — sonst stuende "null" im Speicher.
    expect(localStorage.getItem('rookhub_user')).toBeNull();
    http.verify();
  });

  it('bleibt auch beim 401 einer aelteren API still', async () => {
    const done = svc.consumeIncoming();
    http.expectOne('/api/auth/rh-session')
      .flush('keine', { status: 401, statusText: 'Unauthorized' });

    expect(await done).toBeFalse();
    expect(auth.currentUser).toBeNull();
    http.verify();
  });

  it('fragt gar nicht erst, wenn hier schon jemand angemeldet ist', async () => {
    auth.adoptSession(session);

    expect(await svc.consumeIncoming()).toBeFalse();
    http.verify();
  });

  it('löst einen mitgebrachten Übergabe-Code ein und räumt ihn aus der Adresse', async () => {
    history.replaceState({}, '', `${location.pathname}?h=EINMAL`);

    const done = svc.consumeIncoming();
    // Unter dem Pfad des geteilten Cookies: nur dorthin schickt der Browser es mit, und der Server tauscht den
    // Code nur gegen das Cookie DESSELBEN Kontos (Codereview F1-008, Login-CSRF mit einem fremden Code).
    const req = http.expectOne('/api/auth/rh-session/handoff');
    expect(req.request.body).toEqual({ code: 'EINMAL' });
    req.flush(session);
    // Danach die Frage, ob der Tausch auch das geteilte Cookie angelegt hat (hier: nein).
    await settle();
    http.expectOne('/api/auth/rh-session').flush(null, noContent);

    expect(await done).toBeTrue();
    // Verbraucht — er hat im Verlauf nichts verloren.
    expect(location.search).not.toContain('h=');
    drainPreferences();
    http.verify();
  });

  it('fällt bei einem abgelaufenen Code NICHT auf die geteilte Anmeldung zurück', async () => {
    // Der Code war die Aussage „nimm DIESE Anmeldung mit". Schlägt sie fehl, gehört die
    // Anmeldemaske hin — sonst landete man still in einem anderen Konto als gedacht.
    history.replaceState({}, '', `${location.pathname}?h=ALT`);

    const done = svc.consumeIncoming();
    http.expectOne('/api/auth/rh-session/handoff')
      .flush('abgelaufen', { status: 400, statusText: 'Bad Request' });

    expect(await done).toBeFalse();
    http.verify();
  });

  describe('Impersonation, die mit einem Sprung kommt (1.074.0)', () => {
    const imp = { token: jwt(), username: 'spieler', userId: 9, isAdmin: false, impersonating: true, impersonatorUsername: 'chef' };
    const own = { token: jwt(), username: 'chef', userId: 1, isAdmin: true };

    afterEach(() => sessionStorage.clear());

    it('legt sich über eine bestehende eigene Anmeldung, nur für diesen Tab, und lässt sie unangetastet', async () => {
      auth.adoptSession(own);
      history.replaceState({}, '', `${location.pathname}?hi=IMP`);

      const done = svc.consumeIncoming();
      const req = http.expectOne('/api/auth/rh-session/handoff');
      expect(req.request.body).toEqual({ code: 'IMP' });
      req.flush(imp);

      expect(await done).toBeTrue();
      expect(location.search).not.toContain('hi=');
      expect(auth.currentUser?.userId).toBe(9);
      expect(auth.isImpersonating).toBeTrue();
      expect(auth.isTabImpersonation).toBeTrue();
      expect(auth.impersonatorUsername).toBe('chef');
      // Die eigene Anmeldung bleibt im localStorage, die Impersonation liegt nur im sessionStorage.
      expect(JSON.parse(localStorage.getItem('rookhub_user')!).userId).toBe(1);
      expect(JSON.parse(sessionStorage.getItem('rookhub_tab_impersonation')!).userId).toBe(9);
      // Kein Abgleich mit der geteilten Anmeldung — die Impersonation hängt nicht an ihr.
      http.expectNone('/api/auth/rh-session');
      drainPreferences();
      http.verify();
    });

    it('endet mit dem Knopf (bzw. Abmelden) und gibt die eigene Anmeldung zurück — ohne die geteilte zu beenden', async () => {
      auth.adoptSession(own);
      auth.adoptTabImpersonation(imp);
      drainPreferences();

      auth.logout();

      expect(auth.currentUser?.userId).toBe(1);
      expect(auth.isImpersonating).toBeFalse();
      expect(sessionStorage.getItem('rookhub_tab_impersonation')).toBeNull();
      http.expectNone('/api/auth/rh-session/end');
      drainPreferences();
      http.verify();
    });

    it('endet mit dem Ablauf der Restzeit — wie in RookHub, nur ohne Admin-Sicherung', () => {
      auth.adoptSession(own);
      auth.adoptTabImpersonation({ ...imp, token: jwt(-5) });

      expect(auth.isImpersonating).toBeFalse();
      expect(auth.currentUser?.userId).toBe(1);
      expect(sessionStorage.getItem('rookhub_tab_impersonation')).toBeNull();
      drainPreferences();
    });

    it('ohne eigene Anmeldung ist man nach dem Ende abgemeldet', () => {
      auth.adoptTabImpersonation(imp);
      expect(auth.isLoggedIn).toBeTrue();

      auth.stopImpersonation();

      expect(auth.isLoggedIn).toBeFalse();
      expect(localStorage.getItem('rookhub_user')).toBeNull();
      drainPreferences();
    });

    it('übersteht ein Neuladen des Tabs (sessionStorage) und überlagert dabei die eigene Anmeldung', () => {
      auth.adoptSession(own);
      auth.adoptTabImpersonation(imp);
      drainPreferences();

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
      const reloaded = TestBed.inject(AuthService);

      expect(reloaded.currentUser?.userId).toBe(9);
      expect(reloaded.isTabImpersonation).toBeTrue();
    });

    it('lässt in RookHub eine laufende Impersonation desselben Kontos stehen (Rücksprung, kein Konten-Mix)', async () => {
      auth.adoptSession(own);
      auth.impersonate({ ...imp });
      history.replaceState({}, '', `${location.pathname}?hi=ZURUECK`);

      const done = svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session/handoff').flush(imp);

      expect(await done).toBeTrue();
      expect(auth.isTabImpersonation).toBeFalse();
      expect(auth.currentUser?.userId).toBe(9);
      expect(sessionStorage.getItem('rookhub_tab_impersonation')).toBeNull();
      // Die Admin-Sicherung von RookHub bleibt — „Zurück zu Admin“ funktioniert weiter.
      expect(localStorage.getItem('rookhub_admin_user')).not.toBeNull();
      drainPreferences();
      http.verify();
    });

    it('übernimmt aus einem Impersonations-Code nie eine gewöhnliche Anmeldung', async () => {
      history.replaceState({}, '', `${location.pathname}?hi=KEINE`);

      const done = svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session/handoff').flush(session);       // Antwort ohne impersonating
      await settle();
      // Danach wie ohne Code: Frage nach der geteilten Anmeldung (hier: keine).
      http.expectOne('/api/auth/rh-session').flush(null, noContent);

      expect(await done).toBeFalse();
      expect(auth.currentUser).toBeNull();
      http.verify();
    });

    it('was ein anderer Tab im localStorage tut, ändert die Impersonation dieses Tabs nicht', () => {
      auth.adoptSession(own);
      auth.adoptTabImpersonation(imp);
      drainPreferences();
      // Ein anderer Tab meldet sich neu an — die Impersonation dieses Tabs bleibt stehen.
      localStorage.setItem('rookhub_user', JSON.stringify({ ...own, token: jwt(7200) }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'rookhub_user' }));

      expect(auth.currentUser?.userId).toBe(9);
    });
  });

  describe('Verlassen der Anmeldemaske nach der Übernahme (F1-016)', () => {
    /** Übernimmt die geteilte Anmeldung, während die Adresse auf der Maske mit diesem Rücksprungziel steht. */
    async function adoptOnLoginMask(returnUrl: string): Promise<jasmine.Spy> {
      history.replaceState({}, '', `/login?returnUrl=${encodeURIComponent(returnUrl)}`);
      const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
      const done = svc.consumeIncoming();
      http.expectOne({ method: 'POST', url: '/api/auth/rh-session' }).flush(session);
      expect(await done).toBeTrue();
      drainPreferences();
      return nav;
    }

    it('folgt einem app-internen Ziel', async () => {
      expect(await adoptOnLoginMask('/courses/340')).toHaveBeenCalledWith('/courses/340');
    });

    it('lässt //host und scheme:// nicht durch, sondern geht auf die Startseite — wie die Maske selbst', async () => {
      expect(await adoptOnLoginMask('//evil.example')).toHaveBeenCalledWith('/');
    });

    it('lässt auch ein eingebettetes scheme:// nicht durch', async () => {
      expect(await adoptOnLoginMask('/x?next=https://evil.example')).toHaveBeenCalledWith('/');
    });
  });

  describe('Übernahme, während die erste Navigation noch läuft (Fund 2026-11-28, LeagueHub)', () => {
    // Prod v1.036.0, ES-Logs: rh-session → 200 → adoptSession, danach trotzdem die Anmeldemaske. Die erste
    // Navigation lief parallel; der authGuard schickte auf /login, und während dessen Chunk lud, stand in der
    // Adresszeile noch die vorige Adresse — leaveLoginMask prüfte nur location und tat nichts.
    let router: Router;
    let releaseLogin!: (c: Type<unknown>) => void;

    beforeEach(() => {
      router = TestBed.inject(Router);
      router.resetConfig([
        { path: 'verein', canActivate: [authGuard], children: [] },
        { path: 'login', loadComponent: () => new Promise<Type<unknown>>(r => releaseLogin = r) },   // lazy, hängt bis release
      ]);
    });

    it('verlässt die Maske auch, wenn die Navigation dorthin noch läuft (Login-Chunk lädt)', async () => {
      history.replaceState({}, '', '/verein');
      const done = svc.consumeIncoming();
      const toLogin = router.navigateByUrl('/login?returnUrl=%2Fverein');
      await settle();
      expect(location.pathname).withContext('Adresszeile noch nicht auf der Maske').toBe('/verein');
      expect(router.currentNavigation()?.finalUrl?.toString()).toBe('/login?returnUrl=%2Fverein');
      const nav = spyOn(router, 'navigateByUrl').and.callThrough();

      http.expectOne('/api/auth/rh-session').flush(session);
      expect(await done).toBeTrue();
      expect(nav).toHaveBeenCalledOnceWith('/verein');
      releaseLogin(class {});

      expect(await nav.calls.mostRecent().returnValue).toBeTrue();
      expect(await toLogin).withContext('die Navigation zur Maske ist abgelöst').toBeFalse();
      expect(router.url).toBe('/verein');
      drainPreferences();
      http.verify();
    });

    it('der authGuard wartet auf die laufende Übernahme, statt auf /login zu schicken', async () => {
      history.replaceState({}, '', '/verein');
      const done = svc.consumeIncoming();
      const first = router.navigateByUrl('/verein');
      await settle();
      expect(router.currentNavigation()).withContext('Guard wartet').not.toBeNull();

      http.expectOne('/api/auth/rh-session').flush(session);
      expect(await done).toBeTrue();
      expect(await first).toBeTrue();
      expect(router.url).toBe('/verein');
      drainPreferences();
      http.verify();
    });

    it('ready ist erfüllt, sobald consumeIncoming fertig ist', async () => {
      let ready = false;
      const done = svc.consumeIncoming();
      void svc.ready.then(() => ready = true);
      await settle();
      expect(ready).withContext('rh-session noch offen').toBeFalse();
      http.expectOne('/api/auth/rh-session').flush(null, noContent);
      expect(await done).toBeFalse();
      await settle();
      expect(ready).toBeTrue();
      http.verify();
    });
  });

  it('überschreibt eine bestehende Anmeldung nicht mit der geteilten', async () => {
    auth.adoptSession(session);

    expect(await svc.adoptSharedSession()).toBeFalse();
    http.verify();
  });

  it('übernimmt nach einem Abmelden ohne Netz die geteilte Anmeldung nicht, sondern holt das Ende nach (F1-004)', async () => {
    // Fund-Weg: Nutzer A meldet sich im Flugmodus ab, das Ende der geteilten Anmeldung scheitert, das
    // 30-Tage-Cookie bleibt. Der nächste Start ohne Sitzung (womöglich Nutzer B) übernahm es — B war A.
    auth.adoptSession(session);
    drainPreferences();
    auth.logout();
    http.expectOne('/api/auth/rh-session/end').error(new ProgressEvent('error'));
    await settle();

    const first = svc.consumeIncoming();
    http.expectOne('/api/auth/rh-session/end').error(new ProgressEvent('error'));   // immer noch offline
    expect(await first).toBeFalse();
    expect(auth.currentUser).toBeNull();
    expect(auth.sessionEndPending).toBeTrue();

    const second = svc.adoptSharedSession();
    http.expectOne({ method: 'POST', url: '/api/auth/rh-session/end' }).flush(null, noContent);
    expect(await second).toBeFalse();
    expect(auth.currentUser).toBeNull();
    expect(auth.sessionEndPending).toBeFalse();
    http.expectNone('/api/auth/rh-session');
    http.verify();
  });

  describe('Übernahme auf der Startadresse „/“ (UX-025)', () => {
    // „/“ führt Gäste zu den Puzzles, Angemeldete aufs Dashboard. Die Umleitung läuft beim Start, BEVOR die
    // Übernahme steht (consumeIncoming wird nicht abgewartet) — wer mit dem rh-session-Cookie einer
    // Schwesterseite kam, saß danach angemeldet bei den Puzzles. Vorher fing ihn der authGuard des
    // Dashboards ab, und leaveLoginMask brachte ihn zurück aufs Dashboard.
    let router: Router;
    /** Hält den Guard der Puzzles auf, solange gesetzt (wie menuGuard, der selbst /api/menu fragt). */
    let hold: Promise<boolean> | null;

    beforeEach(() => {
      hold = null;
      router = TestBed.inject(Router);
      router.resetConfig([
        // Startumleitung „Gast → GUEST_START_URL, angemeldet → Dashboard“. RookHub selbst zeigt Gästen auf „/“ seit 1.095.0
        // die öffentliche Startseite (die bei fertiger Anmeldung selbst weiterleitet, landing.component.spec); die
        // Rettung hier gilt weiter für jede Umleitung auf den Gast-Einstieg.
        { path: '', pathMatch: 'full', redirectTo: () => inject(AuthService).isLoggedIn ? '/dashboard' : GUEST_START_URL },
        { path: GUEST_START_URL.slice(1), children: [], canActivate: [() => hold ?? true] },
        { path: 'dashboard', children: [] },
        { path: 'analysis', children: [] },
      ]);
    });

    /** Start auf `path`: Adresse setzen, consumeIncoming wie AppComponent.ngOnInit (nicht abgewartet), dann die
     *  Startnavigation auf die Adresse, die danach dasteht (ein Einmal-Code ist schon herausgeräumt). */
    async function start(path: string): Promise<{ done: Promise<boolean> }> {
      history.replaceState({}, '', path);
      const done = svc.consumeIncoming();
      await router.navigateByUrl(location.pathname + location.search);
      return { done };
    }

    it('bringt eine geteilte Anmeldung von „/“ aufs Dashboard, obwohl die Umleitung schon bei den Puzzles war', async () => {
      const { done } = await start('/');
      expect(router.url).withContext('Startnavigation als Gast').toBe('/puzzles');
      const nav = spyOn(router, 'navigateByUrl').and.callThrough();

      http.expectOne('/api/auth/rh-session').flush(session);
      expect(await done).toBeTrue();

      expect(nav).toHaveBeenCalledOnceWith('/');
      await nav.calls.mostRecent().returnValue;
      expect(router.url).toBe('/dashboard');
      drainPreferences();
      http.verify();
    });

    it('ebenso einen eingelösten Einmal-Code (Sprung auf „/“)', async () => {
      const { done } = await start('/?h=EINMAL');
      const nav = spyOn(router, 'navigateByUrl').and.callThrough();

      http.expectOne(HandoffService.ExchangeUrl).flush(session);
      await settle();
      http.expectOne('/api/auth/rh-session').flush(null, noContent);
      expect(await done).toBeTrue();

      expect(nav).toHaveBeenCalledOnceWith('/');
      await nav.calls.mostRecent().returnValue;
      expect(router.url).toBe('/dashboard');
      drainPreferences();
      http.verify();
    });

    it('greift auch, wenn die Übernahme mitten in der Startnavigation fertig wird', async () => {
      let release!: (ok: boolean) => void;
      hold = new Promise<boolean>(r => release = r);
      history.replaceState({}, '', '/');
      const done = svc.consumeIncoming();
      const first = router.navigateByUrl('/');
      await settle();
      expect(router.currentNavigation()?.finalUrl?.toString()).withContext('Guard der Puzzles hängt').toBe('/puzzles');
      const nav = spyOn(router, 'navigateByUrl').and.callThrough();

      http.expectOne('/api/auth/rh-session').flush(session);
      expect(await done).toBeTrue();
      expect(nav).toHaveBeenCalledOnceWith('/');
      release(true);

      expect(await nav.calls.mostRecent().returnValue).toBeTrue();
      expect(await first).withContext('die Gast-Navigation ist abgelöst').toBeFalse();
      expect(router.url).toBe('/dashboard');
      drainPreferences();
      http.verify();
    });

    it('lässt einen Start direkt auf /puzzles in Ruhe (Gegenprobe)', async () => {
      const { done } = await start('/puzzles');
      const nav = spyOn(router, 'navigateByUrl').and.callThrough();

      http.expectOne('/api/auth/rh-session').flush(session);
      expect(await done).toBeTrue();
      await settle();

      expect(nav).not.toHaveBeenCalled();
      expect(router.url).toBe('/puzzles');
      drainPreferences();
      http.verify();
    });

    it('reißt niemanden weg, der von den Puzzles schon weitergeklickt hat', async () => {
      const { done } = await start('/');
      await router.navigateByUrl('/analysis');
      const nav = spyOn(router, 'navigateByUrl').and.callThrough();

      http.expectOne('/api/auth/rh-session').flush(session);
      expect(await done).toBeTrue();
      await settle();

      expect(nav).not.toHaveBeenCalled();
      expect(router.url).toBe('/analysis');
      drainPreferences();
      http.verify();
    });
  });

  describe('Sprung zur Schwesterseite', () => {
    let go: jasmine.Spy;

    beforeEach(() => {
      spyOnProperty(svc, 'partnerUrl', 'get').and.returnValue('https://turnier.example');
      go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
    });

    it('holt angemeldet einen Übergabe-Code und hängt ihn an', async () => {
      auth.adoptSession(session);

      const done = svc.jump('dashboard');
      http.expectOne({ method: 'POST', url: '/api/auth/handoff' }).flush({ code: 'C1' });
      await done;

      expect(go).toHaveBeenCalledWith('https://turnier.example/dashboard?h=C1');
      drainPreferences();
      http.verify();
    });

    it('öffnet den Sprung nach RookHub auf Wunsch in einem neuen Tab — sofort, die Adresse folgt mit dem Code (0.969.1)', async () => {
      auth.adoptSession(session);
      spyOnProperty(svc, 'rookHubUrl', 'get').and.returnValue('https://rookhub.example');
      const tab = { opener: {} as unknown, location: { href: '' } };
      const open = spyOn(window, 'open').and.returnValue(tab as unknown as Window);

      const done = svc.jumpToRookHub('club-games/7?ask=1', true);
      expect(open).toHaveBeenCalledWith('about:blank', '_blank');      // noch im Klick, vor der Antwort
      http.expectOne({ method: 'POST', url: '/api/auth/handoff' }).flush({ code: 'C1' });
      await done;

      expect(tab.location.href).toBe('https://rookhub.example/club-games/7?ask=1&h=C1');
      expect(tab.opener).toBeNull();
      expect(go).not.toHaveBeenCalled();
      drainPreferences();
      http.verify();
    });

    it('holt während einer Impersonation einen Code, der die Impersonation mitträgt (eigener Parameter, 1.074.0)', async () => {
      // Bis 1.073.x sprang die Impersonation ohne Code (F1-001/A1-001: der Code ergab drüben eine GEWÖHNLICHE
      // 30-Tage-Anmeldung des Zielkontos). Jetzt macht der Server daraus wieder eine Impersonation mit der Restzeit;
      // der eigene Parameter sagt der Gegenseite, sie auch über eine bestehende Anmeldung zu legen.
      auth.adoptSession({ token: jwt(), username: 'admin', userId: 1, isAdmin: true });
      auth.impersonate({ token: jwt(), username: 'x', userId: 9, isAdmin: false, impersonating: true, impersonatorUsername: 'admin' });
      expect(auth.isImpersonating).toBeTrue();

      const done = svc.jump('dashboard');
      http.expectOne({ method: 'POST', url: '/api/auth/handoff' }).flush({ code: 'IMP', impersonating: true });
      await done;

      expect(go).toHaveBeenCalledWith('https://turnier.example/dashboard?hi=IMP');
      drainPreferences();
      http.verify();
    });

    it('springt während einer Impersonation ohne Code, wenn der Server keinen gibt (z. B. Token ohne Ablauf → 403)', async () => {
      auth.adoptSession({ ...session, impersonating: true });

      const done = svc.jump();
      http.expectOne('/api/auth/handoff').flush({ message: 'nein' }, { status: 403, statusText: 'Forbidden' });
      await done;

      expect(go).toHaveBeenCalledWith('https://turnier.example/');
      drainPreferences();
      http.verify();
    });

    it('springt ohne Anmeldung ohne Code', async () => {
      await svc.jump('tournaments/calendar');

      http.expectNone('/api/auth/handoff');
      expect(go).toHaveBeenCalledWith('https://turnier.example/tournaments/calendar');
    });
  });

  describe('Sprung über die Domaingrenze (rookhub.org ↔ *.oberschmid.homes, 1.189.0)', () => {
    let hop: jasmine.Spy;
    const challenge = 'c'.repeat(43);
    const at = (origin: string) => spyOnProperty(svc as unknown as { origin: string }, 'origin', 'get').and.returnValue(origin);

    beforeEach(() => { hop = spyOn(svc as unknown as { hop: (url: string) => void }, 'hop'); });
    /** Bis zur Rückfrage (Hash rechnen) warten. */
    const hopped = async () => { for (let i = 0; i < 50 && !hop.calls.count(); i++) await new Promise(r => setTimeout(r, 5)); };

    it('nennt nur die Quelle — kein Code in der Adresse, keiner angefordert', async () => {
      auth.adoptSession(session);
      at('https://rookhub.org');
      const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
      spyOnProperty(svc, 'leagueHubUrl', 'get').and.returnValue('https://leaguehub.oberschmid.homes');

      await svc.jumpToLeagueHub('verein?club=3');

      expect(go).toHaveBeenCalledOnceWith('https://leaguehub.oberschmid.homes/verein?club=3&hs=org&hu=7');
      http.expectNone('/api/auth/handoff');
      drainPreferences();
    });

    it('Umzugshinweis: alte Adresse → rookhub.org auf dieselbe Seite, die Anmeldung wird dort abgeholt', async () => {
      auth.adoptSession(session);
      const spy = at('https://rookhub.oberschmid.homes');
      const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');

      await svc.jumpToNewAddress('/courses/7?chapter=2#x');
      expect(go).toHaveBeenCalledOnceWith('https://rookhub.org/courses/7?chapter=2&hs=rookhub&hu=7#x');

      go.calls.reset();
      spy.and.returnValue('https://rookhub-dev.oberschmid.homes');   // Vorschau: nie ein Dev-Code nach Prod
      await svc.jumpToNewAddress('/courses/7');
      expect(go).toHaveBeenCalledOnceWith('https://rookhub.org/');
      http.expectNone('/api/auth/handoff');
      drainPreferences();
    });

    it('Umzugshinweis der Schwesterseiten: auf die eigene neue Adresse — vor dem Umlegen gar nicht', async () => {
      auth.adoptSession(session);
      const spy = at('https://leaguehub.oberschmid.homes');
      const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
      const moved = spyOnProperty(svc, 'movedUrl', 'get');

      moved.and.returnValue(null);
      await svc.jumpToNewAddress('/verein');
      expect(go).not.toHaveBeenCalled();

      moved.and.returnValue('https://league.rookhub.org');
      await svc.jumpToNewAddress('/verein?club=3');
      expect(go).toHaveBeenCalledOnceWith('https://league.rookhub.org/verein?club=3&hs=leaguehub&hu=7');

      go.calls.reset();
      moved.and.returnValue(null);
      spy.and.returnValue('https://kidhub-dev.oberschmid.homes');    // Vorschau auf Dev: ohne Anmeldung
      await svc.jumpToNewAddress('/levels');
      expect(go).toHaveBeenCalledOnceWith('https://kid.rookhub.org/');
      http.expectNone('/api/auth/handoff');
      drainPreferences();
    });

    it('Umzug mit Mitgift: prepare ergänzt die Zieladresse, die Anmeldung kommt dazu; ein Fehler hält den Sprung auf', async () => {
      auth.adoptSession(session);
      at('https://kidhub.oberschmid.homes');
      const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
      spyOnProperty(svc, 'movedUrl', 'get').and.returnValue('https://kid.rookhub.org');

      await svc.jumpToNewAddress('/levels', { prepare: async t => { t.searchParams.set('a', '1'); t.hash = 'p=x'; } });
      expect(go).toHaveBeenCalledOnceWith('https://kid.rookhub.org/levels?a=1&hs=kidhub&hu=7#p=x');

      go.calls.reset();
      await expectAsync(svc.jumpToNewAddress('/levels', { prepare: () => { throw new Error('x'); } })).toBeRejected();
      expect(go).not.toHaveBeenCalled();
      drainPreferences();
    });

    it('Vorschau auf localhost: Startseite der genannten Oberfläche, ohne prepare', async () => {
      at('http://localhost:4200');
      const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
      const prepare = jasmine.createSpy('prepare');
      await svc.jumpToNewAddress('/levels', { surface: 'kidhub', prepare });
      expect(go).toHaveBeenCalledOnceWith('https://kid.rookhub.org/');
      expect(prepare).not.toHaveBeenCalled();
    });

    it('innerhalb *.rookhub.org: gewöhnlicher Einmal-Code, keine Rückfrage', async () => {
      auth.adoptSession(session);
      at('https://rookhub.org');
      const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
      spyOnProperty(svc, 'leagueHubUrl', 'get').and.returnValue('https://league.rookhub.org');

      const done = svc.jumpToLeagueHub('verein');
      const req = http.expectOne({ method: 'POST', url: '/api/auth/handoff' });
      expect(req.request.body).toEqual({});
      req.flush({ code: 'C3' });
      await done;
      expect(go).toHaveBeenCalledOnceWith('https://league.rookhub.org/verein?h=C3');
      drainPreferences();
    });

    it('neue Schwesterseite fragt die alte Adresse mit Prüfwert; gleiche Domain oder fremder Schlüssel nie', async () => {
      at('https://league.rookhub.org');
      for (const key of ['org', 'club-org', 'https://evil.example']) {
        history.replaceState({}, '', '/?hs=' + encodeURIComponent(key));
        const done = svc.consumeIncoming();
        http.expectOne('/api/auth/rh-session').flush(null, noContent);
        expect(await done).withContext(key).toBeFalse();
      }
      expect(hop).not.toHaveBeenCalled();

      history.replaceState({}, '', '/verein?hs=leaguehub');
      expect(svc.leaving).toBeFalse();
      void svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session').flush(null, noContent);
      await hopped();
      expect(svc.leaving).withContext('unterwegs zur anderen Domain').toBeTrue();
      const url = new URL(hop.calls.mostRecent().args[0]);
      expect(url.origin).toBe('https://leaguehub.oberschmid.homes');
      expect(url.searchParams.get('hto')).toBe('league-org');
      expect(url.searchParams.get('hc')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });

    it('ClubHub: derselbe Weg über die Domaingrenze', async () => {
      auth.adoptSession(session);
      at('https://rookhub.org');
      const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
      spyOnProperty(svc, 'clubHubUrl', 'get').and.returnValue('https://clubhub.oberschmid.homes');

      await svc.jumpToClubHub();

      expect(go).toHaveBeenCalledOnceWith('https://clubhub.oberschmid.homes/?hs=org&hu=7');
      http.expectNone('/api/auth/handoff');
      drainPreferences();
    });

    it('das Ziel fragt die Quelle mit einem Hash, merkt sich Prüfwert und Adresse', async () => {
      at('https://leaguehub.oberschmid.homes');
      history.replaceState({}, '', '/verein?club=3&hs=org');

      void svc.consumeIncoming();
      expect(location.search).toBe('?club=3');            // synchron weg, vor der ersten Navigation
      http.expectOne('/api/auth/rh-session').flush(null, noContent);      // hier ist niemand angemeldet
      await hopped();

      const url = new URL(hop.calls.mostRecent().args[0]);
      expect(url.origin + url.pathname).toBe('https://rookhub.org/');
      expect(url.searchParams.get('hto')).toBe('leaguehub');
      const pending = JSON.parse(sessionStorage.getItem('rookhub_handoff_pending')!);
      expect(pending.path).toBe('/verein?club=3');
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.verifier)));
      expect(url.searchParams.get('hc')).toBe(btoa(String.fromCharCode(...hash)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
      expect(url.href).not.toContain(pending.verifier);
      http.verify();
    });

    it('die Quelle antwortet mit einem gebundenen Code, nur an eine Adresse der Liste', async () => {
      auth.adoptSession(session);
      at('https://rookhub.org');
      history.replaceState({}, '', `/?hto=leaguehub&hc=${challenge}`);
      void svc.consumeIncoming();
      const req = http.expectOne({ method: 'POST', url: '/api/auth/handoff' });
      expect(req.request.body).toEqual({ challenge });
      req.flush({ code: 'C1.170' });
      await hopped();
      expect(hop).toHaveBeenCalledOnceWith('https://leaguehub.oberschmid.homes/?h=C1.170');
      drainPreferences();
    });

    it('unbekanntes Ziel oder kaputter Hash: keine Weiterleitung, kein Code', async () => {
      auth.adoptSession(session);
      at('https://rookhub.org');
      for (const q of [`hto=https://evil.example&hc=${challenge}`, 'hto=leaguehub&hc=kurz', `hto=org&hc=${challenge}`]) {
        history.replaceState({}, '', '/?' + q);
        expect(await svc.consumeIncoming()).toBeFalse();
      }
      http.expectNone('/api/auth/handoff');
      expect(hop).not.toHaveBeenCalled();
      drainPreferences();
    });

    it('ohne Anmeldung an der Quelle geht es ohne Code zurück', async () => {
      at('https://rookhub.org');
      history.replaceState({}, '', `/?hto=leaguehub&hc=${challenge}`);
      void svc.consumeIncoming();
      await hopped();
      expect(hop).toHaveBeenCalledOnceWith('https://leaguehub.oberschmid.homes/?hx=1');
      http.expectNone('/api/auth/handoff');
    });

    it('zurück am Ziel: Adresse wiederhergestellt, Code mit Prüfwert eingelöst, Prüfwert verbraucht', async () => {
      sessionStorage.setItem('rookhub_handoff_pending', JSON.stringify({ verifier: 'v'.repeat(43), path: '/verein?club=3#a', at: Date.now() }));
      history.replaceState({}, '', '/?h=C1.170');

      const done = svc.consumeIncoming();
      expect(location.pathname + location.search + location.hash).toBe('/verein?club=3#a');
      const req = http.expectOne(HandoffService.ExchangeUrl);
      expect(req.request.body).toEqual({ code: 'C1.170', verifier: 'v'.repeat(43) });
      req.flush(session);
      await settle();
      http.expectOne('/api/auth/rh-session').flush(null, noContent);

      expect(await done).toBeTrue();
      expect(auth.currentUser?.userId).toBe(7);
      expect(sessionStorage.getItem('rookhub_handoff_pending')).toBeNull();
      drainPreferences();
    });

    describe('welches Konto gilt', () => {
      let say: jasmine.Spy;
      const told = async () => { await new Promise(r => setTimeout(r, 550)); return say.calls.allArgs(); };
      beforeEach(() => { say = spyOn(svc as unknown as { say: (key: string, params: object) => void }, 'say'); });

      it('die geteilte Anmeldung der eigenen Domain geht vor — die Quelle wird nicht gefragt, ein anderes Konto gesagt', async () => {
        at('https://league.rookhub.org');
        history.replaceState({}, '', '/verein?hs=leaguehub&hu=8');
        const done = svc.consumeIncoming();
        expect(location.pathname + location.search).toBe('/verein');
        http.expectOne('/api/auth/rh-session').flush(session);
        expect(await done).toBeTrue();
        expect(auth.currentUser?.userId).toBe(7);
        expect(hop).not.toHaveBeenCalled();
        expect(await told()).toEqual([['app.handoff.otherAccount', { name: 'u' }]]);
        drainPreferences();
      });

      it('dasselbe Konto oder keine lesbare Id: keine Meldung', async () => {
        auth.adoptSession(session);
        at('https://league.rookhub.org');
        for (const id of ['7', 'x', '']) {
          history.replaceState({}, '', '/verein?hs=leaguehub&hu=' + id);
          expect(await svc.consumeIncoming()).toBeFalse();
          expect(location.search).toBe('');
        }
        expect(await told()).toEqual([]);
        drainPreferences();
      });

      it('schon mit einem anderen Konto angemeldet: gesagt, auch wenn die Seite dazwischen neu lädt', async () => {
        auth.adoptSession(session);
        at('https://league.rookhub.org');
        history.replaceState({}, '', '/verein?hs=leaguehub&hu=8');
        await svc.consumeIncoming();
        await settle();
        expect(sessionStorage.getItem(HandoffService.OtherAccountKey)).toBe('1');
        expect((await told()).length).toBe(1);
        expect(sessionStorage.getItem(HandoffService.OtherAccountKey)).toBeNull();

        say.calls.reset();
        sessionStorage.setItem(HandoffService.OtherAccountKey, '1');      // so findet es der nächste Start vor
        await svc.consumeIncoming();
        expect((await told()).length).toBe(1);
        drainPreferences();
      });
    });

    describe('Impersonation innerhalb von rookhub.org', () => {
      const imp = { token: jwt(), username: 'x', userId: 9, isAdmin: false, impersonating: true, impersonatorUsername: 'chef' };

      it('geht mit Prüfwert statt mit dem Code, der das Cookie des Admins braucht', async () => {
        auth.adoptTabImpersonation(imp);
        const origin = at('https://rookhub.org');
        const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
        spyOnProperty(svc, 'leagueHubUrl', 'get').and.returnValue('https://league.rookhub.org');
        await svc.jumpToLeagueHub('verein');
        expect(go).toHaveBeenCalledOnceWith('https://league.rookhub.org/verein?hsi=org');
        http.expectNone('/api/auth/handoff');

        history.replaceState({}, '', `/?hto=league-org&hc=${challenge}`);
        void svc.consumeIncoming();
        http.expectOne('/api/auth/handoff').flush({ code: 'I1' });
        await hopped();
        expect(hop).toHaveBeenCalledOnceWith('https://league.rookhub.org/?hi=I1');

        hop.calls.reset();
        auth.stopImpersonation();
        origin.and.returnValue('https://league.rookhub.org');
        history.replaceState({}, '', '/verein?hsi=org');
        void svc.consumeIncoming();
        await hopped();
        http.expectNone('/api/auth/rh-session');
        const url = new URL(hop.calls.mostRecent().args[0]);
        expect(url.origin + ' ' + url.searchParams.get('hto')).toBe('https://rookhub.org league-org');

        history.replaceState({}, '', '/?hi=I1');
        const done = svc.consumeIncoming();
        expect(location.pathname).toBe('/verein');
        http.expectOne(HandoffService.ExchangeUrl).flush(imp);
        expect(await done).toBeTrue();
        expect(auth.isImpersonating).toBeTrue();
        drainPreferences();
      });

      it('an der Quelle inzwischen beendet: kein Code für die eigene Anmeldung', async () => {
        auth.adoptSession(session);
        at('https://rookhub.org');
        history.replaceState({}, '', `/?hto=league-org&hc=${challenge}`);
        void svc.consumeIncoming();
        await hopped();
        expect(hop).toHaveBeenCalledOnceWith('https://league.rookhub.org/?hx=1');
        http.expectNone('/api/auth/handoff');
        drainPreferences();
      });

      it('kommt sie nicht mit, sagt es die Seite', async () => {
        const say = spyOn(svc as unknown as { say: (key: string) => void }, 'say');
        auth.adoptSession(session);
        history.replaceState({}, '', '/?hi=ALT');
        const done = svc.consumeIncoming();
        http.expectOne(HandoffService.ExchangeUrl).flush('alt', { status: 400, statusText: 'alt' });
        expect(await done).toBeFalse();
        expect(say.calls.mostRecent().args[0]).toBe('app.handoff.impersonationFailed');
        drainPreferences();
      });
    });

    it('die Meldungen stehen wirklich da — mit Namen, Adresse und Knopf, auch wenn die Sprachdatei später kommt', async () => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' })] });
      await useRealTranslations('de');
      const service = TestBed.inject(HandoffService) as unknown as { say(key: string, params: object, action?: object): void };
      const box = TestBed.inject(OverlayContainer).getContainerElement();
      const run = jasmine.createSpy('run');
      service.say('app.handoff.otherAccount', { name: 'lena' });
      await settle();
      expect(box.textContent).toContain('als lena angemeldet');
      TestBed.inject(MatSnackBar).dismiss();
      await new Promise(r => setTimeout(r, 300));
      service.say('app.moved.stillSignedIn', { address: 'leaguehub.oberschmid.homes' }, { key: 'app.moved.signOutThere', run });
      await settle();
      expect(box.textContent).toContain('Auf leaguehub.oberschmid.homes bist du noch angemeldet.');
      const button = [...box.querySelectorAll('button')].at(-1)!;
      expect(button.textContent).toContain('Dort auch abmelden');
      button.click();
      await new Promise(r => setTimeout(r, 300));
      expect(run).toHaveBeenCalledTimes(1);
    });

    describe('Abmelden nach dem Umzug', () => {
      const moveIn = async (source: string) => {
        sessionStorage.setItem('rookhub_handoff_pending', JSON.stringify({ verifier: 'v'.repeat(43), path: '/', source, at: Date.now() }));
        history.replaceState({}, '', '/?h=C');
        const done = svc.consumeIncoming();
        http.expectOne(HandoffService.ExchangeUrl).flush(session);
        await settle();
        http.expectOne('/api/auth/rh-session').flush(null, noContent);
        expect(await done).toBeTrue();
        drainPreferences();
      };

      it('die alte Adresse ist weiter angemeldet: Hinweis mit Knopf, nur einmal', async () => {
        at('https://league.rookhub.org');
        const say = spyOn(svc as unknown as { say: jasmine.Func }, 'say');
        const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
        await moveIn('leaguehub');
        expect(localStorage.getItem(HandoffService.MovedFromKey)).toBe('leaguehub');

        auth.logout();
        expect(say.calls.count()).toBe(1);
        const [key, params, action] = say.calls.mostRecent().args as [string, object, { key: string; run: () => void }];
        expect([key, params, action.key]).toEqual(['app.moved.stillSignedIn', { address: 'leaguehub.oberschmid.homes' }, 'app.moved.signOutThere']);
        action.run();
        expect(go).toHaveBeenCalledOnceWith('https://leaguehub.oberschmid.homes/?hend=1');
        expect(localStorage.getItem(HandoffService.MovedFromKey)).toBeNull();

        auth.adoptSession(session);
        auth.logout();
        expect(say.calls.count()).toBe(1);
        drainPreferences();
      });

      it('ein Sprung von einer ANDEREN Oberfläche ist kein Umzug', async () => {
        at('https://league.rookhub.org');
        await moveIn('rookhub');
        expect(localStorage.getItem(HandoffService.MovedFromKey)).toBeNull();
      });

      it('die alte Adresse meldet ab — nur von einer unserer Adressen aus', async () => {
        auth.adoptSession(session);
        at('https://leaguehub.oberschmid.homes');
        const from = spyOnProperty(svc as unknown as { referrer: string }, 'referrer', 'get');
        for (const r of ['', 'https://evil.example/', 'https://league.rookhub.org.evil.example/']) {
          from.and.returnValue(r);
          history.replaceState({}, '', '/?hend=1');
          await svc.consumeIncoming();
          expect(location.search).toBe('');
          expect(auth.isLoggedIn).withContext(r).toBeTrue();
        }
        from.and.returnValue('https://league.rookhub.org/');
        history.replaceState({}, '', '/?hend=1');
        expect(await svc.consumeIncoming()).toBeFalse();
        expect(auth.isLoggedIn).toBeFalse();
        http.expectNone('/api/auth/rh-session');              // und nicht gleich wieder übernehmen
        drainPreferences();
      });
    });

    it('sessionConfirmed: eigene Anmeldung sofort, übernommene erst nach dem Abgleich, ohne Antwort nein', async () => {
      expect(await svc.sessionConfirmed()).toBeTrue();
      auth.adoptSession(session);
      expect(await svc.sessionConfirmed()).toBeTrue();
      auth.adoptSession({ ...session, adopted: true });

      let asked = svc.sessionConfirmed();
      const second = svc.sessionConfirmed();
      http.expectOne('/api/auth/rh-session').flush('weg', { status: 503, statusText: 'weg' });
      expect([await asked, await second]).toEqual([false, false]);

      asked = svc.sessionConfirmed();
      http.expectOne('/api/auth/rh-session').flush(null, noContent);
      expect(await asked).toBeTrue();
      expect(auth.isLoggedIn).toBeFalse();
      drainPreferences();
    });

    it('schon angemeldet: keine Rückfrage', async () => {
      auth.adoptSession(session);
      at('https://leaguehub.oberschmid.homes');
      history.replaceState({}, '', '/verein?hs=org');
      expect(await svc.consumeIncoming()).toBeFalse();
      expect(hop).not.toHaveBeenCalled();
      drainPreferences();
    });
  });

  describe('Sprung ins RookHub der Oberfläche (Konto löschen, UX-023)', () => {
    it('hängt angemeldet einen Übergabe-Code an Pfad und Abfrage an', async () => {
      spyOnProperty(svc, 'accountHomeUrl', 'get').and.returnValue('https://rookhub.example');
      const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
      auth.adoptSession(session);

      const done = svc.jumpToAccountHome('profile?section=delete');
      http.expectOne({ method: 'POST', url: '/api/auth/handoff' }).flush({ code: 'C2' });
      await done;

      expect(go).toHaveBeenCalledWith('https://rookhub.example/profile?section=delete&h=C2');
      drainPreferences();
      http.verify();
    });

    it('springt ohne bekannte Adresse gar nicht', async () => {
      spyOnProperty(svc, 'accountHomeUrl', 'get').and.returnValue(null);
      const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');

      await svc.jumpToAccountHome('profile?section=delete');

      expect(go).not.toHaveBeenCalled();
      http.expectNone('/api/auth/handoff');
    });
  });

  describe('Abmelden über die Oberflächen hinweg', () => {
    // Gemeldet im Codereview 2026-09-29 (A1-005): Abmelden in RookHub löschte nur das Cookie. KidHub,
    // Turnierseite und LeagueHub, die es beim Start gegen ein eigenes 30-Tage-Token getauscht hatten,
    // fragten nie wieder nach — die nächsten Kinder am Vereins-PC spielten im Konto der Lehrerin.
    const visible = () => spyOnProperty(document, 'visibilityState', 'get').and.returnValue('visible');

    /** Eine aus der geteilten Anmeldung übernommene Sitzung (so, wie sie beim Start entsteht). */
    function adopted(): void {
      auth.adoptSession({ ...session, adopted: true });
    }

    /** Am Ende: das Profil-Nachladen von adoptSession abräumen, dann darf nichts mehr offen sein. */
    async function finish(): Promise<void> {
      await settle();
      drainPreferences();
      http.verify();
    }

    beforeEach(() => spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true));

    it('merkt sich, dass die Anmeldung aus der geteilten stammt', async () => {
      const done = svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session').flush(session);

      expect(await done).toBeTrue();
      expect(auth.currentUser?.adopted).toBeTrue();
      expect(JSON.parse(localStorage.getItem('rookhub_user')!).adopted).toBeTrue();
      await finish();
    });

    it('meldet eine übernommene Anmeldung beim Start ab, wenn die geteilte weg ist', async () => {
      adopted();

      expect(await svc.consumeIncoming()).toBeFalse();
      http.expectOne({ method: 'POST', url: '/api/auth/rh-session' }).flush(null, noContent);
      await settle();

      expect(auth.currentUser).toBeNull();
      expect(localStorage.getItem('rookhub_user')).toBeNull();
      http.expectOne('/api/auth/rh-session/end').flush(null, noContent);
      await finish();
    });

    it('gleicht beim Zurückkehren in den Tab ab', async () => {
      adopted();
      await svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session').flush(session);           // beim Start: steht noch
      await settle();
      expect(auth.currentUser?.userId).toBe(7);

      (svc as unknown as { lastCheck: number }).lastCheck = 0;       // Mindestabstand abgelaufen
      visible();
      document.dispatchEvent(new Event('visibilitychange'));
      http.expectOne('/api/auth/rh-session').flush(null, noContent);    // inzwischen abgemeldet
      await settle();

      expect(auth.currentUser).toBeNull();
      http.expectOne('/api/auth/rh-session/end').flush(null, noContent);
      await finish();
    });

    it('fragt beim schnellen Hin- und Herschalten nicht jedes Mal', async () => {
      adopted();
      await svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session').flush(session);
      await settle();

      visible();
      document.dispatchEvent(new Event('visibilitychange'));
      http.expectNone('/api/auth/rh-session');
      await finish();
    });

    it('gleicht höchstens alle 5 Minuten ab — jeder Abgleich stellt ein neues Cookie samt JWT aus (2026-11-28)', async () => {
      expect(HandoffService.RecheckGapMs).toBe(5 * 60_000);
      adopted();
      await svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session').flush(session);
      await settle();
      visible();
      const self = svc as unknown as { lastCheck: number };

      self.lastCheck = Date.now() - 60_000;                          // vor 1 Minute: früher (15 s) schon wieder
      window.dispatchEvent(new Event('focus'));
      http.expectNone('/api/auth/rh-session');

      self.lastCheck = Date.now() - HandoffService.RecheckGapMs - 1;
      window.dispatchEvent(new Event('focus'));
      http.expectOne('/api/auth/rh-session').flush(session);
      await finish();
    });

    it('lässt eine selbst angemeldete Sitzung in Ruhe', async () => {
      auth.adoptSession(session);                                    // ohne adopted: Maske/Registrierung
      await svc.consumeIncoming();
      visible();
      document.dispatchEvent(new Event('visibilitychange'));

      http.expectNone('/api/auth/rh-session');
      expect(auth.currentUser?.userId).toBe(7);
      await finish();
    });

    it('bleibt angemeldet, wenn der Abgleich keine Antwort bekommt (offline, 429)', async () => {
      adopted();

      const done = svc.verifyAdoptedSession();
      http.expectOne('/api/auth/rh-session').flush('zu viele', { status: 429, statusText: 'Too Many Requests' });

      expect(await done).toBeFalse();
      expect(auth.currentUser?.userId).toBe(7);
      await finish();
    });

    it('übernimmt das andere Konto, wenn sich dort inzwischen jemand anderes angemeldet hat', async () => {
      // Abmelden wäre hier falsch: das schickte session/end und löschte das Cookie des anderen mit.
      adopted();

      const done = svc.verifyAdoptedSession();
      http.expectOne('/api/auth/rh-session').flush({ ...session, userId: 8, username: 'andere' });

      expect(await done).toBeTrue();
      expect(auth.currentUser?.userId).toBe(8);
      expect(auth.currentUser?.adopted).toBeTrue();
      http.expectNone('/api/auth/rh-session/end');
      await finish();
    });

    it('räumt beim Kontowechsel die lokalen Spuren des vorigen Kontos ab — ohne session/end', async () => {
      // Nachgereicht im Review zu A1-005: der Wechsel übernahm B, ließ aber Offline-Inhalte und
      // Endless-Läufe von A liegen — der Endless-Modus überträgt lokale Läufe ins Konto, B erbte
      // damit Laufhistorie und Highscore von A. Aufgeräumt wird wie beim Abmelden.
      adopted();
      localStorage.setItem('rookhub_courses_cache', '[]');
      localStorage.setItem('rookhub_repertoire_offline_5', '{}');
      localStorage.setItem('rookhub_endless_history', '[]');
      localStorage.setItem('rookhub_calc_local_1', '{}');
      localStorage.setItem('rookhub_admin_user', '{}');
      localStorage.setItem('rookhub_lang', 'de');                    // Geräte-Einstellung, bleibt
      const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);

      const done = svc.verifyAdoptedSession();
      http.expectOne('/api/auth/rh-session').flush({ ...session, userId: 8, username: 'andere' });

      expect(await done).toBeTrue();
      for (const k of ['rookhub_courses_cache', 'rookhub_repertoire_offline_5', 'rookhub_endless_history',
        'rookhub_calc_local_1', 'rookhub_admin_user'])
        expect(localStorage.getItem(k)).withContext(k).toBeNull();
      expect(localStorage.getItem('rookhub_lang')).toBe('de');
      expect(JSON.parse(localStorage.getItem('rookhub_user')!).userId).toBe(8);
      expect(nav).toHaveBeenCalledWith('/');
      http.expectNone('/api/auth/rh-session/end');
      await finish();
    });

    it('gleicht auch beim Wechsel zwischen zwei sichtbaren Fenstern ab (focus)', async () => {
      // Nebeneinander offene Fenster bleiben beide sichtbar — dort feuert kein visibilitychange.
      adopted();
      await svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session').flush(session);
      await settle();

      (svc as unknown as { lastCheck: number }).lastCheck = 0;
      visible();
      window.dispatchEvent(new Event('focus'));
      http.expectOne('/api/auth/rh-session').flush(null, noContent);
      await settle();

      expect(auth.currentUser).toBeNull();
      http.expectOne('/api/auth/rh-session/end').flush(null, noContent);
      await finish();
    });

    it('fragt beim Anklicken des Tabs (visibilitychange UND focus) nur einmal', async () => {
      adopted();
      await svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session').flush(session);
      await settle();

      (svc as unknown as { lastCheck: number }).lastCheck = 0;
      visible();
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
      http.expectOne('/api/auth/rh-session').flush(session);
      await finish();
    });

    it('ein eingelöster Code hängt an der geteilten Anmeldung, wenn der Tausch das Cookie anlegte', async () => {
      history.replaceState({}, '', `${location.pathname}?h=EINMAL`);

      const done = svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session/handoff').flush(session);
      await settle();
      http.expectOne('/api/auth/rh-session').flush(session);

      expect(await done).toBeTrue();
      expect(auth.currentUser?.adopted).toBeTrue();
      await finish();
    });

    it('Fund-Weg F1-003: per Sprung übernommen, in RookHub abgemeldet — kein Rücksprung ins Konto', async () => {
      // Vereins-PC: angemeldet in RookHub, Klick auf „Turniere" (Code-Sprung), später in RookHub
      // abgemeldet. Der Nächste öffnet die Turnierseite aus dem Verlauf und klickt „RookHub" — vorher
      // holte der Rücksprung mit dem noch gültigen 30-Tage-Token einen Code fürs Konto des Vorgängers.
      spyOnProperty(svc, 'partnerUrl', 'get').and.returnValue('https://rookhub.example');
      const go = spyOn(svc as unknown as { go: (url: string) => void }, 'go');
      history.replaceState({}, '', `${location.pathname}?h=EINMAL`);

      const done = svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session/handoff').flush(session);
      await settle();
      http.expectOne('/api/auth/rh-session').flush(session);               // der Tausch legte das Cookie an
      expect(await done).toBeTrue();
      expect(auth.currentUser?.adopted).toBeTrue();

      (svc as unknown as { lastCheck: number }).lastCheck = 0;           // Tab wieder offen
      visible();
      document.dispatchEvent(new Event('visibilitychange'));
      http.expectOne('/api/auth/rh-session').flush(null, noContent);        // RookHub hat das Cookie gelöscht
      await settle();
      expect(auth.currentUser).toBeNull();
      http.expectOne('/api/auth/rh-session/end').flush(null, noContent);

      await svc.jump('dashboard');
      http.expectNone('/api/auth/handoff');
      expect(go).toHaveBeenCalledWith('https://rookhub.example/dashboard');
      await finish();
    });

    it('ohne Elterndomäne bleibt ein eingelöster Code eine gewöhnliche Anmeldung', async () => {
      // localhost, Dev über HTTP: dort gibt es nie ein Cookie, der Abgleich antwortete immer 204 —
      // und meldete sonst jeden ab, der per Sprung gekommen ist.
      history.replaceState({}, '', `${location.pathname}?h=EINMAL`);

      const done = svc.consumeIncoming();
      http.expectOne('/api/auth/rh-session/handoff').flush(session);
      await settle();
      http.expectOne('/api/auth/rh-session').flush(null, noContent);

      expect(await done).toBeTrue();
      expect(auth.currentUser?.adopted).toBeFalsy();
      expect(await svc.verifyAdoptedSession()).toBeFalse();
      http.expectNone('/api/auth/rh-session');
      await finish();
    });
  });
});
