import { TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideTranslateService } from '@ngx-translate/core';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { EndlessStorageService, EndlessConfig, findTimedBest, mergeTimedBests } from './endless-storage.service';
import { AuthService } from '../../core/auth.service';
import { OFFLINE_QUEUE_KEY, OfflineQueueService } from '../../core/offline-queue.service';
import { ENDLESS_POOL_KEY } from '../../core/offline.service';
import { ANON_PUZZLE_SESSION_KEY, getOrCreateAnonSessionId } from '../../core/anon-session';

const CONFIG: EndlessConfig = {
  startElo: 1500, themes: '', stockfishDepth: 8,
};

describe('EndlessStorageService highscore sync', () => {
  let svc: EndlessStorageService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: true } },
      ],
    });
    svc = TestBed.inject(EndlessStorageService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('never sends a highscore lower than the server value', () => {
    svc.loadFromServer().subscribe();
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/progress')).flush({
      progress: { ...CONFIG, highscore: 1500, updatedAt: '' },
      sessions: [],
    });

    // Lokaler Save mit niedrigerem Highscore -> darf den 1500er nicht unterbieten.
    svc.saveProgressToServer(CONFIG, 1200, null);

    const put = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress'));
    expect(put.request.body.highscore).toBe(1500);
    expect(typeof put.request.body.worstTags).toBe('boolean');   // 1.019.1: geht mit ins Konto
    put.flush({});
  });
});

describe('EndlessStorageService per-identity migration flag', () => {
  let svc: EndlessStorageService;
  let http: HttpTestingController;
  const auth: any = { isLoggedIn: true, currentUser: { userId: 5, username: 'u5' } };

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: auth },
      ],
    });
    svc = TestBed.inject(EndlessStorageService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => { http.verify(); localStorage.clear(); });

  it('migrates once per identity and again for a different user on the same browser', () => {
    // User 5: erste Migration -> ein PUT + identitaetsspezifischer Flag
    svc.migrateLocalToServer(CONFIG, 100, []);
    http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress')).flush({});
    expect(localStorage.getItem('rookhub_endless_synced:u5')).toBe('1');

    // User 5 erneut: bereits migriert -> kein weiterer Request
    svc.migrateLocalToServer(CONFIG, 100, []);
    http.expectNone(r => r.method === 'PUT' && r.url.endsWith('/progress'));

    // Anderer User (8) im selben Browser: migriert erneut -> ein PUT + eigener Flag
    auth.currentUser = { userId: 8, username: 'u8' };
    svc.migrateLocalToServer(CONFIG, 100, []);
    http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress')).flush({});
    expect(localStorage.getItem('rookhub_endless_synced:u8')).toBe('1');
  });
});

describe('EndlessStorageService während einer Impersonation (F3-007)', () => {
  let svc: EndlessStorageService;
  let http: HttpTestingController;
  const auth: any = { isLoggedIn: true, isImpersonating: true, currentUser: { userId: 9, username: 'ziel' } };

  beforeEach(() => {
    localStorage.clear();
    auth.isImpersonating = true;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: auth },
      ],
    });
    svc = TestBed.inject(EndlessStorageService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => { http.verify(); localStorage.clear(); });

  it('lädt die lokalen Läufe des Admins nicht ins Zielkonto und setzt den Merker nicht', () => {
    const run = { timestamp: 1, config: CONFIG, totalSolved: 3, maxRating: 2400, durationSeconds: 60, mistakeAtRatings: [] };
    svc.migrateLocalToServer(CONFIG, 2400, [run]);
    http.expectNone(r => r.url.includes('/progress') || r.url.includes('/sessions'));
    expect(localStorage.getItem('rookhub_endless_synced:u9')).toBeNull();
  });

  it('schickt Konfiguration und Rekord (saveConfig-Weg) nicht zum Server', () => {
    svc.saveProgressToServer(CONFIG, 2400, null);
    svc.saveProgressImmediate(CONFIG, 2400, null);
    http.expectNone(r => r.method === 'PUT');
    expect().nothing();
  });

  it('ohne Impersonation geht der Rekord wie bisher hinaus', () => {
    auth.isImpersonating = false;
    svc.saveProgressImmediate(CONFIG, 2400, null);
    const put = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress'));
    expect(put.request.body.highscore).toBe(2400);
    put.flush({});
  });
});

