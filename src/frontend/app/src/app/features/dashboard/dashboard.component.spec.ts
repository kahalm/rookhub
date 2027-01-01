import { TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { of, Subject, throwError } from 'rxjs';
import { DashboardComponent } from './dashboard.component';
import { DashboardService } from '../../core/dashboard.service';
import { ChessableService } from '../chessable/chessable.service';
import { AuthService } from '../../core/auth.service';
import { MenuService } from '../../core/menu.service';
import { InAppNotificationService } from '../../core/in-app-notification.service';
import { FavoritesService } from '../../core/favorites.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { SnackbarService } from '../../core/snackbar.service';
import { WoodpeckerPlan, WoodpeckerService } from '../woodpecker/woodpecker.service';
import { HandoffService } from '../../core/handoff.service';
import { Router } from '@angular/router';
import { inFrame } from '../../testing/phone-frame';
import { useRealTranslations } from '../../testing/real-translations';
import { contrast, effectiveBackground, parseColor, setDarkTheme, textContrast } from '../../testing/contrast';
import { clickCenter, clickFreeSpot, expectTileNotClickable, expectWholeTileClickable } from '../../testing/tile-hit';

const MENU = new Set<string>([
  'puzzles', 'friends', 'tournaments', 'repertoires', 'training-goals',
  'courses', 'leaderboards', 'games', 'weekly', 'stats', 'analysis',
]);

function setup(opts: { isAdmin?: boolean; perms?: string[]; friends?: unknown[]; courses?: unknown[]; arrived?: Subject<void>; leagueHub?: string | null; template?: boolean } = {}) {
  const arrived = opts.arrived ?? new Subject<void>();
  const dashboardService = {
    getRepertoires: () => of([]),
    getCourses: () => of(opts.courses ?? []),
    getSubscriptions: () => of([]),
    getFriends: () => of(opts.friends ?? []),
    getPuzzleStats: () => of({ solved: 0, accuracy: 0, puzzleElo: 1500 }),
  };
  TestBed.configureTestingModule({
    imports: [DashboardComponent],
    providers: [
      provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
      provideTranslateService({ fallbackLang: 'en' }),
      { provide: AuthService, useValue: { isAdmin: opts.isAdmin ?? false, has: (p: string) => (opts.isAdmin ?? false) || (opts.perms ?? []).includes(p), currentUser: { username: 'me' } } },
      { provide: DashboardService, useValue: dashboardService },
      { provide: MenuService, useValue: { visible$: of(MENU), isVisible: (k: string) => MENU.has(k) } },
      { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([]) } },
      { provide: InAppNotificationService, useValue: { arrived$: arrived.asObservable() } },
      { provide: FavoritesService, useValue: { count: () => of(0) } },
      // Nur wo ein Test die LeagueHub-Adresse vorgibt: sonst der echte Dienst (im Testlauf localhost → keine Adresse).
      ...(opts.leagueHub === undefined ? [] : [{ provide: HandoffService, useValue: {
        leagueHubUrl: opts.leagueHub, jumpToLeagueHub: jasmine.createSpy('jumpToLeagueHub').and.resolveTo(),
      } }]),
    ],
  });
  if (!opts.template) TestBed.overrideComponent(DashboardComponent, { set: { template: '' } });
  const fixture = TestBed.createComponent(DashboardComponent);
  fixture.detectChanges(); // ngOnInit
  return { component: fixture.componentInstance, fixture };
}

// 0.983.0: Kachel „LeagueHub“ — nur mit Zugriff auf LeagueHub (league.view, Admins erfüllen jedes Recht).
describe('DashboardComponent LeagueHub-Kachel', () => {
  const URL = 'https://leaguehub.oberschmid.homes';
  beforeEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));

  it('ist mit dem Recht league.view ohne „Anpassen" sichtbar und steht hinter dem Trainings-Kern', () => {
    const { component } = setup({ perms: ['league.view'], leagueHub: URL });
    const ids = component.visibleTiles.map(t => t.id);
    expect(ids).toContain('leagueHub');
    expect(ids.indexOf('leagueHub')).toBeGreaterThan(ids.indexOf('trainingGoals'));
  });

  it('ist für Admins sichtbar (Admin erfüllt jedes Recht)', () => {
    const { component } = setup({ isAdmin: true, leagueHub: URL });
    expect(component.visibleTiles.map(t => t.id)).toContain('leagueHub');
  });

  it('fehlt ohne das Recht — auch im Anpassen-Modus', () => {
    const { component } = setup({ perms: ['league.contribute', 'prep.view'], leagueHub: URL });
    expect(component.visibleTiles.map(t => t.id)).not.toContain('leagueHub');
    component.editing = true;
    expect(component.visibleTiles.map(t => t.id)).not.toContain('leagueHub');
  });

  it('fehlt, wo sich die LeagueHub-Adresse nicht bilden lässt (localhost/IP)', () => {
    const { component } = setup({ perms: ['league.view'], leagueHub: null });
    expect(component.tiles.map(t => t.id)).not.toContain('leagueHub');
  });

  it('erscheint auch bei einem schon gespeicherten Layout (neue Kachel hinten angehängt, nicht ausgeblendet)', () => {
    localStorage.setItem('rookhub_dashboard_layout_v2', JSON.stringify({ order: ['weekly', 'puzzles'], hidden: ['courses'] }));
    const { component } = setup({ perms: ['league.view'], leagueHub: URL });
    expect(component.visibleTiles.map(t => t.id)).toContain('leagueHub');
  });

  it('zeigt Titel, einen Satz und genau einen Knopf, der mit Anmelde-Übergabe nach LeagueHub springt', () => {
    const { fixture } = setup({ perms: ['league.view'], leagueHub: URL, template: true });
    const cards = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.dashboard-grid > mat-card'));
    const card = cards.find(c => c.querySelector('mat-card-title')!.textContent!.includes('nav.leagueHub'))!;
    expect(card).toBeTruthy();
    expect(card.querySelector('mat-card-subtitle')!.textContent).toContain('dashboard.leagueHub.subtitle');
    const buttons = card.querySelectorAll<HTMLElement>('mat-card-actions button');
    expect(buttons.length).toBe(1);
    expect(buttons[0].textContent).toContain('dashboard.leagueHub.open');
    buttons[0].click();
    expect(TestBed.inject(HandoffService).jumpToLeagueHub).toHaveBeenCalledWith();
  });
});

describe('DashboardComponent friend-count reactivity', () => {
  beforeEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));

  it('loads the initial friend count', () => {
    const { component } = setup({ friends: [{}, {}] });
    expect(component.friendCount).toBe(2);
  });

  it('loads the initial course count (shown on the courses tile like repertoires)', () => {
    const { component } = setup({ courses: [{}, {}, {}] });
    expect(component.courseCount).toBe(3);
  });

  it('refreshes the friend count when a notification arrives', () => {
    const arrived = new Subject<void>();
    let friends: unknown[] = [{}, {}];
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: false, has: () => false, currentUser: { username: 'me' } } },
        { provide: DashboardService, useValue: { getRepertoires: () => of([]), getCourses: () => of([]), getSubscriptions: () => of([]), getFriends: () => of(friends), getPuzzleStats: () => of({ solved: 0, accuracy: 0, puzzleElo: 1500 }) } },
        { provide: MenuService, useValue: { visible$: of(MENU), isVisible: () => true } },
        { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([]) } },
        { provide: InAppNotificationService, useValue: { arrived$: arrived.asObservable() } },
        { provide: FavoritesService, useValue: { count: () => of(0) } },
      ],
    });
    TestBed.overrideComponent(DashboardComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    friends = [{}, {}, {}];
    arrived.next();
    expect(fixture.componentInstance.friendCount).toBe(3);
  });

  it('keeps the friend count when the refresh after a notification fails (G3-006)', () => {
    const arrived = new Subject<void>();
    let fail = false;
    const { component } = setup({ friends: [{}, {}], arrived });
    const svc = TestBed.inject(DashboardService) as unknown as { getFriends: () => unknown };
    svc.getFriends = () => fail ? throwError(() => new Error('offline')) : of([{}, {}]);
    fail = true;
    arrived.next();
    expect(component.friendCount).toBe(2);
  });
});

