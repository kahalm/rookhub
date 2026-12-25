import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { deviceStorage, showAccountView } from './account-view';
import { AuthResponse, AuthService } from './auth.service';
import { LoginFollowUpService } from './login-follow-up.service';
import { PreferencesService } from './preferences.service';
import { SolveModeService } from './solve-mode.service';
import { setSanNotation } from '../shared/chess/san-notation';

/** Vorgaben und Einstellungen am Gerät gehören zu EINEM Konto: weder „Als Nutzer ansehen“ noch ein Kontowechsel am
 *  selben Gerät überträgt sie in ein anderes. */
describe('Geräte-Vorgaben beim Ansehen und beim Kontowechsel', () => {
  const LAYOUT = 'rookhub_dashboard_layout_v2';
  const MODES = 'rookhub_solve_modes';
  const user = (userId: number, more: Partial<AuthResponse> = {}): AuthResponse =>
    ({ token: `e30.e30.${userId}`, username: `u${userId}`, userId, isAdmin: userId === 1, ...more });

  let http: HttpTestingController;
  let auth: AuthService;
  let prefs: PreferencesService;

  function setup(stored?: AuthResponse) {
    if (stored) localStorage.setItem('rookhub_user', JSON.stringify(stored));
    const load = () => prefs.loadFromServer();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: MatDialog, useValue: {} },
        { provide: LoginFollowUpService, useValue: { loadPreferences: load, afterLogin: load } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    prefs = TestBed.inject(PreferencesService);
    TestBed.inject(SolveModeService);
  }
  const profileGets = () => http.match(r => r.url === '/api/profile' && r.method === 'GET');
  const profilePuts = () => http.match(r => r.url === '/api/profile' && r.method === 'PUT').map(r => r.request.body);
  const hide = () => {
    const state = spyOnProperty(document, 'visibilityState').and.returnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    state.and.returnValue('visible');
  };

  beforeEach(() => { showAccountView(null); localStorage.clear(); sessionStorage.clear(); });
  afterEach(() => { setSanNotation('language'); TestBed.resetTestingModule(); showAccountView(null); localStorage.clear(); sessionStorage.clear(); });

  it('Ansehen: nichts vom eigenen Gerätestand geht ins angesehene Konto, zurück ist alles wie vorher', () => {
    const modes = JSON.stringify({ puzzles: { mode: 'easy', at: 5 } });
    localStorage.setItem(LAYOUT, 'admin-layout');
    localStorage.setItem(MODES, modes);
    localStorage.setItem('rh.ebooks.calc.3', 'admin-baum');
    setup(user(1));
    expect(auth.impersonate(user(9))).toBeTrue();
    // Vor dem Einstieg geht Ungesichertes noch ins EIGENE Konto, mit dessen Token.
    const own = http.match(r => r.url === '/api/profile' && r.method === 'PUT');
    expect(own.map(r => [r.request.headers.get('Authorization'), Object.keys(r.request.body.uiPrefs)])).toEqual([['Bearer e30.e30.1', [LAYOUT]]]);
    own.forEach(r => r.flush({}));
    expect(localStorage.getItem(LAYOUT)).toBeNull();
    expect(localStorage.getItem('rh.ebooks.calc.3')).toBeNull();
    profileGets().forEach(r => r.flush({ uiPrefs: { [LAYOUT]: { v: 'nutzer-layout', at: 7 } }, solveModes: {} }));
    expect(localStorage.getItem(LAYOUT)).withContext('gezeigt wird die Anordnung des Kontos').toBe('nutzer-layout');

    localStorage.setItem(LAYOUT, 'beim Ansehen verstellt');
    prefs.setBoardTheme('green');
    TestBed.inject(SolveModeService).set('daily', 'training');
    hide();
    expect(profilePuts()).toEqual([]);

    auth.stopImpersonation();
    expect(auth.currentUser?.userId).toBe(1);
    expect(localStorage.getItem(LAYOUT)).toBe('admin-layout');
    expect(localStorage.getItem(MODES)).toBe(modes);
    expect(localStorage.getItem('rh.ebooks.calc.3')).toBe('admin-baum');
    expect(localStorage.getItem('rookhub_board_theme')).toBeNull();
    expect(prefs.boardTheme).toBe('brown');
    profileGets().forEach(r => r.flush({ uiPrefs: { [LAYOUT]: { v: 'admin-layout', at: 3 } }, solveModes: { puzzles: { mode: 'easy', at: 5 } } }));
    expect(JSON.stringify(profilePuts())).not.toContain('nutzer');
    expect(Object.keys(localStorage).filter(k => k.startsWith('rookhub_view:'))).toEqual([]);
  });

  it('Kontowechsel am selben Gerät: die Vorgaben des vorigen Kontos gehen nicht ins nächste', () => {
    setup();
    auth.adoptSession(user(1));
    profileGets().forEach(r => r.flush({ uiPrefs: {}, solveModes: {} }));
    localStorage.setItem(LAYOUT, 'anordnung von u1');
    TestBed.inject(SolveModeService).set('puzzles', 'easy');
    auth.logout();
    expect(JSON.stringify(profilePuts())).withContext('gesichert im eigenen Konto').toContain('anordnung von u1');

    auth.adoptSession(user(2));
    profileGets().forEach(r => r.flush({ uiPrefs: {}, solveModes: {} }));
    expect(profilePuts()).toEqual([]);
    expect(localStorage.getItem(LAYOUT)).toBeNull();
    expect(TestBed.inject(SolveModeService).get('puzzles')).toBeNull();
  });

  it('ohne Anmeldung Gewähltes geht weiter ins erste Konto, das sich anmeldet', () => {
    setup();
    localStorage.setItem(LAYOUT, 'als gast');
    auth.adoptSession(user(2));
    profileGets().forEach(r => r.flush({ uiPrefs: {} }));
    expect(profilePuts()).toEqual([{ uiPrefs: { [LAYOUT]: { v: 'als gast', at: 1 } } }]);
  });

  it('eine Profil-Antwort des vorigen Kontos wird nicht mehr eingearbeitet', () => {
    setup();
    auth.adoptSession(user(1));
    const late = profileGets();
    auth.adoptSession(user(2));
    late.forEach(r => r.flush({ boardTheme: 'green', uiPrefs: { [LAYOUT]: { v: 'anordnung von u1', at: 5 } } }));
    expect(localStorage.getItem(LAYOUT)).toBeNull();
    expect(prefs.boardTheme).toBe('brown');
  });

  it('Ansehen nur in diesem Tab: der geteilte Gerätestand bleibt der eigene, nichts geht ins angesehene Konto', () => {
    const modes = JSON.stringify({ puzzles: { mode: 'easy', at: 5 } });
    localStorage.setItem(LAYOUT, 'eigene');
    localStorage.setItem(MODES, modes);
    setup(user(1));
    auth.adoptTabImpersonation(user(9));
    profileGets().forEach(r => r.flush({ boardTheme: 'green', uiPrefs: { [LAYOUT]: { v: 'nutzer-layout', at: 7 } }, solveModes: { puzzles: { mode: 'training', at: 9 } } }));
    expect(localStorage.getItem(LAYOUT)).withContext('gezeigt wird die Anordnung des Kontos').toBe('nutzer-layout');
    expect(deviceStorage()?.getItem(LAYOUT)).toBe('eigene');
    expect(deviceStorage()?.getItem(MODES)).toBe(modes);
    expect(TestBed.inject(SolveModeService).get('puzzles')).toBe('training');
    localStorage.setItem('lh-club', '77');          // eine Seite schreibt direkt
    expect(deviceStorage()?.getItem('lh-club')).toBeNull();
    hide();
    expect(profilePuts()).toEqual([]);

    auth.stopImpersonation();
    expect(auth.currentUser?.userId).toBe(1);
    expect(localStorage.getItem('lh-club')).toBeNull();
    expect(TestBed.inject(SolveModeService).get('puzzles')).toBe('easy');
    expect(sessionStorage.length).toBe(0);
  });

  it('Ansehen: die Zugschreibweise des angesehenen Kontos gilt nur dort, die eigene steht danach wieder', () => {
    localStorage.setItem('rookhub_move_notation', 'figurine');
    setup(user(1));
    expect(prefs.moveNotation).toBe('figurine');
    auth.impersonate(user(9));
    profileGets().forEach(r => r.flush({ moveNotation: 'english' }));
    expect(prefs.moveNotation).toBe('english');
    expect(deviceStorage()?.getItem('rookhub_move_notation')).toBe('figurine');
    prefs.setMoveNotation('language');
    expect(profilePuts().filter(b => 'moveNotation' in b)).toEqual([]);
    auth.stopImpersonation();
    expect(prefs.moveNotation).toBe('figurine');
  });

  it('Ansehen: Sprache und Design des Geräts gelten weiter, Aufzählen zeigt nur den Bereich der Ansicht', () => {
    localStorage.setItem('rookhub_lang', 'hr');
    localStorage.setItem('rookhub_endless_x', 'eigener Lauf');
    setup(user(1));
    auth.impersonate(user(9));
    localStorage.setItem('rookhub_theme', 'dark');
    localStorage.setItem('rookhub_courses_cache', 'kurse von u9');
    const seen = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    expect(localStorage.getItem('rookhub_lang')).toBe('hr');
    expect(seen).toContain('rookhub_courses_cache');
    expect(seen).not.toContain('rookhub_endless_x');
    expect(seen.some(k => k?.startsWith('rookhub_view:'))).toBeFalse();
    auth.stopImpersonation();
    expect(localStorage.getItem('rookhub_theme')).toBe('dark');
    expect(localStorage.getItem('rookhub_endless_x')).toBe('eigener Lauf');
    expect(localStorage.getItem('rookhub_courses_cache')).toBeNull();
  });

  it('Neuladen mitten im Ansehen: der Bereich der Ansicht gilt weiter', () => {
    localStorage.setItem(LAYOUT, 'admin-layout');
    setup(user(1));
    auth.impersonate(user(9));
    localStorage.setItem(LAYOUT, 'nutzer-layout');
    TestBed.resetTestingModule();
    showAccountView(null);          // neue Seite: noch nichts umgeschaltet
    setup();
    expect(auth.isImpersonating).toBeTrue();
    expect(localStorage.getItem(LAYOUT)).toBe('nutzer-layout');
    auth.stopImpersonation();
    expect(localStorage.getItem(LAYOUT)).toBe('admin-layout');
  });

  it('Abmelden mitten im Ansehen räumt beide Konten vom Gerät', () => {
    localStorage.setItem('rookhub_courses_cache', 'kurse von u1');
    setup(user(1));
    auth.impersonate(user(9));
    localStorage.setItem('rookhub_courses_cache', 'kurse von u9');
    auth.logout();
    expect(localStorage.getItem('rookhub_courses_cache')).toBeNull();
    expect(Object.keys(localStorage).filter(k => k.startsWith('rookhub_view:') || k === 'rookhub_admin_user')).toEqual([]);
  });
});