describe('EndlessStorageService anonyme Kennung (F2-018)', () => {
  // Vorher las Endless die Kennung roh: bei gesperrtem Speicher null -> Lauf und Fortschritt erreichten
  // den Server nie, während die Versuche desselben Laufs über PuzzleService (mit Rückfallebene) ankamen.
  let svc: EndlessStorageService;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.removeItem(ANON_PUZZLE_SESSION_KEY);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: false } },
      ],
    });
    svc = TestBed.inject(EndlessStorageService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => { http.verify(); localStorage.removeItem(ANON_PUZZLE_SESSION_KEY); });

  it('meldet Lauf und Fortschritt bei gesperrtem Speicher unter derselben Kennung wie die Puzzle-Versuche', () => {
    spyOn(Storage.prototype, 'getItem').and.throwError('SecurityError');
    spyOn(Storage.prototype, 'setItem').and.throwError('SecurityError');
    const puzzleId = getOrCreateAnonSessionId(ANON_PUZZLE_SESSION_KEY);   // wie PuzzleService.ensureSessionId

    svc.loadFromServer().subscribe();
    const get = http.expectOne(r => r.method === 'GET' && r.url.endsWith('/progress/anonymous'));
    expect(get.request.params.get('sessionId')).toBe(puzzleId);
    get.flush({ progress: null, sessions: [] });

    svc.recordSessionToServer({
      timestamp: 1, totalSolved: 3, maxRating: 1600, durationSeconds: 60, config: CONFIG, mistakeAtRatings: [],
    }).subscribe();
    const post = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/sessions/anonymous'));
    expect(post.request.body.sessionId).toBe(puzzleId);
    post.flush({ id: 7 });
  });

  it('legt eine fehlende Kennung an, wenn ein anonymer Lauf gemeldet wird — und übernimmt ohne Kennung nichts', () => {
    svc.claimEndlessSession().subscribe();
    http.expectNone(r => r.url.endsWith('/claim-session'));
    expect(localStorage.getItem(ANON_PUZZLE_SESSION_KEY)).toBeNull();

    svc.saveProgressImmediate(CONFIG, 100, null);
    const put = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress/anonymous'));
    expect(put.request.body.sessionId).toBe(localStorage.getItem(ANON_PUZZLE_SESSION_KEY)!);
    put.flush({});
  });
});

describe('EndlessStorageService offline pool shares ENDLESS_POOL_KEY with OfflineService', () => {
  let svc: EndlessStorageService;

  beforeEach(() => {
    localStorage.removeItem(ENDLESS_POOL_KEY);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: false } },
      ],
    });
    svc = TestBed.inject(EndlessStorageService);
  });

  afterEach(() => localStorage.removeItem(ENDLESS_POOL_KEY));

  it('writes the offline pool under exactly ENDLESS_POOL_KEY', () => {
    svc.saveOfflinePool([{ id: 1 } as any]);
    expect(localStorage.getItem(ENDLESS_POOL_KEY)).toContain('"id":1');
  });

  it('loads a pool written directly under ENDLESS_POOL_KEY (shared key, not a private copy)', () => {
    localStorage.setItem(ENDLESS_POOL_KEY, JSON.stringify([{ id: 7 }]));
    expect(svc.loadOfflinePool()).toEqual([{ id: 7 } as any]);
  });
});

describe('EndlessStorageService Live-Zeitstand', () => {
  let svc: EndlessStorageService;
  const LIVE_KEY = 'rookhub_endless_live_elapsed';

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: false } },
      ],
    });
    svc = TestBed.inject(EndlessStorageService);
  });

  afterEach(() => localStorage.clear());

  it('save/load roundtrip', () => {
    expect(svc.loadLiveElapsed()).toBeNull();
    svc.saveLiveElapsed({ seed: 's1', chainIndex: 4, session: 120, puzzle: 7 });
    expect(svc.loadLiveElapsed()).toEqual({ seed: 's1', chainIndex: 4, session: 120, puzzle: 7 });
  });

  it('saveActiveGameLocal(null) räumt auch den Live-Zeitstand weg', () => {
    svc.saveLiveElapsed({ seed: 's1', chainIndex: 4, session: 120, puzzle: 7 });
    svc.saveActiveGameLocal({ lives: 2 });
    expect(svc.loadLiveElapsed()).not.toBeNull();   // aktiver Lauf → Live-Stand bleibt
    svc.saveActiveGameLocal(null);
    expect(svc.loadLiveElapsed()).toBeNull();       // Lauf beendet → Live-Stand obsolet
  });

  it('kaputter Storage-Inhalt liefert null statt zu werfen', () => {
    localStorage.setItem(LIVE_KEY, '{kaputt');
    expect(svc.loadLiveElapsed()).toBeNull();
  });
});