describe('DashboardComponent cached snapshot', () => {
  const CACHE_KEY = 'rookhub_dashboard_cache_v1_u7';
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { localStorage.clear(); });

  it('paints cached values immediately before the network responds', () => {
    // Snapshot des letzten Aufrufs vorseeden.
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      repertoireCount: 12, courseCount: 42, pinnedCourses: [], subscriptions: [],
      subscriptionCount: 3, friendCount: 5, favoriteCount: 8,
      puzzleSolved: 1234, puzzleAccuracy: 87, puzzleElo: 2100,
    }));
    // Alle Netz-Calls „hängen" (nie-emittierende Subjects) → forkJoin emittiert NIE →
    // die Komponente muss die Zahlen aus dem Cache anzeigen.
    const never = new Subject<never>().asObservable();
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: false, has: () => false, currentUser: { username: 'me', userId: 7 } } },
        { provide: DashboardService, useValue: {
          getRepertoires: () => never, getCourses: () => never, getSubscriptions: () => never,
          getFriends: () => never, getPuzzleStats: () => never,
        } },
        { provide: MenuService, useValue: { visible$: of(MENU), isVisible: () => true } },
        { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([]) } },
        { provide: InAppNotificationService, useValue: { arrived$: new Subject<void>().asObservable() } },
        { provide: FavoritesService, useValue: { count: () => never } },
      ],
    });
    TestBed.overrideComponent(DashboardComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.repertoireCount).toBe(12);
    expect(c.courseCount).toBe(42);
    expect(c.puzzleElo).toBe(2100);
    expect(c.puzzleSolved).toBe(1234);
    expect(c.friendCount).toBe(5);
  });

  it('writes the fresh snapshot back to cache after a successful fetch', () => {
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: false, has: () => false, currentUser: { username: 'me', userId: 7 } } },
        { provide: DashboardService, useValue: {
          getRepertoires: () => of([{}, {}]),
          getCourses: () => of([{ isPinned: false }, { isPinned: false }, { isPinned: false }]),
          getSubscriptions: () => of([]),
          getFriends: () => of([{}]),
          getPuzzleStats: () => of({ solved: 55, accuracy: 91, puzzleElo: 1900 }),
        } },
        { provide: MenuService, useValue: { visible$: of(MENU), isVisible: () => true } },
        { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([]) } },
        { provide: InAppNotificationService, useValue: { arrived$: new Subject<void>().asObservable() } },
        { provide: FavoritesService, useValue: { count: () => of(4) } },
      ],
    });
    TestBed.overrideComponent(DashboardComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY)!);
    expect(cached.repertoireCount).toBe(2);
    expect(cached.courseCount).toBe(3);
    expect(cached.puzzleElo).toBe(1900);
    expect(cached.favoriteCount).toBe(4);
  });

  // F5-006: Ladefehler (offline, 500) dürfen den Zwischenstand nicht mit Nullen überschreiben.
  function setupWithSnapshot(service: Record<string, () => unknown>, favCount: () => unknown) {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      repertoireCount: 12, courseCount: 42,
      pinnedCourses: [{ bookId: 9, displayName: 'Najdorf', isPinned: true }], subscriptions: [],
      subscriptionCount: 3, friendCount: 5, favoriteCount: 8,
      puzzleSolved: 1234, puzzleAccuracy: 87, puzzleElo: 2100,
    }));
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: false, has: () => false, currentUser: { username: 'me', userId: 7 } } },
        { provide: DashboardService, useValue: service },
        { provide: MenuService, useValue: { visible$: of(MENU), isVisible: () => true } },
        { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([]) } },
        { provide: InAppNotificationService, useValue: { arrived$: new Subject<void>().asObservable() } },
        { provide: FavoritesService, useValue: { count: favCount } },
      ],
    });
    TestBed.overrideComponent(DashboardComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  it('keeps the cached values and the stored snapshot when every request fails (offline)', () => {
    const fail = () => throwError(() => new Error('offline'));
    const c = setupWithSnapshot({
      getRepertoires: fail, getCourses: fail, getSubscriptions: fail, getFriends: fail, getPuzzleStats: fail,
    }, fail);
    expect(c.repertoireCount).toBe(12);
    expect(c.courseCount).toBe(42);
    expect(c.pinnedCourses.length).toBe(1);
    expect(c.friendCount).toBe(5);
    expect(c.favoriteCount).toBe(8);
    expect(c.puzzleElo).toBe(2100);
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY)!);
    expect(cached.courseCount).toBe(42);
    expect(cached.pinnedCourses.length).toBe(1);
    expect(cached.puzzleElo).toBe(2100);
  });

  it('takes the fresh branches but keeps the cached value of a single failing one', () => {
    const c = setupWithSnapshot({
      getRepertoires: () => of([{}, {}]),
      getCourses: () => throwError(() => new Error('500')),
      getSubscriptions: () => of([]),
      getFriends: () => of([{}]),
      getPuzzleStats: () => of({ solved: 55, accuracy: 91, puzzleElo: 1900 }),
    }, () => of(4));
    expect(c.repertoireCount).toBe(2);
    expect(c.courseCount).toBe(42);
    expect(c.pinnedCourses.map(p => p.displayName)).toEqual(['Najdorf']);
    expect(c.puzzleElo).toBe(1900);
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY)!);
    expect(cached.repertoireCount).toBe(2);
    expect(cached.courseCount).toBe(42);
    expect(cached.pinnedCourses.length).toBe(1);
    expect(cached.favoriteCount).toBe(4);
  });
});

