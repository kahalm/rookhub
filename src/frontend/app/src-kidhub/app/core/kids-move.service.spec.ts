import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { showAccountView } from '@rh/core/account-view';
import { AuthService } from '@rh/core/auth.service';
import { HandoffService } from '@rh/core/handoff.service';
import { SITE_LOCATION } from '@rh/shared/moved-banner/moved-notice';
import { DONE_NOTICE_MS, KidsMoveService, LOGIN_WAIT_MS, OLD_SITE_WAIT_MS } from './kids-move.service';
import { packState, toBase64Url, unpackState } from './kids-move';
import { KidsEndlessStore } from './kids-endless.store';
import { KidsProgressDto, KidsProgressStore, addProgress } from './kids-progress.store';
import { KidsStarsStore, STARS_FREE_KEY } from './kids-stars.store';
import { UNSYNCED_KEY } from './kids-progress-sync.service';

const OLD = 'https://kidhub.oberschmid.homes';
const NEW = 'https://kid.rookhub.org';
const ASK_KEY = 'rh-kids-move-ask';
const PROGRESS = 'rh-kids-progress-v1';
const jwt = () => `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))}.s`;
const user = (userId: number) => ({ token: jwt(), username: 'u' + userId, userId, isAdmin: false });
type Seams = Record<'go' | 'hop' | 'stop' | 'reload', () => void> & { origin: string };
type Bag = Record<string, string>;

/**
 * Ein Browser mit zwei Adressen: je Herkunft eigener localStorage/sessionStorage, jeder Seitenwechsel baut die App mit ihren
 * echten Diensten und Speichern neu auf. Der Server dahinter kennt Einmal-Codes und je Konto einen Spielstand.
 */
class TwoSites {
  private readonly local: Record<string, Bag> = {};
  private readonly session: Record<string, Bag> = {};
  private origin = '';
  private next: string | null = null;
  private pump: ReturnType<typeof setInterval> | undefined;
  readonly visited: string[] = [];
  readonly accounts: Record<number, KidsProgressDto> = {};
  /** Antwortet `/api/kids/progress`? */
  progressUp = true;
  /** Was der geteilte Nachweis ergibt: niemand, ein Konto, oder keine Antwort. */
  shared: number | null | 'down' = null;
  stop = jasmine.createSpy('stop');
  reload = jasmine.createSpy('reload');
  private codes: Record<string, number> = {};

  storage(origin: string): Bag { this.leave(); this.enter(); return this.local[origin] ??= {}; }

  private leave(): void {
    if (!this.origin) return;
    this.local[this.origin] = { ...localStorage };
    this.session[this.origin] = { ...sessionStorage };
  }
  private enter(): void {
    localStorage.clear();
    sessionStorage.clear();
    for (const [k, v] of Object.entries(this.local[this.origin] ?? {})) localStorage.setItem(k, v);
    for (const [k, v] of Object.entries(this.session[this.origin] ?? {})) sessionStorage.setItem(k, v);
  }