describe('EndlessStorageService mergeServerData', () => {
  let svc: EndlessStorageService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: true } },
      ],
    });
    svc = TestBed.inject(EndlessStorageService);
  });

  afterEach(() => localStorage.clear());

  it('Server-Felder gewinnen, das rein lokale worstTags bleibt erhalten (auch im Speicher)', () => {
    const local: EndlessConfig = { startElo: 1200, themes: 'fork pin', stockfishDepth: 16, worstTags: true };
    const res = svc.mergeServerData(local, 0, [], {
      progress: { startElo: 1500, themes: 'hangingPiece', stockfishDepth: 12, highscore: 1800, updatedAt: '' },
      sessions: [],
    });
    expect(res.config.startElo).toBe(1500);
    expect(res.config.themes).toBe('hangingPiece');
    expect(res.config.stockfishDepth).toBe(12);
    expect(res.config.worstTags).toBeTrue();
    expect(svc.loadConfig({ startElo: 700, themes: '', stockfishDepth: 16 }).worstTags).toBeTrue();
  });

  it('worstTags aus dem Konto (1.019.1) gewinnt, wenn der Server ihn kennt — auch nach dem Abmelden auf neuem Gerät', () => {
    const local: EndlessConfig = { startElo: 1200, themes: '', stockfishDepth: 16 };
    const res = svc.mergeServerData(local, 0, [], {
      progress: { startElo: 1200, themes: '', stockfishDepth: 16, worstTags: true, highscore: 0, updatedAt: '' },
      sessions: [],
    });
    expect(res.config.worstTags).toBeTrue();
    const off = svc.mergeServerData({ ...local, worstTags: true }, 0, [], {
      progress: { startElo: 1200, themes: '', stockfishDepth: 16, worstTags: false, highscore: 0, updatedAt: '' },
      sessions: [],
    });
    expect(off.config.worstTags).toBeFalse();
  });
});

/** G3-002: der Spielstand-PUT geht nicht mehr still verloren, sondern (nur der letzte) in die Offline-Warteschlange. */
describe('EndlessStorageService Spielstand-PUT mit Offline-Warteschlange (G3-002)', () => {
  let svc: EndlessStorageService;
  let http: HttpTestingController;
  let queue: OfflineQueueService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: true } },
      ],
    });
    svc = TestBed.inject(EndlessStorageService);
    http = TestBed.inject(HttpTestingController);
    queue = TestBed.inject(OfflineQueueService);
    queue.clear();
  });

  afterEach(() => { http.verify(); queue.clear(); });

  it('gescheiterter PUT landet in der Warteschlange, ein zweiter ersetzt ihn; Erfolg räumt sie', () => {
    svc.saveProgressImmediate(CONFIG, 0, { lives: 2, chainIndex: 5 });
    http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress')).flush('x', { status: 500, statusText: 'x' });
    expect(queue.has('PUT', '/api/endless/progress')).toBeTrue();
    expect(svc.hasPendingProgress()).toBeTrue();

    svc.saveProgressImmediate(CONFIG, 0, null);          // Lauf beendet: auch das null muss hinauf
    http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress')).error(new ProgressEvent('error'));
    expect(queue.pendingCount()).toBe(1);                // nur der letzte Stand zählt

    svc.saveProgressImmediate(CONFIG, 0, null);
    http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress')).flush({});
    expect(svc.hasPendingProgress()).toBeFalse();
  });

  // GF-R3: zwei überlappende PUTs (Latenz > Entprellung) — A geht vor B raus, kommt aber erst danach zurück.
  function twoOverlapping(): { a: TestRequest; b: TestRequest } {
    let now = 1_000_000;
    spyOn(Date, 'now').and.callFake(() => now);
    svc.saveProgressImmediate(CONFIG, 0, { lives: 3, chainIndex: 1 });   // A, gesendet t0
    const a = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress'));
    now += 5000;
    svc.saveProgressImmediate(CONFIG, 0, { lives: 2, chainIndex: 9 });   // B, gesendet t0 + 5 s
    const b = http.match(r => r.method === 'PUT' && r.url.endsWith('/progress')).find(r => r !== a)!;
    now += 5000;
    return { a, b };
  }
  const queuedBody = () => JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY)!)[0].body;

  it('Erfolg des älteren PUT räumt den jüngeren vorgemerkten Stand NICHT (GF-R3)', () => {
    const { a, b } = twoOverlapping();
    b.flush('x', { status: 503, statusText: 'x' });     // B scheitert sofort → vorgemerkt
    a.flush({});                                          // A kommt danach durch
    expect(svc.hasPendingProgress()).toBeTrue();
    expect(queue.pendingCount()).toBe(1);
    expect(queuedBody().activeGameState).toContain('"chainIndex":9');
  });

  it('spät scheiternder älterer PUT verdrängt den jüngeren vorgemerkten Stand nicht (GF-R3)', () => {
    const { a, b } = twoOverlapping();
    b.error(new ProgressEvent('error'));                  // B vorgemerkt
    a.flush('x', { status: 502, statusText: 'x' });     // A scheitert danach
    expect(queue.pendingCount()).toBe(1);
    expect(queuedBody().activeGameState).toContain('"chainIndex":9');
  });

  it('dauerhafter 4xx (z. B. 403) wird nicht vorgemerkt, 429 schon (GF-R4)', () => {
    svc.saveProgressImmediate(CONFIG, 0, { lives: 2, chainIndex: 5 });
    http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress')).flush('x', { status: 403, statusText: 'Forbidden' });
    expect(queue.pendingCount()).toBe(0);
    expect(svc.hasPendingProgress()).toBeFalse();

    svc.saveProgressImmediate(CONFIG, 0, { lives: 2, chainIndex: 6 });
    http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress')).flush('x', { status: 400, statusText: 'Bad Request' });
    expect(queue.pendingCount()).toBe(0);

    svc.saveProgressImmediate(CONFIG, 0, { lives: 2, chainIndex: 7 });
    http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/progress')).flush('x', { status: 429, statusText: 'Too Many' });
    expect(svc.hasPendingProgress()).toBeTrue();
  });
});