describe('DashboardComponent tiles', () => {
  beforeEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));
  afterEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));

  it('shows the curated default tiles in order (puzzles first; non-default tiles hidden)', () => {
    const { component } = setup();
    const ids = component.visibleTiles.map(t => t.id);
    expect(ids).toEqual(['puzzles', 'weekly', 'courses', 'trainingGoals']);
    expect(ids).not.toContain('repertoires');  // seit UI-Welle 3 Standard-aus (über „Anpassen" zuschaltbar)
    expect(ids).not.toContain('leaderboards');
    expect(ids).not.toContain('messages');    // im Standard ausgeblendet
    expect(ids).not.toContain('tournaments');  // im Standard ausgeblendet
  });

  it('hides the chessable-queue tile for non-admins (even in edit mode)', () => {
    const { component } = setup({ isAdmin: false });
    component.editing = true;
    expect(component.visibleTiles.map(t => t.id)).not.toContain('chessableQueue');
  });

  it('offers the chessable-queue tile to admins in edit mode (default hidden)', () => {
    const { component } = setup({ isAdmin: true });
    expect(component.visibleTiles.map(t => t.id)).not.toContain('chessableQueue'); // Standard: aus
    component.editing = true;
    expect(component.visibleTiles.map(t => t.id)).toContain('chessableQueue');     // im Edit zuschaltbar
  });

  // F5-005: die Queue hängt am Recht chessable.admin (wie der Server), nicht am Admin-Flag.
  it('offers the chessable-queue tile to chessable.admin holders without the admin flag', () => {
    const { component } = setup({ isAdmin: false, perms: ['chessable.admin'] });
    component.editing = true;
    expect(component.visibleTiles.map(t => t.id)).toContain('chessableQueue');
  });

  it('toggling a tile hides it (outside edit mode) and persists', () => {
    const { component } = setup();
    const puzzles = component.tiles.find(t => t.id === 'puzzles')!;
    component.toggle(puzzles);
    expect(component.isEnabled(puzzles)).toBeFalse();
    expect(component.visibleTiles.map(t => t.id)).not.toContain('puzzles');
    expect(JSON.parse(localStorage.getItem('rookhub_dashboard_layout_v2')!).hidden).toContain('puzzles');
  });

  it('edit mode still shows hidden tiles so they can be re-enabled', () => {
    const { component } = setup();
    const puzzles = component.tiles.find(t => t.id === 'puzzles')!;
    component.toggle(puzzles);   // jetzt ausgeblendet
    expect(component.visibleTiles.map(t => t.id)).not.toContain('puzzles');
    component.editing = true;
    expect(component.visibleTiles.map(t => t.id)).toContain('puzzles');
  });

  it('drag-drop reorders the tiles and persists the new order', () => {
    const { component } = setup();
    component.editing = true;
    expect(component.visibleTiles[0].id).toBe('puzzles');
    component.drop({ previousIndex: 0, currentIndex: 2 } as any);
    expect(component.visibleTiles[2].id).toBe('puzzles');
    const savedOrder: string[] = JSON.parse(localStorage.getItem('rookhub_dashboard_layout_v2')!).order;
    expect(savedOrder.indexOf('puzzles')).toBe(2);
  });

  it('moveDown / moveUp shift a tile by one and persist', () => {
    const { component } = setup();
    expect(component.visibleTiles[0].id).toBe('puzzles');
    const puzzles = component.tiles[0];
    component.moveDown(puzzles);
    expect(component.visibleTiles[1].id).toBe('puzzles');
    component.moveUp(puzzles);
    expect(component.visibleTiles[0].id).toBe('puzzles');
    const savedOrder: string[] = JSON.parse(localStorage.getItem('rookhub_dashboard_layout_v2')!).order;
    expect(savedOrder[0]).toBe('puzzles');
  });

  it('moveUp on the first tile is a no-op', () => {
    const { component } = setup();
    const before = component.visibleTiles.map(t => t.id);
    component.moveUp(component.tiles[0]);
    expect(component.visibleTiles.map(t => t.id)).toEqual(before);
  });

  it('applyDefault restores the curated default order + visibility and persists it', () => {
    const { component } = setup();
    const puzzles = component.tiles.find(t => t.id === 'puzzles')!;
    component.toggle(puzzles);
    component.drop({ previousIndex: 0, currentIndex: 3 } as any);
    component.applyDefault();
    expect(component.visibleTiles.map(t => t.id)).toEqual(['puzzles', 'weekly', 'courses', 'trainingGoals']);
    expect(component.isEnabled(puzzles)).toBeTrue();
    const saved = JSON.parse(localStorage.getItem('rookhub_dashboard_layout_v2')!);
    expect(saved.order[0]).toBe('puzzles');
    expect(saved.hidden).toContain('messages'); // Nicht-Standard-Kachel ist ausgeblendet
  });

  it('appends newly introduced tiles that are missing from a stored layout', () => {
    // Alt gespeichertes Layout kennt nur 2 Kacheln → neue müssen hinten angehängt erscheinen.
    localStorage.setItem('rookhub_dashboard_layout_v2', JSON.stringify({ order: ['friends', 'puzzles'], hidden: [] }));
    const { component } = setup();
    const ids = component.visibleTiles.map(t => t.id);
    expect(ids[0]).toBe('friends');
    expect(ids[1]).toBe('puzzles');
    expect(ids).toContain('stats'); // nicht im gespeicherten Layout → angehängt
  });
});

describe('DashboardComponent pinned courses', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { localStorage.clear(); });

  it('macht den Kursnamen zum Link auf die Detailseite', () => {
    // Voll gerendert (kein Template-Override): geprüft wird das echte DOM der Kachel.
    const pinned = {
      bookId: 58, displayName: 'TestNoel', puzzleCount: 6, solvedCount: 1,
      progressPercent: 17, isPinned: true,
    };
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: false, has: () => false, currentUser: { username: 'me', userId: 7 } } },
        { provide: DashboardService, useValue: {
          getRepertoires: () => of([]), getCourses: () => of([pinned]), getSubscriptions: () => of([]),
          getFriends: () => of([]), getPuzzleStats: () => of({ solved: 0, accuracy: 0, puzzleElo: 1500 }),
        } },
        { provide: MenuService, useValue: { visible$: of(MENU), isVisible: (k: string) => MENU.has(k) } },
        { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([]) } },
        { provide: InAppNotificationService, useValue: { arrived$: new Subject<void>().asObservable() } },
        { provide: FavoritesService, useValue: { count: () => of(0) } },
      ],
    });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();

    const link: HTMLAnchorElement | null = fixture.nativeElement.querySelector('a.pc-name');
    expect(link).not.toBeNull();
    expect(link!.textContent!.trim()).toBe('TestNoel');
    expect(link!.getAttribute('href')).toBe('/courses/58');
  });
});

// UI-Review dash-links: in einer Rasterzeile stehen die Aktionszeilen auf EINER Höhe — auch wenn eine Kachel eine
// zweizeilige Beschreibung hat (Karte = Flex-Spalte, Aktionen mit margin-top: auto, Zeile per stretch gleich hoch).
describe('DashboardComponent Kachel-Aktionen', () => {
  beforeEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));
  afterEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));

  it('setzt die Aktionszeilen einer Rasterzeile auf dieselbe Höhe', () => {
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: false, has: () => false, currentUser: { username: 'me', userId: 7 } } },
        { provide: DashboardService, useValue: {
          getRepertoires: () => of([]), getCourses: () => of([]), getSubscriptions: () => of([]),
          getFriends: () => of([]), getPuzzleStats: () => of({ solved: 0, accuracy: 0, puzzleElo: 1500 }),
        } },
        { provide: MenuService, useValue: { visible$: of(MENU), isVisible: (k: string) => MENU.has(k) } },
        { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([]) } },
        { provide: InAppNotificationService, useValue: { arrived$: new Subject<void>().asObservable() } },
        { provide: FavoritesService, useValue: { count: () => of(0) } },
      ],
    });
    const fixture = TestBed.createComponent(DashboardComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '1100px';
    document.body.appendChild(host);
    fixture.detectChanges();
    // Eine Kachel bekommt eine lange, mehrzeilige Beschreibung.
    const subtitle = host.querySelector('mat-card-subtitle') as HTMLElement;
    subtitle.textContent = 'Eine Meisterpartie Zug für Zug auf Punkte spielen — mit einer Beschreibung, die sicher umbricht.';

    const cards = Array.from(host.querySelectorAll('.dashboard-grid > mat-card')) as HTMLElement[];
    const top = cards[0].getBoundingClientRect().top;
    const row = cards.filter(c => Math.abs(c.getBoundingClientRect().top - top) < 1);
    expect(row.length).toBeGreaterThan(1);
    const bottoms = row.map(c => Math.round((c.querySelector('mat-card-actions') as HTMLElement).getBoundingClientRect().bottom));
    expect(new Set(bottoms).size).withContext(String(bottoms)).toBe(1);
    host.remove();
  });
});