  /** Eine Seite oeffnen (ohne ihren Sprung weiterzuverfolgen). */
  open(url: string): KidsMoveService {
    clearInterval(this.pump);
    TestBed.resetTestingModule();                // die alte Seite ist weg
    showAccountView(null);
    this.leave();
    const u = new URL(url);
    this.origin = u.origin;
    this.visited.push(url);
    this.enter();
    history.replaceState({}, '', u.pathname + u.search + u.hash);
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
      { provide: SITE_LOCATION, useValue: { origin: u.origin, search: u.search } }] });
    this.next = null;
    const jump = (to: string) => { this.next ??= to; };
    const handoff = TestBed.inject(HandoffService);
    const move = TestBed.inject(KidsMoveService);
    spyOnProperty(handoff as unknown as Seams, 'origin', 'get').and.returnValue(u.origin);
    for (const svc of [handoff, move] as unknown as Seams[]) {
      spyOn(svc, 'go').and.callFake(jump as () => void);
      spyOn(svc, 'hop').and.callFake(jump as () => void);
    }
    (move as unknown as Seams).stop = this.stop;
    (move as unknown as Seams).reload = this.reload;
    spyOnProperty(handoff, 'movedUrl', 'get').and.returnValue(u.origin === OLD ? NEW : null);
    const http = TestBed.inject(HttpTestingController);
    this.pump = setInterval(() => http.match(r => r.url.startsWith('/api/')).forEach(r => {
      const auth = TestBed.inject(AuthService).currentUser?.userId ?? null;
      const url = r.request.url;
      if (r.cancelled) return;
      if (url === '/api/kids/progress') {
        if (!this.progressUp) { r.flush('weg', { status: 503, statusText: 'weg' }); return; }
        const body = r.request.body as KidsProgressDto;
        const own = this.accounts[auth!] ?? { levels: [], courses: [] };
        this.accounts[auth!] = { ...addProgress(own, body), endless: body.endless, stars: { done: [...new Set([...own.stars?.done ?? [], ...body.stars!.done])], unlocked: [] } };
        r.flush(this.accounts[auth!]);
      } else if (url === '/api/auth/handoff') {
        const code = 'c' + Object.keys(this.codes).length;
        this.codes[code] = auth!;
        r.flush({ code });
      } else if (url === HandoffService.ExchangeUrl) {
        const id = this.codes[(r.request.body as { code: string }).code];
        if (id) r.flush(user(id)); else r.flush('alt', { status: 400, statusText: 'alt' });
      } else if (url === HandoffService.SharedSessionUrl) {
        if (this.shared === 'down') r.flush('weg', { status: 503, statusText: 'weg' });
        else if (this.shared) r.flush(user(this.shared));
        else r.flush(null, { status: 204, statusText: 'No Content' });
      }
      else r.flush({});
    }), 2);
    move.start();
    return move;
  }

  async idle(ms = 60): Promise<void> { await new Promise(r => setTimeout(r, ms)); }

  async jumped(ms = 1500): Promise<string | null> {
    for (let i = 0; i < ms / 5 && !this.next; i++) await this.idle(5);
    const to = this.next;
    this.next = null;
    return to;
  }

  /** Oeffnen und allen Spruengen folgen, bis eine Seite stehen bleibt. */
  async follow(url: string): Promise<KidsMoveService> {
    for (let n = 0; n < 8; n++) {
      const move = this.open(url);
      // Seiten, von denen es weitergeht, duerfen auf einer ausgelasteten Maschine laenger brauchen.
      const to = await this.jumped(/[?&#](?:kp=1|kp-ask=|hs=|hto=)/.test(url) ? 2000 : 300);
      // Mitgebrachtes wird erst entpackt und das Konto geprueft — auf einer ausgelasteten Maschine dauert das laenger.
      for (let i = 0; !to && url.includes('.s.') && !move.notice() && i < 60; i++) await this.idle(20);
      if (!to) return move;
      url = to;
    }
    throw new Error('Kreislauf: ' + this.visited.join(' → '));
  }

  /** Auf der alten Adresse spielen und dann den Knopf des Umzugshinweises druecken. */
  async switchFrom(path = '/levels'): Promise<KidsMoveService> {
    const move = this.open(OLD + path);
    await this.idle();
    void TestBed.inject(HandoffService).jumpToNewAddress(path, { prepare: move.prepare, surface: 'kidhub' });
    return this.follow((await this.jumped(5000))!);
  }

  close(): void { clearInterval(this.pump); }
}

describe('KidsMoveService: Spielstand von kidhub.oberschmid.homes nach kid.rookhub.org', () => {
  let b: TwoSites;
  const start = location.pathname + location.search + location.hash;
  const progress = () => TestBed.inject(KidsProgressStore);
  const at = () => location.pathname + location.search + location.hash;
  const hops = () => b.visited.map(u => new URL(u));

  beforeEach(() => { b = new TwoSites(); });
  afterEach(() => {
    b.close();
    TestBed.resetTestingModule();
    showAccountView(null);                       // sonst schriebe der naechste Test in den Bereich der Ansicht
    history.replaceState({}, '', start);
    localStorage.clear();
    sessionStorage.clear();
  });

  const T = 1_700_000_000_000;
  const played = (owner: number | null = null): Bag => ({
    [PROGRESS]: JSON.stringify({
      levels: { 1: { stars: 3, runIndex: 0, runMistakes: 0, runAt: T }, 2: { stars: 1, runIndex: 4, runMistakes: 1, runAt: T } },
      courses: { 7: { solved: [71, 72], solvedAt: { 71: T, 72: T + 5 }, resetAt: T - 50 } }, owner,
    }),
    'rh-kids-endless-v1': JSON.stringify({ runs: [{ at: T, solved: 9, maxRating: 900, firstMistakeRating: 950 }], best: 17 }),
    'rh-kids-stars-v1': JSON.stringify({ done: [1, 2], unlocked: [9] }),
    [STARS_FREE_KEY]: JSON.stringify({ piece: 'Q', count: 6 }),
  });
  const put = (origin: string, bag: Bag) => Object.assign(b.storage(origin), bag);
  const all = () => ({ ...TestBed.inject(KidsProgressStore).toDto(), endless: TestBed.inject(KidsEndlessStore).toDto(), stars: TestBed.inject(KidsStarsStore).toDto() });

  it('ohne Konto: alles kommt mit, auf dieselbe Seite, im Anker und nie in der Abfrage; die alte Adresse behaelt alles', async () => {
    put(OLD, played());
    const move = await b.switchFrom('/levels?x=1#a');

    expect(hops().map(u => u.origin + u.pathname + u.search)).toEqual([
      OLD + '/levels?x=1', NEW + '/levels?x=1&kp=1', OLD + '/', NEW + '/']);
    expect(move.notice()).toBe('done');
    expect(at()).toBe('/levels?x=1#a');
    expect(progress().level(1).stars).toBe(3);
    expect(progress().level(2)).toEqual(jasmine.objectContaining({ stars: 1, runIndex: 4, runMistakes: 1 }));
    expect(progress().course(7).solved).toEqual([71, 72]);
    expect(progress().owner()).toBeNull();
    expect(TestBed.inject(KidsEndlessStore).best()).toBe(17);
    expect(TestBed.inject(KidsStarsStore).toDto()).toEqual({ done: [1, 2], unlocked: [9] });
    expect(localStorage.getItem(STARS_FREE_KEY)).toBe('{"piece":"Q","count":6}');
    expect(JSON.parse(localStorage.getItem(PROGRESS)!).levels[1].stars).withContext('gespeichert').toBe(3);
    expect(sessionStorage.getItem(ASK_KEY)).withContext('Zufallswert verbraucht').toBeNull();
    expect(b.storage(OLD)).toEqual(jasmine.objectContaining(played()));
  });

  it('was auf der neuen Seite gespielt wurde, bleibt — und jede Wiederholung ergibt dasselbe', async () => {
    put(OLD, played());
    put(NEW, {
      [PROGRESS]: JSON.stringify({
        levels: { 1: { stars: 1, runIndex: 0, runMistakes: 0, runAt: 5 }, 2: { stars: 2, runIndex: 6, runMistakes: 0, runAt: 5 }, 3: { stars: 2, runIndex: 1, runMistakes: 0, runAt: 5 } },
        courses: { 7: { solved: [73], solvedAt: { 73: 5 } } },   // aelter als das „Von vorn" der alten Seite
      }),
      'rh-kids-endless-v1': JSON.stringify({ runs: [{ at: 5, solved: 30, maxRating: 900, firstMistakeRating: null }], best: 30 }),
      'rh-kids-stars-v1': JSON.stringify({ done: [1, 4] }),
      [STARS_FREE_KEY]: JSON.stringify({ piece: 'N', count: 4 }),
    });
    await b.switchFrom();
    const first = all();
    expect(progress().level(1).stars).toBe(3);
    expect(progress().level(2)).toEqual(jasmine.objectContaining({ stars: 2, runIndex: 6 }));
    expect(progress().level(3).stars).toBe(2);
    expect(progress().course(7).solved).toEqual([71, 72, 73]);
    expect(first.endless.runs.length).toBe(2);
    expect(first.endless.best).toBe(30);
    expect(first.stars.done).toEqual([1, 2, 4]);
    expect(localStorage.getItem(STARS_FREE_KEY)).toContain('N');

    await b.switchFrom();
    await b.switchFrom();
    expect(all()).toEqual(first);

    progress().resetCourse(7);                   // hier „von vorn": die alte Seite bringt die Linien nicht zurueck
    await b.switchFrom();
    expect(progress().course(7).solved).toEqual([]);
  });

  it('mit Konto: der Stand geht nicht mit, er kommt aus dem Konto; Ungesichertes geht vorher hinauf', async () => {
    put(OLD, { ...played(5), rookhub_user: JSON.stringify(user(5)) });
    const move = await b.switchFrom();
    expect(b.accounts[5].levels.length).toBe(2);
    // Nur die Anmeldung wird geholt (hs → hto/hc → h), nach den Sternen fragt niemand mehr.
    expect(b.visited.length).toBe(4);
    expect(b.visited.some(u => /[?&#]kp/.test(u))).toBeFalse();
    expect(TestBed.inject(AuthService).currentUser?.userId).toBe(5);
    expect(progress().level(1).stars).toBe(3);
    expect(progress().owner()).toBe(5);
    expect(move.notice()).toBeNull();
    expect(at()).toBe('/levels');
  });

  it('mit Konto, aber das Hochschicken scheitert: erst Anmeldung, dann die Auskunft — der Stand bleibt auf der alten Adresse', async () => {
    put(OLD, { ...played(5), rookhub_user: JSON.stringify(user(5)) });
    b.progressUp = false;
    const move = await b.switchFrom();
    const marks = b.visited.map(u => ['hs=', 'hto=', '?h=', '#kp-ask=', '#kp='].filter(p => u.includes(p)).join());
    expect(marks).toEqual(['', 'hs=', 'hto=', '?h=', '#kp-ask=', '#kp=']);
    expect(b.visited.at(-1)).toMatch(/#kp=[\w-]{43}\.u$/);
    expect(move.notice()).toBe('unsynced');
    expect(TestBed.inject(AuthService).currentUser?.userId).toBe(5);
    expect(progress().totalStars()).toBe(0);
    expect(JSON.parse(b.storage(OLD)[PROGRESS]).levels[1].stars).toBe(3);
  });

  it('der Stand gehoert einem Konto, das hier nicht mehr angemeldet ist: nichts geht mit, die Meldung sagt es', async () => {
    put(OLD, played(5));
    const move = await b.switchFrom();
    expect(b.visited.at(-1)).toMatch(/\.a$/);
    expect(move.notice()).toBe('account');
    expect(progress().totalStars()).toBe(0);
  });

  it('geparkte Staende anderer Konten gehen nie mit und bleiben auf der alten Adresse', async () => {
    const parked = JSON.stringify({ 8: [{ levels: [{ level: 30, stars: 3, runIndex: 0, runMistakes: 0, runAt: 1 }], courses: [] }] });
    put(OLD, { ...played(), [UNSYNCED_KEY]: parked });
    await b.switchFrom();
    const sent = await unpackState(b.visited.at(-1)!.split('.').at(-1)!);
    expect(sent!.progress.levels.map(l => l.level)).toEqual([1, 2]);
    expect(progress().level(30).stars).toBe(0);
    expect(localStorage.getItem(UNSYNCED_KEY)).toBeNull();
    expect(b.storage(OLD)[UNSYNCED_KEY]).toBe(parked);
  });

  it('drueben angemeldet: erst fragen, bei Nein nichts, bei Ja uebernimmt dieses Konto', async () => {
    put(OLD, played());
    put(NEW, { rookhub_user: JSON.stringify(user(6)) });
    let move = await b.switchFrom();
    expect(move.notice()).toBe('whose');
    expect(move.name()).toBe('u6');
    expect(progress().totalStars()).toBe(0);
    await move.reply(false);
    expect(move.notice()).toBeNull();
    expect(progress().totalStars()).toBe(0);
    expect(b.accounts[6]?.levels ?? []).toEqual([]);

    move = await b.switchFrom();
    await move.reply(true);
    expect(move.notice()).toBe('done');
    for (let i = 0; i < 150 && !b.accounts[6]?.levels.length; i++) await b.idle(20);     // gebuendelt hinauf
    expect(progress().owner()).toBe(6);
    expect(b.accounts[6].levels.map(l => l.stars)).toEqual([3, 1]);
  });

  it('waehrend der Frage wechselt das Konto: neu fragen', async () => {
    put(OLD, played());
    put(NEW, { rookhub_user: JSON.stringify(user(6)) });
    const move = await b.switchFrom();
    expect(move.notice()).toBe('whose');
    TestBed.inject(AuthService).adoptSession(user(7));
    await move.reply(true);
    expect(move.notice()).toBe('whose');
    expect(move.name()).toBe('u7');
    expect(progress().totalStars()).toBe(0);
  });

  it('uebernommene Anmeldung, die es nicht mehr gibt: nichts geht in ihr Konto, die Sterne liegen ohne Konto hier', async () => {
    put(OLD, played());
    put(NEW, { rookhub_user: JSON.stringify({ ...user(5), adopted: true }) });
    await b.switchFrom();
    await b.idle();
    expect(TestBed.inject(AuthService).isLoggedIn).toBeFalse();
    expect(b.accounts[5]?.levels ?? []).toEqual([]);
    expect(progress().level(1).stars).toBe(3);
    expect(progress().owner()).toBeNull();
  });

  it('uebernommene Anmeldung ohne Antwort: nichts uebernehmen, Meldung', async () => {
    b.shared = 'down';
    put(OLD, played());
    put(NEW, { rookhub_user: JSON.stringify({ ...user(5), adopted: true }) });
    const move = await b.switchFrom();
    expect(move.notice()).toBe('failed');
    expect(b.accounts[5]?.levels ?? []).toEqual([]);
    expect(progress().totalStars()).toBe(0);
  });

  it('dieselben Sterne stecken hier schon in einem Konto: das naechste Kind wird gefragt', async () => {
    put(OLD, played());
    await b.switchFrom();
    TestBed.inject(AuthService).adoptSession(user(5));
    await b.idle();
    expect(b.accounts[5].levels.length).toBe(2);
    TestBed.inject(AuthService).logout();
    await b.idle();

    let move = await b.switchFrom();                // ohne Konto
    expect(move.notice()).toBe('again');
    await move.reply(false);
    expect(progress().totalStars()).toBe(0);

    move = await b.switchFrom();
    await move.reply(true);
    expect(progress().level(1).stars).toBe(3);

    TestBed.inject(AuthService).adoptSession(user(5));          // angemeldet fragt es immer, mit Namen
    move = await b.switchFrom();
    expect(move.notice()).toBe('whose');
  });

  it('zurueck auf der alten Adresse angemeldet: schon mitgegangene Sterne nur nach Rueckfrage', async () => {
    put(OLD, played());
    await b.switchFrom();
    const move = b.open(OLD + '/levels');
    TestBed.inject(AuthService).adoptSession(user(8));
    await b.idle();
    expect(move.notice()).toBe('whose');
    expect(move.name()).toBe('u8');
    expect(b.accounts[8]?.levels ?? []).toEqual([]);
    await move.reply(true);
    expect(move.notice()).toBeNull();
    expect(progress().level(1).stars).toBe(3);
  });

  it('nur geparkte Staende auf der alten Adresse: die neue Seite sagt, dass dort noch Sterne warten', async () => {
    const parked = JSON.stringify({ 8: [{ levels: [{ level: 30, stars: 3, runIndex: 0, runMistakes: 0, runAt: 1 }], courses: [] }] });
    put(OLD, { [UNSYNCED_KEY]: parked });
    const move = await b.switchFrom();
    expect(b.visited.at(-1)).toMatch(/\.w$/);
    expect(move.notice()).toBe('waiting');
    expect(progress().totalStars()).toBe(0);
  });

  it('spielt das Kind schon, reisst die Frage es nicht aus dem Spiel: Meldung statt Sprung', async () => {
    for (const path of ['/endless', '/levels/3', '/courses/7']) {
      const move = b.open(NEW + path + '?kp=1');
      expect(await b.jumped(80)).withContext(path).toBeNull();
      expect(move.notice()).toBe('failed');
    }
  });

  it('drueben ein anderes Konto als auf der alten Seite: nichts wird vermischt', async () => {
    b.progressUp = false;                        // damit ueberhaupt gefragt wird
    put(OLD, { ...played(5), rookhub_user: JSON.stringify(user(5)) });
    put(NEW, { rookhub_user: JSON.stringify(user(6)) });
    await b.switchFrom();
    expect(TestBed.inject(AuthService).currentUser?.userId).toBe(6);
    expect(progress().totalStars()).toBe(0);

    put(OLD, played(5));                         // dort inzwischen abgemeldet, der Stand gehoert weiter Konto 5
    delete b.storage(OLD)['rookhub_user'];
    const move = await b.switchFrom();
    expect(progress().totalStars()).toBe(0);
    expect(move.notice()).toBeNull();
  });

  it('der Stand auf der neuen Seite gehoert einem nicht angemeldeten Konto: nichts vermischt', async () => {
    put(OLD, played());
    put(NEW, { [PROGRESS]: JSON.stringify({ levels: { 9: { stars: 2, runIndex: 0, runMistakes: 0, runAt: 1 } }, courses: {}, owner: 6 }) });
    const move = await b.switchFrom();
    expect(move.notice()).toBe('account');
    expect(all().levels.map(l => l.level)).toEqual([9]);
  });

  it('leerer Stand: kein Umweg ueber die alte Seite', async () => {
    await b.switchFrom();
    expect(b.visited).toEqual([OLD + '/levels', NEW + '/levels']);
  });

  describe('untergeschoben oder abgebrochen', () => {
    const forged = async () => (await packState({
      progress: { levels: [{ level: 1, stars: 3, runIndex: 0, runMistakes: 0, runAt: 1 }], courses: [] }, free: null }))!;
    const ask = (over: object = {}) => ({ [ASK_KEY]: JSON.stringify({ nonce: 'n'.repeat(43), path: '/stars', at: Date.now(), ...over }) });
    function asked(over: object = {}): void {
      b.open(NEW + '/');
      for (const [k, v] of Object.entries(ask(over))) sessionStorage.setItem(k, v);
    }

    it('ein Anker ohne Frage wird verworfen und aus der Adresse geraeumt', async () => {
      const move = await b.follow(`${NEW}/levels?x=1#kp=${'n'.repeat(43)}.s.${await forged()}`);
      expect(at()).toBe('/levels?x=1');
      expect(progress().totalStars()).toBe(0);
      expect(move.notice()).toBeNull();
      expect(b.visited.length).toBe(1);
    });

    it('falscher oder abgelaufener Zufallswert: nichts uebernommen, die Frage ist verbraucht', async () => {
      asked();
      const packed = await forged();
      let move = await b.follow(`${NEW}/#kp=${'m'.repeat(43)}.s.${packed}`);
      expect(progress().totalStars()).toBe(0);
      expect(move.notice()).toBe('failed');
      await b.follow(`${NEW}/#kp=${'n'.repeat(43)}.s.${packed}`);
      expect(progress().totalStars()).withContext('zweiter Versuch').toBe(0);

      for (const old of [Date.now() - 3 * 60_000, Date.now() + 60_000, 'x']) {
        asked({ at: old });
        move = await b.follow(`${NEW}/#kp=${'n'.repeat(43)}.s.${packed}`);
        expect(progress().totalStars()).withContext(String(old)).toBe(0);
        expect(move.notice()).toBe('failed');
      }
      asked();
      move = await b.follow(`${NEW}/#kp=${'n'.repeat(43)}.s.${packed}`);
      expect(progress().totalStars()).withContext('Gegenprobe').toBe(3);
      expect(at()).toBe('/stars');
    });

    it('passender Zufallswert, kaputter Inhalt: nichts uebernommen, Meldung', async () => {
      for (const rest of ['s.', 's.dAAAA', 's', 'x', '', 's.p' + toBase64Url(new TextEncoder().encode('[1]'))]) {
        asked();
        const move = await b.follow(`${NEW}/#kp=${'n'.repeat(43)}.${rest}`);
        expect(move.notice()).withContext(rest).toBe('failed');
        expect(progress().totalStars()).toBe(0);
      }
    });

    it('eine gemerkte Seite ausserhalb der eigenen Adresse wird nicht hergestellt', async () => {
      for (const path of ['//evil.example/x', 'https://evil.example/', 7]) {
        asked({ path });
        await b.follow(`${NEW}/#kp=${'n'.repeat(43)}.n`);
        expect(at()).withContext(String(path)).toBe('/');
      }
    });

    it('die alte Seite antwortet nur der festen neuen Adresse, nur auf eine wohlgeformte Frage und nur als alte Seite', async () => {
      put(OLD, played());
      b.open(`${OLD}/#kp-ask=${'n'.repeat(43)}`);
      expect(await b.jumped()).toMatch(/^https:\/\/kid\.rookhub\.org\/#kp=n{43}\.s\.d/);
      for (const url of [`${OLD}/#kp-ask=https://evil.example`, `${OLD}/#kp-ask=`, `${OLD}/?kp=1`, `${OLD}/#kp=${'n'.repeat(43)}.s.x`]) {
        b.open(url);
        expect(await b.jumped(60)).withContext(url).toBeNull();
        expect(at()).toBe('/');
      }
      for (const origin of [NEW, 'https://kidhub-dev.oberschmid.homes', 'http://localhost:4200']) {
        put(origin, played());
        b.open(`${origin}/#kp-ask=${'n'.repeat(43)}`);
        expect(await b.jumped(60)).withContext(origin).toBeNull();
      }
    });

    it('der Merker holt nur auf der neuen Adresse; sonst verschwindet er einfach', async () => {
      b.open('https://kidhub-dev.oberschmid.homes/levels?kp=1');
      expect(await b.jumped(60)).toBeNull();
      expect(at()).toBe('/levels');
    });

    it('die alte Seite antwortet nicht: hierbleiben, Meldung, „Nochmal" fragt neu', async () => {
      const move = b.open(NEW + '/levels?kp=1');
      const url = await b.jumped();
      expect(url).toMatch(/#kp-ask=/);
      expect(at()).toBe('/levels');
      jasmine.clock().install();
      try {
        move.retry();
        jasmine.clock().tick(OLD_SITE_WAIT_MS);
        expect(b.stop).toHaveBeenCalled();
        expect(move.notice()).toBe('failed');
        expect(sessionStorage.getItem(ASK_KEY)).toBeNull();
        move.retry();
        expect(move.notice()).toBeNull();
      } finally { jasmine.clock().uninstall(); }
      const again = await b.jumped();
      expect(again).toMatch(/#kp-ask=[\w-]{43}$/);
      expect(again).not.toBe(url);
    });

    it('Zurueck von der Fehlerseite: normale Seite mit Meldung, ohne neuen Sprung; aus dem Browser-Cache wird neu geladen', async () => {
      const move = b.open(NEW + '/levels?kp=1');
      await b.jumped();
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
      expect(b.reload).not.toHaveBeenCalled();
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      expect(b.reload).toHaveBeenCalledTimes(1);
      expect(move.notice()).toBeNull();

      const back = await b.follow(NEW + '/levels');
      expect(back.notice()).toBe('failed');
      expect(b.visited.length).toBe(2);
      expect((await b.follow(NEW + '/levels')).notice()).withContext('nur einmal').toBeNull();
    });

    it('gefragt wird erst nach dem Laden — vorher ersetzte der Sprung diese Seite im Verlauf', async () => {
      spyOnProperty(document, 'readyState', 'get').and.returnValue('interactive');
      b.open(NEW + '/levels?kp=1');
      expect(await b.jumped(60)).toBeNull();
      window.dispatchEvent(new Event('load'));
      expect(await b.jumped()).toMatch(/#kp-ask=/);
    });

    it('zu viel fuer die Adresse: verstaendliche Meldung statt stillem Verlust', async () => {
      const ids = Array.from({ length: 9000 }, (_, i) => 1_000_000 + i * 7);
      const courses = Object.fromEntries(Array.from({ length: 12 }, (_, c) => [c + 1, { solved: ids }]));
      put(OLD, { [PROGRESS]: JSON.stringify({ levels: {}, courses }) });
      const saved = window.CompressionStream;
      (window as { CompressionStream?: unknown }).CompressionStream = undefined;
      try {
        expect((await b.switchFrom()).notice()).toBe('tooBig');
        expect(b.visited.at(-1)!.length).toBeLessThan(200);
      } finally { window.CompressionStream = saved; }
    });
  });

  describe('Speicher gesperrt', () => {
    const real = Storage.prototype.setItem;
    const lock = (...keys: string[]) => spyOn(Storage.prototype, 'setItem').and.callFake(function (this: Storage, k: string, v: string) {
      if (keys.includes(k)) throw new DOMException('voll', 'QuotaExceededError');
      real.call(this, k, v);
    });

    it('kein sessionStorage: gar nicht erst fragen, Seite nutzbar', async () => {
      lock(ASK_KEY);
      const move = b.open(NEW + '/levels?kp=1');
      expect(await b.jumped(60)).toBeNull();
      expect(move.notice()).toBe('failed');
      expect(at()).toBe('/levels');
    });

    it('localStorage nimmt den Stand nicht an: nicht „mitgekommen" behaupten', async () => {
      put(OLD, played());
      b.open(NEW + '/levels?kp=1');
      const question = (await b.jumped())!;
      b.open(question);
      const answer = (await b.jumped())!;
      lock(PROGRESS);
      expect((await b.follow(answer)).notice()).toBe('failed');
    });
  });

  it('die Anmeldung haengt: nach der Wartezeit Meldung statt Sprung; ist sie gerade zur alten Seite unterwegs, gar nichts', async () => {
    const move = b.open(NEW + '/');
    const handoff = TestBed.inject(HandoffService);
    const incoming = spyOn(handoff, 'consumeIncoming');
    jasmine.clock().install();
    try {
      incoming.and.returnValue(new Promise(() => undefined));
      history.replaceState({}, '', '/?kp=1');
      move.start();
      jasmine.clock().tick(LOGIN_WAIT_MS);
    } finally { jasmine.clock().uninstall(); }
    await b.idle();
    expect(move.notice()).toBe('failed');
    expect(await b.jumped(30)).toBeNull();

    move.dismiss();
    incoming.and.callFake(() => { handoff.leaving = true; return Promise.resolve(false); });
    history.replaceState({}, '', '/?kp=1');
    move.start();
    expect(await b.jumped(60)).toBeNull();
    expect(move.notice()).toBeNull();
  });

  it('waehrend „Als Nutzer ansehen" wird nichts geholt und nichts angenommen', async () => {
    put(NEW, { rookhub_user: JSON.stringify({ ...user(6), impersonating: true }) });
    const move = b.open(NEW + '/levels?kp=1');
    expect(TestBed.inject(AuthService).currentUser?.impersonating).toBeTrue();
    expect(await b.jumped(60)).toBeNull();
    expect(at()).toBe('/levels');

    const packed = await packState({ progress: { levels: [{ level: 1, stars: 3, runIndex: 0, runMistakes: 0, runAt: 1 }], courses: [] }, free: null });
    sessionStorage.setItem(ASK_KEY, JSON.stringify({ nonce: 'n'.repeat(43), path: '/stars', at: Date.now() }));
    history.replaceState({}, '', `/#kp=${'n'.repeat(43)}.s.${packed}`);
    move.start();                                // dieselbe Seite: der Speicher einer Ansicht hat eigene Schluessel
    await b.idle();
    expect(at()).toBe('/stars');
    expect(progress().totalStars()).toBe(0);
  });

  it('die Erfolgsmeldung geht von selbst', async () => {
    put(OLD, played());
    b.open(NEW + '/?kp=1');
    b.open((await b.jumped())!);
    const answer = (await b.jumped())!;
    const timers = spyOn(window, 'setTimeout').and.callThrough();
    const move = await b.follow(answer);
    expect(move.notice()).toBe('done');
    const hide = timers.calls.allArgs().find(a => a[1] === DONE_NOTICE_MS);
    (hide![0] as () => void)();
    expect(move.notice()).toBeNull();
  });
});