describe('EndlessStorageService auf Zeit (1.049.0)', () => {
  let svc: EndlessStorageService;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: true } },
      ],
    });
    svc = TestBed.inject(EndlessStorageService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => { http.verify(); localStorage.clear(); });

  it('schickt das Zeitlimit mit dem Lauf; klassische Läufe mit null', () => {
    svc.recordSessionToServer({
      timestamp: 1, totalSolved: 21, maxRating: 1400, durationSeconds: 180, config: CONFIG, mistakeAtRatings: [],
      timeLimitSeconds: 180,
    }).subscribe();
    const timed = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/sessions'));
    expect(timed.request.body.timeLimitSeconds).toBe(180);
    timed.flush({ id: 1 });

    svc.recordSessionToServer({
      timestamp: 2, totalSolved: 5, maxRating: 1200, durationSeconds: 400, config: CONFIG, mistakeAtRatings: [],
    }).subscribe();
    const classic = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/sessions'));
    expect(classic.request.body.timeLimitSeconds).toBeNull();
    classic.flush({ id: 2 });
  });

  it('loadConfig klemmt das Zeitlimit (1–30 min) und setzt Vorgaben', () => {
    localStorage.setItem('rookhub_endless_config', JSON.stringify({ timed: true, timeLimitSeconds: 5000 }));
    const c = svc.loadConfig({ startElo: 700, themes: '', stockfishDepth: 16 });
    expect(c.timed).toBeTrue();
    expect(c.timeLimitSeconds).toBe(1800);
    expect(c.timedStartElo).toBe(600);
    localStorage.setItem('rookhub_endless_config', JSON.stringify({ timeLimitSeconds: 10 }));
    expect(svc.loadConfig({ startElo: 700, themes: '', stockfishDepth: 16 }).timeLimitSeconds).toBe(60);
  });

  it('Läufe auf Zeit bleiben aus der klassischen Historie (lokal und vom Server)', () => {
    localStorage.setItem('rookhub_endless_history', JSON.stringify([
      { timestamp: 1, config: CONFIG, totalSolved: 3, maxRating: 900, durationSeconds: 60, mistakeAtRatings: [] },
      { timestamp: 2, config: CONFIG, totalSolved: 20, maxRating: 1500, durationSeconds: 180, mistakeAtRatings: [], timeLimitSeconds: 180 },
    ]));
    expect(svc.loadSessionHistory().map(s => s.timestamp)).toEqual([1]);

    const res = svc.mergeServerData(CONFIG, 0, [], {
      progress: null,
      sessions: [
        { id: 1, timestamp: 5, totalSolved: 1, maxRating: 800, durationSeconds: 9, configJson: '{}', mistakeAtRatings: '' },
        { id: 2, timestamp: 6, totalSolved: 9, maxRating: 999, durationSeconds: 9, configJson: '{}', mistakeAtRatings: '', timeLimitSeconds: 300 },
      ],
    });
    expect(res.history.map(s => s.timestamp)).toEqual([5]);
  });

  it('mergeTimedBests nimmt je Zeitlimit das Maximum, sortiert nach Zeit', () => {
    const merged = mergeTimedBests(
      [{ timeLimitSeconds: 300, bestSolved: 30, bestMaxRating: 1700, runs: 2 }, { timeLimitSeconds: 180, bestSolved: 12, bestMaxRating: 1500, runs: 4 }],
      [{ timeLimitSeconds: 180, bestSolved: 20, bestMaxRating: 1300, runs: 3 }],
      null,
    );
    expect(merged).toEqual([
      { timeLimitSeconds: 180, timeIncrementSeconds: 0, bestSolved: 20, bestMaxRating: 1500, runs: 4 },
      { timeLimitSeconds: 300, timeIncrementSeconds: 0, bestSolved: 30, bestMaxRating: 1700, runs: 2 },
    ]);
    svc.saveTimedBests(merged);
    expect(svc.loadTimedBests()).toEqual(merged);
  });

  it('mergeTimedBests trennt nach Zeitgutschrift (fehlend = 0 s), sortiert nach Zeit und Gutschrift', () => {
    const merged = mergeTimedBests(
      [{ timeLimitSeconds: 180, timeIncrementSeconds: 5, bestSolved: 30, bestMaxRating: 1700, runs: 1 }],
      [{ timeLimitSeconds: 180, bestSolved: 12, bestMaxRating: 1300, runs: 2 },
       { timeLimitSeconds: 180, timeIncrementSeconds: 0, bestSolved: 14, bestMaxRating: 1200, runs: 1 }],
    );
    expect(merged).toEqual([
      { timeLimitSeconds: 180, timeIncrementSeconds: 0, bestSolved: 14, bestMaxRating: 1300, runs: 2 },
      { timeLimitSeconds: 180, timeIncrementSeconds: 5, bestSolved: 30, bestMaxRating: 1700, runs: 1 },
    ]);
    expect(findTimedBest(merged, 180, 5)?.bestSolved).toBe(30);
    expect(findTimedBest(merged, 180, undefined)?.bestSolved).toBe(14);
    expect(findTimedBest(merged, 180, 2)).toBeNull();
  });

  it('mergeTimedBests/findTimedBest trennen Bonus und Bronstein-Delay (1.092.0); ohne Gutschrift keine Trennung', () => {
    const merged = mergeTimedBests(
      [{ timeLimitSeconds: 180, timeIncrementSeconds: 5, bestSolved: 30, bestMaxRating: 1700, runs: 1 }],
      [{ timeLimitSeconds: 180, timeIncrementSeconds: 5, timeIncrementMode: 'delay', bestSolved: 18, bestMaxRating: 1400, runs: 3 },
       { timeLimitSeconds: 180, timeIncrementSeconds: 0, timeIncrementMode: 'delay', bestSolved: 9, bestMaxRating: 1000, runs: 1 }],
    );
    expect(merged).toEqual([
      { timeLimitSeconds: 180, timeIncrementSeconds: 0, bestSolved: 9, bestMaxRating: 1000, runs: 1 },
      { timeLimitSeconds: 180, timeIncrementSeconds: 5, bestSolved: 30, bestMaxRating: 1700, runs: 1 },
      { timeLimitSeconds: 180, timeIncrementSeconds: 5, timeIncrementMode: 'delay', bestSolved: 18, bestMaxRating: 1400, runs: 3 },
    ]);
    expect(findTimedBest(merged, 180, 5)?.bestSolved).toBe(30);
    expect(findTimedBest(merged, 180, 5, 'delay')?.bestSolved).toBe(18);
    expect(findTimedBest(merged, 180, 0, 'delay')?.bestSolved).toBe(9);
  });

  it('loadConfig: Zeitgutschrift fehlt → 5 s, wird auf 0–60 s geklemmt', () => {
    expect(svc.loadConfig({ startElo: 700, themes: '', stockfishDepth: 16 }).timeIncrementSeconds).toBe(5);
    localStorage.setItem('rookhub_endless_config', JSON.stringify({ timeIncrementSeconds: 99 }));
    expect(svc.loadConfig({ startElo: 700, themes: '', stockfishDepth: 16 }).timeIncrementSeconds).toBe(60);
    localStorage.setItem('rookhub_endless_config', JSON.stringify({ timeIncrementSeconds: 0 }));
    expect(svc.loadConfig({ startElo: 700, themes: '', stockfishDepth: 16 }).timeIncrementSeconds).toBe(0);
    localStorage.removeItem('rookhub_endless_config');
  });
});