// UI-Sweep 2026-10-11 (r2-rk-dash-stretch): mit mehreren angepinnten Kursen stand die hohe Kachel neben „Kurse“ und
// „Trainingsziele“ und streckte beide auf ihre Höhe. Jetzt geht sie über die volle Breite — allein in ihrer Zeile.
describe('DashboardComponent angepinnte Kurse über die volle Breite', () => {
  beforeEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));
  afterEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));

  it('stellt die Kachel mit drei Kursen allein in eine Zeile, die kleinen Kacheln bleiben niedrig', () => {
    const pinned = [1, 2, 3].map(i => ({ bookId: i, displayName: 'Kurs ' + i, puzzleCount: 10, solvedCount: 1, progressPercent: 10, isPinned: true }));
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: false, has: () => false, currentUser: { username: 'me', userId: 7 } } },
        { provide: DashboardService, useValue: {
          getRepertoires: () => of([]), getCourses: () => of(pinned), getSubscriptions: () => of([]),
          getFriends: () => of([]), getPuzzleStats: () => of({ solved: 0, accuracy: 0, puzzleElo: 1500 }),
        } },
        { provide: MenuService, useValue: { visible$: of(MENU), isVisible: (k: string) => MENU.has(k) } },
        { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([]) } },
        { provide: InAppNotificationService, useValue: { arrived$: new Subject<void>().asObservable() } },
        { provide: FavoritesService, useValue: { count: () => of(0) } },
      ],
    });
    const fixture = TestBed.createComponent(DashboardComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '1100px';
    document.body.appendChild(host);
    fixture.detectChanges();

    const grid = host.querySelector('.dashboard-grid') as HTMLElement;
    const wide = host.querySelector('.dashboard-grid > mat-card.tile-wide') as HTMLElement;
    expect(wide).not.toBeNull();
    expect(wide.querySelectorAll('.pinned-course').length).toBe(3);
    expect(Math.round(wide.getBoundingClientRect().width)).toBe(Math.round(grid.getBoundingClientRect().width));
    const cards = Array.from(host.querySelectorAll('.dashboard-grid > mat-card')) as HTMLElement[];
    const wideTop = wide.getBoundingClientRect().top;
    expect(cards.filter(c => c !== wide && Math.abs(c.getBoundingClientRect().top - wideTop) < 1).length).toBe(0);
    // UI-Sweep z2 (z2-rk-dash-kurse-raster): keine leere Spur rechts — der letzte Kurs endet am Rand des Rasters.
    const list = wide.querySelector('.pinned-courses') as HTMLElement;
    const items = Array.from(wide.querySelectorAll('.pinned-course')) as HTMLElement[];
    const contentRight = list.getBoundingClientRect().right - parseFloat(getComputedStyle(list).paddingRight);
    expect(items[2].getBoundingClientRect().right).toBeGreaterThan(contentRight - 24);
    host.remove();
  });
});

/**
 * Codereview F5-024: Die Admin-Warteschlange baute ihre Statuszeile selbst — ohne Gesamt-Linienzahl und ohne
 * Restzeit, obwohl chessableQueueLabel (chessable-progress.util) beides kann; wer den Text „wie im Chessable-Tab“
 * änderte, traf die Util-Funktion, und das Dashboard zeigte weiter den alten. Jetzt baut es denselben Text.
 */
describe('DashboardComponent admin Chessable queue status line', () => {
  beforeEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));

  it('shows total lines and the remaining time while fetching, the position while queued', fakeAsync(() => {
    const fetching = {
      id: 9, bid: '9', courseName: 'Big course', username: 'bob', userId: 2, status: 'running', phase: 'fetching',
      chaptersDone: 7, chaptersTotal: 36, linesDone: 82, linesTotal: 1000, queuedAhead: 0,
    };
    const queued = { ...fetching, id: 10, phase: 'queued', queuedAhead: 2 };
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: true, has: () => true, currentUser: { username: 'me' } } },
        { provide: DashboardService, useValue: { getRepertoires: () => of([]), getCourses: () => of([]), getSubscriptions: () => of([]), getFriends: () => of([]), getPuzzleStats: () => of({ solved: 0, accuracy: 0, puzzleElo: 1500 }) } },
        { provide: MenuService, useValue: { visible$: of(MENU), isVisible: (k: string) => MENU.has(k) } },
        { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([fetching, queued]) } },
        { provide: InAppNotificationService, useValue: { arrived$: new Subject<void>().asObservable() } },
        { provide: FavoritesService, useValue: { count: () => of(0) } },
      ],
    });
    TestBed.overrideComponent(DashboardComponent, { set: { template: '' } });
    const translate = TestBed.inject(TranslateService);
    // Texte wie in en.json.
    translate.setTranslation('en', { chessable: {
      phase_fetching: 'fetching course…', queuePos: 'queue position {{pos}}',
      fetchProgress: 'chapter {{ch}}/{{total}} · {{lines}} lines',
      fetchProgressTotal: 'chapter {{ch}}/{{total}} · {{lines}}/{{linesTotal}} lines',
      etaRemaining: '~{{min}} min left',
    } });
    translate.use('en');
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    tick(0); // erster Admin-Poll
    expect(fixture.componentInstance.chessableActive.map(i => i.statusLabel)).toEqual([
      'fetching course… chapter 7/36 · 82/1000 lines · ~23 min left', // ceil((1000 − 82) / 40) = 23
      'queue position 3',
    ]);
    fixture.destroy();
    discardPeriodicTasks();
  }));
});

describe('DashboardComponent admin cancel of a stuck Chessable import', () => {
  beforeEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));

  const stuck = { id: 5, bid: '123', courseName: 'Stuck course', username: 'bob', status: 'running', phase: 'queued' };
  const other = { id: 6, bid: '456', courseName: 'Other course', username: 'amy', status: 'running', phase: 'fetching' };

  function setupCancel(opts: { confirmed: boolean; fails?: boolean }) {
    const chessable = {
      getActiveImportsAdmin: () => of([]),
      cancelImportAdmin: jasmine.createSpy('cancelImportAdmin').and.returnValue(
        opts.fails ? throwError(() => new Error('500')) : of({ ...stuck, status: 'cancelled' })),
    };
    const confirm = { ask: jasmine.createSpy('ask').and.returnValue(of(opts.confirmed)) };
    const snackbar = { warn: jasmine.createSpy('warn') };
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        // isAdmin=false: kein 10-s-Poll im Test, die Liste wird direkt gesetzt.
        { provide: AuthService, useValue: { isAdmin: false, has: () => false, currentUser: { username: 'me' } } },
        { provide: DashboardService, useValue: { getRepertoires: () => of([]), getCourses: () => of([]), getSubscriptions: () => of([]), getFriends: () => of([]), getPuzzleStats: () => of({ solved: 0, accuracy: 0, puzzleElo: 1500 }) } },
        { provide: MenuService, useValue: { visible$: of(MENU), isVisible: (k: string) => MENU.has(k) } },
        { provide: ChessableService, useValue: chessable },
        { provide: ConfirmService, useValue: confirm },
        { provide: SnackbarService, useValue: snackbar },
        { provide: InAppNotificationService, useValue: { arrived$: new Subject<void>().asObservable() } },
        { provide: FavoritesService, useValue: { count: () => of(0) } },
      ],
    });
    TestBed.overrideComponent(DashboardComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.chessableActive = [stuck, other].map(i => ({ ...i, statusLabel: '' })) as typeof component.chessableActive;
    return { component, chessable, confirm, snackbar };
  }

  it('cancels via the admin endpoint after confirmation and drops the row', () => {
    const { component, chessable, confirm } = setupCancel({ confirmed: true });
    component.cancelChessableImport(component.chessableActive[0]);
    expect(confirm.ask).toHaveBeenCalledWith('dashboard.chessableQueue.cancelConfirm', { name: 'Stuck course', user: 'bob' }, { confirm: 'dashboard.chessableQueue.cancel' });
    expect(chessable.cancelImportAdmin).toHaveBeenCalledWith(5);
    expect(component.chessableActive.map(i => i.id)).toEqual([6]);
  });

  it('does nothing when the admin declines', () => {
    const { component, chessable } = setupCancel({ confirmed: false });
    component.cancelChessableImport(component.chessableActive[0]);
    expect(chessable.cancelImportAdmin).not.toHaveBeenCalled();
    expect(component.chessableActive.length).toBe(2);
  });

  it('keeps the row and warns when the cancel fails', () => {
    const { component, snackbar } = setupCancel({ confirmed: true, fails: true });
    component.cancelChessableImport(component.chessableActive[0]);
    expect(snackbar.warn).toHaveBeenCalled();
    expect(component.chessableActive.length).toBe(2);
  });
});