describe('EndlessStorageService: entprellter Spielstand', () => {
  let svc: EndlessStorageService;
  let http: HttpTestingController;
  let queue: OfflineQueueService;
  const auth: { isLoggedIn: boolean; isImpersonating?: boolean } = { isLoggedIn: true };
  const PUT = (r: { method: string; url: string }) => r.method === 'PUT' && r.url.endsWith('/progress');
  const chain = (body: { activeGameState: string }) => JSON.parse(body.activeGameState).chainIndex;

  beforeEach(() => {
    auth.isImpersonating = false;
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: auth }],
    });
    svc = TestBed.inject(EndlessStorageService);
    http = TestBed.inject(HttpTestingController);
    queue = TestBed.inject(OfflineQueueService);
    queue.clear();
  });
  afterEach(() => { http.verify(); queue.clear(); });

  it('der zuletzt gesendete Stand ist der jüngste (Speichern nach 0 / 2,9 / 3,1 s)', fakeAsync(() => {
    svc.saveProgressToServer(CONFIG, 0, { chainIndex: 1 });
    tick(2900);
    svc.saveProgressToServer(CONFIG, 0, { chainIndex: 2 });
    tick(200);
    svc.saveProgressToServer(CONFIG, 0, { chainIndex: 3 });
    tick(10_000);
    const sent = http.match(PUT);
    expect(chain(sent.at(-1)!.request.body)).toBe(3);
    sent.forEach(r => r.flush({}));
    discardPeriodicTasks();
  }));

  it('beim Verlassen der Seite wird der wartende Stand vorgemerkt', fakeAsync(() => {
    svc.saveProgressToServer(CONFIG, 0, { chainIndex: 1 });
    http.expectOne(PUT).flush({});
    tick(1000);
    svc.saveProgressToServer(CONFIG, 0, { chainIndex: 2 });
    window.dispatchEvent(new Event('pagehide'));
    expect(svc.hasPendingProgress()).toBeTrue();
    expect(chain(JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY)!)[0].body)).toBe(2);

    // Kommt der Nutzer zurück, geht der Stand wie geplant hinaus und die Vormerkung fällt weg.
    tick(3000);
    const put = http.expectOne(PUT);
    expect(chain(put.request.body)).toBe(2);
    put.flush({});
    expect(svc.hasPendingProgress()).toBeFalse();
    window.dispatchEvent(new Event('pagehide'));
    expect(svc.hasPendingProgress()).toBeFalse();
    queue.ngOnDestroy();
  }));

  it('beim Verlassen der Seite wird auch ein Stand ohne Antwort vorgemerkt; seine Antwort räumt ihn weg', fakeAsync(() => {
    svc.saveProgressToServer(CONFIG, 0, { chainIndex: 1 });
    const put = http.expectOne(PUT);
    tick(500);
    window.dispatchEvent(new Event('pagehide'));
    expect(svc.hasPendingProgress()).toBeTrue();
    expect(chain(JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY)!)[0].body)).toBe(1);

    put.flush({});
    expect(svc.hasPendingProgress()).toBeFalse();
    window.dispatchEvent(new Event('pagehide'));
    expect(svc.hasPendingProgress()).toBeFalse();
    queue.ngOnDestroy();
  }));

  it('der Stand von vor dem Abmelden wird nicht für den Gast vorgemerkt', () => {
    svc.saveProgressToServer(CONFIG, 0, { chainIndex: 1 });
    const put = http.expectOne(PUT);
    auth.isLoggedIn = false;
    window.dispatchEvent(new Event('pagehide'));
    expect(queue.pendingCount()).toBe(0);
    auth.isLoggedIn = true;
    put.flush({});
  });

  it('unter Impersonation wird nichts vorgemerkt', fakeAsync(() => {
    svc.saveProgressToServer(CONFIG, 0, { chainIndex: 1 });
    http.expectOne(PUT).flush({});
    svc.saveProgressToServer(CONFIG, 0, { chainIndex: 2 });
    auth.isImpersonating = true;
    window.dispatchEvent(new Event('pagehide'));
    expect(queue.pendingCount()).toBe(0);
    tick(5000);
    http.expectNone(PUT);
  }));
});