describe('DashboardComponent Zeile eines Chessable-Imports', () => {
  it('Titel nur Kursname (am Handy bis zwei Zeilen), Konto und Zustand als Angaben darunter', () => {
    const { component, fixture } = setup({ perms: ['chessable.admin'], template: true });
    const name = '100 Endspiele, die Sie kennen müssen und jeden Tag üben';
    component.chessableActive = [{ id: 5, bid: '1', courseName: name, username: 'bob', status: 'running', statusLabel: 'Kapitel 7/36' }] as never;
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const row = (fixture.nativeElement as HTMLElement).querySelector('.imp-row')!;
    const title = row.querySelector('.imp-name')!;
    expect(title.textContent).toBe(name);
    expect(title.getAttribute('title')).toBe(name);
    expect(Array.from(row.querySelectorAll('.imp-meta.rh-dots > span')).map(x => x.textContent)).toEqual(['bob', 'Kapitel 7/36']);
    inFrame(fixture.nativeElement, 390, root => {
      const r = root.querySelector('.imp-row')!, t = root.querySelector<HTMLElement>('.imp-name')!, m = root.querySelector('.imp-meta')!;
      expect(t.scrollWidth).toBeLessThanOrEqual(t.clientWidth);
      expect(t.scrollHeight).toBeLessThanOrEqual(t.clientHeight + 1);
      expect(t.clientHeight).toBeGreaterThan(30);   // zwei Zeilen
      expect(m.getBoundingClientRect().top).toBeGreaterThanOrEqual(t.getBoundingClientRect().bottom - 1);
      expect(m.getBoundingClientRect().bottom).toBeLessThanOrEqual(r.getBoundingClientRect().bottom);
    });
  });
});

describe('DashboardComponent Abschnitt „Offene Chessable-Importe“', () => {
  it('ein pausierter Import heißt nirgends „aktiv“; die Überschrift ist am Handy kleiner als der Seitentitel', async () => {
    const { component, fixture } = setup({ perms: ['chessable.admin'], template: true });
    // Die Seite fragt die Warteschlange alle 10 s neu ab. Lädt eine Sprachdatei unter Last länger, leert die Antwort der
    // Attrappe die Liste mitten im Test und die Überschrift fehlt: deshalb nach jedem Warten neu setzen.
    const paused = () => { component.chessableActive = [{ id: 5, bid: '1', courseName: 'Endspiele', username: 'bob', status: 'paused', statusLabel: 'x' }] as never; };
    paused();
    const sub = component.tiles.find(t => t.id === 'chessableQueue') ?? (component.editing = true, component.tiles.find(t => t.id === 'chessableQueue')!);
    for (const [lang, active] of [['de', /aktiv/i], ['en', /active/i], ['hr', /aktiv/i], ['hu', /aktív/i]] as const) {
      const t = await useRealTranslations(lang);
      paused();
      fixture.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      const s = sub.subtitle();
      const heading = (fixture.nativeElement as HTMLElement).querySelector('h2')!;
      for (const text of [t.instant(s.key, s.params), heading.textContent!]) {
        expect(text).withContext(lang).toBeTruthy();
        expect(text).withContext(lang).not.toMatch(active);
      }
    }
    inFrame(fixture.nativeElement, 390, root => {
      const size = (sel: string) => parseFloat(getComputedStyle(root.querySelector(sel)!).fontSize);
      expect(size('h2')).toBeLessThan(size('h1'));
    });
  });
});

/** UI-Sweep a1: Einzahl der Zähler-Kacheln, Prozent in der Oberflächensprache, Knopfzeile ohne Mindestbreite. */
describe('DashboardComponent a1 (Mehrzahl, Prozent, Knopfzeile)', () => {
  beforeEach(() => localStorage.removeItem('rookhub_dashboard_layout_v2'));

  const subOf = (c: DashboardComponent, id: string) => c.tiles.find(t => t.id === id)!.subtitle();

  it('a1-rk-dash-mehrzahl: bei genau 1 der …One-Schlüssel, sonst die Mehrzahl', () => {
    const { component } = setup({ courses: [{}], friends: [{}] });
    component.repertoireCount = 1;
    component.favoriteCount = 1;
    expect(subOf(component, 'courses').key).toBe('dashboard.courses.countOne');
    expect(subOf(component, 'friends').key).toBe('dashboard.friends.countOne');
    expect(subOf(component, 'repertoires').key).toBe('dashboard.repertoires.countOne');
    component.courseCount = 2;
    component.friendCount = 0;
    component.repertoireCount = 3;
    expect(subOf(component, 'courses').key).toBe('dashboard.courses.count');
    expect(subOf(component, 'friends').key).toBe('dashboard.friends.count');
    expect(subOf(component, 'repertoires').key).toBe('dashboard.repertoires.count');
  });

  it('a1-rk-dash-prozent-komma: Genauigkeit über formatPct („78,6 %“ de, „78.6%“ en)', () => {
    const { component } = setup();
    component.puzzleAccuracy = 78.6;
    const translate = TestBed.inject(TranslateService);
    const acc = () => subOf(component, 'puzzles').parts![1].params!['accuracy'];
    translate.use('de');
    expect(acc()).toBe('78,6 %');
    translate.use('en');
    expect(acc()).toBe('78.6%');
  });

  it('b1-rk-dash-puzzles-pipe: Puzzles-Untertitel in zwei Angaben, Trenner „ · “ per CSS statt „|“ im Text', () => {
    const { component } = setup();
    component.puzzleElo = 1630;
    component.puzzleSolved = 11;
    const parts = subOf(component, 'puzzles').parts!;
    expect(parts.map(p => p.key)).toEqual(['dashboard.puzzles.elo', 'dashboard.puzzles.solved']);
    expect(parts[0].params).toEqual({ elo: 1630 });
    expect(parts[1].params!['solved']).toBe(11);
    const css = (((DashboardComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? [])
      .join('\n').replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.sub-part ?\+ ?\.sub-part::before ?\{ ?content: ?["']· ["']/);
  });

  it('b1-rk-dash-raster-angepinnte-kurse: Lücken vor der breiten Kurs-Kachel füllen (nicht beim Anpassen), ab 2400 px feste 5 Spuren', () => {
    const css = (((DashboardComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? [])
      .join('\n').replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.dashboard-grid:not\(\.grid-editing\) ?\{ ?grid-auto-flow: ?row dense/);
    expect(css).toMatch(/@media \(min-width: ?2400px\) ?\{ ?\.dashboard-grid ?\{ ?grid-template-columns: ?repeat\(5, ?minmax\(0, ?1fr\)\)/);
    // Unter 2400 px bleibt auto-fit.
    expect(css).toMatch(/\.dashboard-grid ?\{ ?display: ?grid; ?grid-template-columns: ?repeat\(auto-fit/);
    // Nachprüfung: die 5-Spuren-Regel steht HINTER der gleich spezifischen Grundregel (sonst gewinnt auto-fit).
    const base = css.search(/\.dashboard-grid ?\{ ?display: ?grid; ?grid-template-columns: ?repeat\(auto-fit/);
    const five = css.search(/@media \(min-width: ?2400px\) ?\{ ?\.dashboard-grid ?\{ ?grid-template-columns: ?repeat\(5/);
    expect(five).toBeGreaterThan(base);
    expect(css.match(/repeat\(5, ?minmax/g)?.length).toBe(1);
  });

  it('a1-rk-dash-play-versatz / -puzzles-knoepfe-umbruch: Kachelknöpfe ohne Mindestbreite, einzeilig, Zeile bricht um', () => {
    const css = (((DashboardComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? [])
      .join('\n').replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.dashboard-grid ?> ?mat-card ?> ?mat-card-actions ?> ?button, ?\.dashboard-grid ?> ?mat-card ?> ?mat-card-actions ?> ?a ?\{ ?min-width: ?0; ?white-space: ?nowrap/);
    expect(css).toMatch(/\.dashboard-grid ?> ?mat-card ?> ?mat-card-actions ?\{ ?flex-wrap: ?wrap/);
  });

  // d4-rk-dashboard-gleiches-symbol-punktepartie-trainingsziele: Punktepartie und Trainingsziele trugen beide track_changes.
  it('d4: jede Kachel hat ein eigenes Symbol (paarweise verschieden)', () => {
    const { component } = setup({ isAdmin: true });
    const tiles = Object.values((component as unknown as { tileMap: Record<string, { id: string; icon: string }> }).tileMap);
    const icons = tiles.map(t => t.icon);
    const dup = icons.filter((ic, i) => icons.indexOf(ic) !== i);
    expect(dup).withContext(tiles.map(t => `${t.id}:${t.icon}`).join(', ')).toEqual([]);
    expect(tiles.find(t => t.id === 'guess')!.icon).toBe('target');
  });
});

// Woodpecker-Kachel (0.955.0): Muster der angepinnten Kurse — sichtbar nur mit laufendem Training (im Anpassen-Modus
// immer), nie ohne Menüpunkt `woodpecker`; im Standard sichtbar (bewusste Ausnahme in DEFAULT_VISIBLE).
describe('DashboardComponent Woodpecker-Kachel', () => {
  const CACHE_KEY = 'rookhub_dashboard_cache_v1_u7';
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  const wp = (id: number, status: WoodpeckerPlan['status']): WoodpeckerPlan => ({
    id, name: 'Plan ' + id, createdAt: new Date().toISOString(), completedAt: null, books: [], setSize: 4,
    availableCount: 10, currentCycle: 2, maxCycles: 7, status, nextCycleAt: null,
    cycles: [{ number: 2, targetDays: 14, startedAt: new Date().toISOString(), deadline: new Date(Date.now() + 86_400_000).toISOString(),
      finishedAt: null, attempted: 1, solved: 1, timeSeconds: 30 }],
  });

  function mount(opts: { menu: string[]; plans: () => ReturnType<WoodpeckerService['list']>; render?: boolean }) {
    const menu = new Set(opts.menu);
    const list = jasmine.createSpy('list').and.callFake(opts.plans);
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: false, has: () => false, currentUser: { username: 'me', userId: 7 } } },
        { provide: DashboardService, useValue: {
          getRepertoires: () => of([]), getCourses: () => of([]), getSubscriptions: () => of([]),
          getFriends: () => of([]), getPuzzleStats: () => of({ solved: 0, accuracy: 0, puzzleElo: 1500 }),
        } },
        { provide: MenuService, useValue: { visible$: of(menu), isVisible: (k: string) => menu.has(k) } },
        { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([]) } },
        { provide: InAppNotificationService, useValue: { arrived$: new Subject<void>().asObservable() } },
        { provide: FavoritesService, useValue: { count: () => of(0) } },
        { provide: WoodpeckerService, useValue: { list } },
      ],
    });
    if (!opts.render) TestBed.overrideComponent(DashboardComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, list };
  }

  it('zeigt die Kachel im Standard, sobald ein Training läuft — mit dem zuletzt bewegten, nicht abgeschlossenen Plan', () => {
    const { component } = mount({ menu: [...MENU, 'woodpecker'], plans: () => of([wp(1, 'completed'), wp(2, 'solving')]) });
    expect(component.visibleTiles.map(t => t.id)).toEqual(['puzzles', 'weekly', 'woodpecker', 'courses', 'trainingGoals']);
    expect(component.woodpeckerPlan?.id).toBe(2);
    const tile = component.visibleTiles.find(t => t.id === 'woodpecker')!;
    expect(tile.subtitle().parts!.map(p => p.key)).toEqual(['woodpecker.cycleOf', 'woodpecker.status.solving']);
    expect(tile.subtitle().parts![0].params).toEqual({ n: 2, max: 7 });
  });

  it('ohne laufendes Training ausgeblendet, im Anpassen-Modus mit Leer-Satz positionierbar', () => {
    const { component } = mount({ menu: [...MENU, 'woodpecker'], plans: () => of([wp(1, 'completed')]) });
    expect(component.woodpeckerPlan).toBeNull();
    expect(component.visibleTiles.map(t => t.id)).not.toContain('woodpecker');
    component.toggleEdit();
    expect(component.visibleTiles.map(t => t.id)).toContain('woodpecker');
    expect(component.visibleTiles.find(t => t.id === 'woodpecker')!.subtitle().key).toBe('dashboard.woodpecker.subtitle');
  });

  it('Menüpunkt woodpecker aus: keine Kachel (auch nicht im Anpassen-Modus) und kein Abruf', () => {
    const { component, list } = mount({ menu: [...MENU], plans: () => of([wp(1, 'solving')]) });
    component.toggleEdit();
    expect(component.visibleTiles.map(t => t.id)).not.toContain('woodpecker');
    expect(list).not.toHaveBeenCalled();
  });

  it('rendert die Kachel mit „Weiter lösen“ in den Kurs-Löser', () => {
    const { fixture } = mount({ menu: [...MENU, 'woodpecker'], plans: () => of([wp(9, 'solving')]), render: true });
    const a = (fixture.nativeElement as HTMLElement).querySelector('app-woodpecker-tile a.wp-primary');
    expect(a?.getAttribute('href')).toBe('/woodpecker/9/solve');
  });

  it('Ladefehler: der Plan aus dem Zwischenstand bleibt stehen; Erfolg schreibt ihn in den Zwischenstand', () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      repertoireCount: 0, courseCount: 0, pinnedCourses: [], subscriptions: [], subscriptionCount: 0,
      friendCount: 0, favoriteCount: 0, puzzleSolved: 0, puzzleAccuracy: 0, puzzleElo: 1500, woodpeckerPlan: wp(4, 'break'),
    }));
    const failed = mount({ menu: [...MENU, 'woodpecker'], plans: () => throwError(() => new Error('offline')) });
    expect(failed.component.woodpeckerPlan?.id).toBe(4);
    expect(failed.component.visibleTiles.map(t => t.id)).toContain('woodpecker');

    TestBed.resetTestingModule();
    const ok = mount({ menu: [...MENU, 'woodpecker'], plans: () => of([wp(6, 'ready')]) });
    expect(ok.component.woodpeckerPlan?.id).toBe(6);
    // d14: bereit → die Kachel nennt den Zyklus, den ihr Knopf startet
    expect(ok.component.visibleTiles.find(t => t.id === 'woodpecker')!.subtitle().parts![0].params).toEqual({ n: 3, max: 7 });
    expect(JSON.parse(localStorage.getItem(CACHE_KEY)!).woodpeckerPlan.id).toBe(6);
  });

  // 0.993.0: „heute bearbeitet“ aus dem Zwischenstand kann von gestern sein — die Kachel zeigte dann fälschlich
  // „Tagesziel erreicht“, offline sogar dauerhaft.
  it('todayAttempted kommt nie aus dem Zwischenstand, nur frisch vom Server', () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      repertoireCount: 0, courseCount: 0, pinnedCourses: [], subscriptions: [], subscriptionCount: 0,
      friendCount: 0, favoriteCount: 0, puzzleSolved: 0, puzzleAccuracy: 0, puzzleElo: 1500,
      woodpeckerPlan: { ...wp(4, 'solving'), todayAttempted: 50 },
    }));
    const offline = mount({ menu: [...MENU, 'woodpecker'], plans: () => throwError(() => new Error('offline')) });
    expect(offline.component.woodpeckerPlan?.id).toBe(4);
    expect(offline.component.woodpeckerPlan?.todayAttempted).toBeUndefined();

    TestBed.resetTestingModule();
    const online = mount({ menu: [...MENU, 'woodpecker'], plans: () => of([{ ...wp(4, 'solving'), todayAttempted: 7 }]) });
    expect(online.component.woodpeckerPlan?.todayAttempted).toBe(7);
  });
});

/**
 * Ganze Kachel klickbar (DESIGN 5.2, Nutzerwunsch 19.11. „kacheln wo nur einzelne teile klickbar sind … immer komplett
 * klickbar“): die Fläche gehört der ersten Aktion, weitere Knöpfe bleiben eigene Ziele; im Anpassen-Modus nichts davon.
 * Bei den angepinnten Kursen ist jede Kurs-Zeile die Einheit. Gemessen per Treffertest (`testing/tile-hit`).
 */
describe('DashboardComponent: ganze Kachel klickbar', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  const wp = (status: WoodpeckerPlan['status']): WoodpeckerPlan => ({
    id: 9, name: 'Taktik-Training Woodpecker', createdAt: new Date().toISOString(), completedAt: null, books: [], setSize: 40,
    availableCount: 100, currentCycle: 2, maxCycles: 7, status, nextCycleAt: new Date(Date.now() + 86_400_000).toISOString(),
    cycles: [{ number: 2, targetDays: 14, startedAt: new Date().toISOString(), deadline: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      finishedAt: status === 'solving' ? null : new Date().toISOString(), attempted: 10, solved: 9, timeSeconds: 30 }],
  });

  function render(opts: { courses?: unknown[]; plan?: WoodpeckerPlan; leagueHub?: boolean; menu?: string[] } = {}) {
    const menu = new Set([...MENU, 'guess', ...(opts.plan ? ['woodpecker'] : []), ...(opts.menu ?? [])]);
    const startNextCycle = jasmine.createSpy('startNextCycle').and.returnValue(new Subject());
    const jumpToLeagueHub = jasmine.createSpy('jumpToLeagueHub').and.resolveTo();
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isAdmin: false, has: (p: string) => !!opts.leagueHub && p === 'league.view', currentUser: { username: 'me', userId: 7 } } },
        { provide: DashboardService, useValue: {
          getRepertoires: () => of([]), getCourses: () => of(opts.courses ?? []), getSubscriptions: () => of([]),
          getFriends: () => of([]), getPuzzleStats: () => of({ solved: 12, accuracy: 78.6, puzzleElo: 1500 }),
        } },
        { provide: MenuService, useValue: { visible$: of(menu), isVisible: (k: string) => menu.has(k) } },
        { provide: ChessableService, useValue: { getActiveImportsAdmin: () => of([]) } },
        { provide: InAppNotificationService, useValue: { arrived$: new Subject<void>().asObservable() } },
        { provide: FavoritesService, useValue: { count: () => of(0) } },
        { provide: WoodpeckerService, useValue: { list: () => of(opts.plan ? [opts.plan] : []), startNextCycle } },
        { provide: HandoffService, useValue: { leagueHubUrl: opts.leagueHub ? 'https://leaguehub.example' : null, jumpToLeagueHub } },
      ],
    });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    const router = TestBed.inject(Router);
    const navigate = spyOn(router, 'navigateByUrl').and.resolveTo(true);
    const went = () => navigate.calls.allArgs().map(a => router.serializeUrl(a[0] as any));
    const host = fixture.nativeElement as HTMLElement;
    const tile = (titleKey: string) => Array.from(host.querySelectorAll<HTMLElement>('.dashboard-grid > mat-card'))
      .find(c => c.querySelector('mat-card-title')!.textContent!.includes(titleKey))!;
    return { fixture, component: fixture.componentInstance, host, tile, went, startNextCycle, jumpToLeagueHub };
  }

  it('Kachel mit einer Aktion: Fläche, Titel und Untertitel treffen den Link der Aktion', () => {
    const { tile, went } = render();
    const card = tile('dashboard.courses.title');
    const open = card.querySelector<HTMLElement>('mat-card-actions a')!;
    expect(open.getAttribute('href')).withContext('echter Link: Mittelklick und „in neuem Tab öffnen“').toBe('/courses');
    expectWholeTileClickable(card, open);
    clickFreeSpot(card, open);
    clickCenter(card.querySelector('mat-card-title')!);
    clickCenter(card.querySelector('app-gold-icon[mat-card-avatar]')!);
    expect(went()).toEqual(['/courses', '/courses', '/courses']);
  });

  it('Kachel mit mehreren Aktionen (Puzzles): die Fläche gehört der ersten, die anderen bleiben eigene Ziele', () => {
    const { tile, went } = render();
    const card = tile('dashboard.puzzles.title');
    const links = Array.from(card.querySelectorAll<HTMLElement>('mat-card-actions a'));
    expect(links.map(a => a.getAttribute('href'))).toEqual(['/puzzles', '/puzzles/daily/today', '/puzzles/endless']);
    expectWholeTileClickable(card, links[0]);
    clickFreeSpot(card, links[0]);
    clickCenter(links[1]);
    clickCenter(links[2]);
    expect(went()).toEqual(['/puzzles', '/puzzles/daily/today', '/puzzles/endless']);
  });

  it('Repertoires: die Fläche führt zur Übersicht, „Gesamtbaum“ ist ein eigener Knopf', () => {
    localStorage.clear();
    const { fixture, component, tile } = render();
    const t = component.tiles.find(x => x.id === 'repertoires')!;
    if (!component.isEnabled(t)) component.toggle(t);   // Standard aus
    fixture.detectChanges();
    const links = Array.from(tile('dashboard.repertoires.title').querySelectorAll<HTMLElement>('mat-card-actions a'));
    expect(links.map(a => a.getAttribute('href'))).toEqual(['/repertoires', '/repertoires/tree']);
    expect(links[0].classList).toContain('rh-tile-target');
    expect(links[1].classList).not.toContain('rh-tile-target');
  });

  it('Anpassen-Modus: keine Kachel ist klickbar (weder Fläche noch Knöpfe), Griff/Auf/Ab/Auge bedienbar', () => {
    const { fixture, component, tile, went } = render({ courses: [{ bookId: 58, displayName: 'TestNoel', puzzleCount: 6, solvedCount: 1, progressPercent: 17, isPinned: true }] });
    component.toggleEdit();
    fixture.detectChanges();
    const card = tile('dashboard.courses.title');
    const open = card.querySelector<HTMLElement>('mat-card-actions a')!;
    expect(card.classList).not.toContain('rh-tile');
    expectTileNotClickable(card, open);
    clickCenter(card.querySelector('mat-card-title')!);
    // Mitten auf die Beschriftung: Materials Knopftext liegt auf Ebene 1 — das Schild muss darüber liegen.
    expect(clickCenter(open)?.className).toBe('tile-shield');
    const pinned = tile('dashboard.pinnedCourses.title');
    expectTileNotClickable(pinned.querySelector('.pinned-course')!, pinned.querySelector('a.pc-name'));
    clickCenter(pinned.querySelector('a.pc-name')!);
    expect(went()).toEqual([]);
    const eye = card.querySelector<HTMLElement>('.tc-eye')!;
    expect(clickCenter(eye)?.closest('.tc-eye')).toBe(eye);
    expect(component.isEnabled(component.tiles.find(t => t.id === 'courses')!)).toBeFalse();
    // Zurück aus dem Anpassen-Modus: wieder als Ganzes klickbar.
    component.toggle(component.tiles.find(t => t.id === 'courses')!);
    component.toggleEdit();
    fixture.detectChanges();
    expectWholeTileClickable(tile('dashboard.courses.title'), tile('dashboard.courses.title').querySelector('mat-card-actions a')!);
  });

  it('Anpassen-Modus am Handy: die Steuerleiste steht über Titel und Untertitel, nicht darauf', () => {
    const { fixture, component, host } = render();
    component.toggleEdit();
    fixture.detectChanges();
    inFrame(host, 384, root => {
      const cards = Array.from(root.querySelectorAll('.dashboard-grid > mat-card'));
      expect(cards.length).toBeGreaterThan(3);
      for (const btn of Array.from(root.querySelectorAll('.tc-btn'))) {
        const r = btn.getBoundingClientRect();
        expect([r.width, r.height]).toEqual([44, 44]);
      }
      expect(root.querySelector('.edit-hint')!.getBoundingClientRect().top - root.querySelector('.header-actions')!.getBoundingClientRect().bottom)
        .withContext('Erklärsatz unter den Knöpfen').toBeGreaterThanOrEqual(12);
      for (const card of cards) {
        const bar = card.querySelector('.tile-controls')!.getBoundingClientRect();
        expect(bar.right).toBeLessThanOrEqual(card.getBoundingClientRect().right);
        expect(bar.left).toBeGreaterThanOrEqual(card.getBoundingClientRect().left);
        for (const sel of ['mat-card-title', 'mat-card-subtitle']) {
          expect(card.querySelector(sel)!.getBoundingClientRect().top).withContext(card.textContent!).toBeGreaterThanOrEqual(bar.bottom);
        }
      }
    });
  });

  it('Anpassen-Modus: ausgeblendete Kachel gestrichelt statt abgeblasst, Text und Auge lesbar', () => {
    const { fixture, component, host } = render();
    component.toggleEdit();
    fixture.detectChanges();
    const off = host.querySelector<HTMLElement>('mat-card.tile-off')!;
    document.body.appendChild(host);
    const was = setDarkTheme(false);
    try {
      expect(getComputedStyle(off).opacity).toBe('1');
      expect(getComputedStyle(off).borderTopStyle).toBe('dashed');
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        for (const sel of ['mat-card-title', 'mat-card-subtitle']) {
          expect(textContrast(off.querySelector(sel)!)).withContext(sel + dark).toBeGreaterThanOrEqual(4.5);
        }
        const eye = off.querySelector('.tc-eye')!;
        expect(contrast(parseColor(getComputedStyle(eye).color), effectiveBackground(eye))).withContext('Auge ' + dark).toBeGreaterThanOrEqual(3);
      }
    } finally { setDarkTheme(was); host.remove(); }
  });

  it('Anpassen-Modus: auch der Inhalt ausgeblendeter Kacheln bleibt lesbar (Trainings-Timer, angepinnte Kurse)', () => {
    for (const courses of [[], [{ bookId: 58, displayName: 'Kurs', puzzleCount: 6, solvedCount: 1, progressPercent: 10, isPinned: true }]]) {
      TestBed.resetTestingModule();
      localStorage.removeItem('rookhub_dashboard_layout_v2');
      const { fixture, component, host } = render({ courses });
      component.toggleEdit();
      component.toggle(component.tiles.find(t => t.id === 'pinnedCourses')!);
      fixture.detectChanges();
      document.body.appendChild(host);
      const was = setDarkTheme(false);
      try {
        for (const dark of [false, true]) {
          setDarkTheme(dark);
          for (const sel of ['app-activity-timer-tile .hint', courses.length ? '.pc-prog' : '.pinned-empty']) {
            const text = host.querySelector('mat-card.tile-off ' + sel)!;
            expect(text).withContext(sel).not.toBeNull();
            expect(textContrast(text)).withContext(sel + dark).toBeGreaterThanOrEqual(4.5);
          }
        }
      } finally { setDarkTheme(was); host.remove(); }
    }
  });

  it('angepinnte Kurse: jede Kurs-Zeile ist die Einheit (Ziel = Name), die Start-Knöpfe bleiben eigene Ziele, die Sammel-Kachel nicht', () => {
    const course = (bookId: number, puzzleCount: number) => ({ bookId, displayName: 'Kurs ' + bookId + ' mit einem langen Namen', puzzleCount, solvedCount: 1, progressPercent: 10, isPinned: true });
    const { tile, went } = render({ courses: [course(58, 6), course(59, 0)] });
    const card = tile('dashboard.pinnedCourses.title');
    const rows = Array.from(card.querySelectorAll<HTMLElement>('.pinned-course'));
    expect(rows.length).toBe(2);
    // d14: „Der Reihe nach“ passt am Handy und in der schmalsten Rasterspalte (260 px) in den Knopf
    for (const width of [390, 360, 320]) inFrame(card.closest<HTMLElement>('.dashboard')!, width, root => {
      const b = root.querySelector<HTMLElement>('.pc-btn-primary')!, label = b.querySelector('.mdc-button__label')!;
      label.textContent = 'Der Reihe nach';
      expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth + 1);
      expect(label.getBoundingClientRect().height).withContext(`${width} px: eine Zeile`).toBeLessThan(30);
      expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(b.getBoundingClientRect().right - 7);
    });
    for (const row of rows) expectWholeTileClickable(row, row.querySelector('a.pc-name')!);
    clickFreeSpot(rows[0], rows[0].querySelector('a.pc-name')!);
    clickCenter(rows[0].querySelector('.pc-prog')!);
    clickCenter(rows[0].querySelector('.pc-btn-primary')!);
    clickCenter(rows[0].querySelectorAll('.pc-btn')[1]);
    expect(went()).toEqual(['/courses/58', '/courses/58', '/courses/58/sequential', '/courses/58/random']);
    // Kurs ohne Aufgaben: die gesperrten Start-Knöpfe schlucken den Klick, er fällt nicht auf die Zeile durch.
    const dead = rows[1].querySelector<HTMLButtonElement>('button.pc-btn-primary')!;
    expect(clickCenter(dead)?.closest('button')).toBe(dead);
    expect(went().length).toBe(4);
    // Die Sammel-Kachel selbst: Kopf und Rand führen nirgends hin, „Alle Kurse“ bleibt ihr Knopf.
    expect(card.classList).not.toContain('rh-tile');
    clickCenter(card.querySelector('mat-card-title')!);
    expect(went().length).toBe(4);
    clickCenter(card.querySelector('mat-card-actions a')!);
    expect(went()[4]).toBe('/courses');
  });

  it('LeagueHub-Kachel: die Fläche springt wie ihr Knopf mit Anmelde-Übergabe', () => {
    const { tile, jumpToLeagueHub } = render({ leagueHub: true });
    const card = tile('nav.leagueHub');
    const jump = card.querySelector<HTMLElement>('button.tile-jump')!;
    expectWholeTileClickable(card, jump);
    clickFreeSpot(card, jump);
    expect(jumpToLeagueHub).toHaveBeenCalledTimes(1);
  });

  it('Uhr-Kachel (Bedienfeld ohne Sprungziel) ist keine klickbare Kachel', () => {
    localStorage.setItem('rookhub_dashboard_layout_v2', JSON.stringify({ order: ['activityTimer', 'puzzles'], hidden: [] }));
    const { tile, went } = render();
    const card = tile('dashboard.activityTimer.title');
    expect(card.classList).not.toContain('rh-tile');
    clickCenter(card.querySelector('mat-card-title')!);
    expect(went()).toEqual([]);
  });

  describe('Woodpecker-Kachel', () => {
    it('Zyklus läuft: die Fläche gehört „Weiter lösen“, der Name führt weiter zur Übersicht', () => {
      const { tile, went } = render({ plan: wp('solving') });
      const card = tile('woodpecker.title');
      const go = card.querySelector<HTMLElement>('a.wp-primary')!;
      expectWholeTileClickable(card, go);
      clickFreeSpot(card, go);
      clickCenter(card.querySelector('.wp-deadline')!);
      clickCenter(card.querySelector('a.wp-name')!);
      expect(went()).toEqual(['/woodpecker/9/solve', '/woodpecker/9/solve', '/woodpecker']);
    });

    it('bereit: „Zyklus N starten“ löst nur der Knopf aus (ändert Daten) — die Fläche führt wie der Name zur Übersicht', () => {
      const { tile, went, startNextCycle } = render({ plan: wp('ready') });
      const card = tile('woodpecker.title');
      const name = card.querySelector<HTMLElement>('a.wp-name')!;
      expectWholeTileClickable(card, name);
      clickFreeSpot(card, name);
      clickCenter(card.querySelector('.wp-line')!);
      expect(startNextCycle).not.toHaveBeenCalled();
      expect(went()).toEqual(['/woodpecker', '/woodpecker']);
      clickCenter(card.querySelector('button.wp-start')!);
      expect(startNextCycle).toHaveBeenCalledOnceWith(9);
    });

    it('Pause: die Fläche gehört „Zur Übersicht“', () => {
      const { tile, went } = render({ plan: wp('break') });
      const card = tile('woodpecker.title');
      const overview = card.querySelector<HTMLElement>('a.wp-overview')!;
      expectWholeTileClickable(card, overview);
      clickFreeSpot(card, overview);
      expect(went()).toEqual(['/woodpecker']);
    });
  });
});
