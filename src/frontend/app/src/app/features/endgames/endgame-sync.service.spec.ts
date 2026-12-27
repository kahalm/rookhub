import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { showAccountView } from '../../core/account-view';
import { authInterceptor } from '../../core/auth.interceptor';
import { AuthResponse, AuthService } from '../../core/auth.service';
import { LoginFollowUpService } from '../../core/login-follow-up.service';
import { AccountState, AccountUpload, EndgameProgress, Stored, mergeAccount, uploadOf } from './endgame-progress';
import { EndgameSync, SYNC_DELAY_MS } from './endgame-sync.service';

const URL = '/api/endgames/progress';
const user = (userId: number, more: Partial<AuthResponse> = {}): AuthResponse =>
  ({ token: `e30.e30.${userId}`, username: `u${userId}`, userId, isAdmin: userId === 1, ...more });
const key = (id: number) => `rookhub_endgames_${id}`;
const entry = (id: number): Stored => JSON.parse(localStorage.getItem(key(id)) ?? '{}');
const put = (id: number, v: Stored) => localStorage.setItem(key(id), JSON.stringify(v));

/** Verhält sich wie EndgameProgressService: je Gerät Maximum/Minimum, geänderte Einstellungen überschreiben. */
class Server {
  devices: Record<string, AccountUpload['progress']> = {};
  settings: Record<string, string> = {};
  seqs: Record<string, number> = {};

  answer(r: TestRequest): void { r.flush(this.handle(r)); }

  /** Verarbeiten, ohne zu antworten. */
  handle(r: TestRequest): AccountState {
    const b = r.request.body as AccountUpload;
    const own = this.devices[b.deviceId] ??= {};
    for (const [k, v] of Object.entries(b.progress)) {
      const o = own[k];
      own[k] = { solved: Math.max(o?.solved ?? 0, v.solved), best: o?.best == null ? v.best : v.best === null ? o.best : Math.min(o.best, v.best) };
    }
    this.settings = { ...b.initial, ...this.settings };
    const done = this.seqs[b.deviceId] ?? 0;
    for (const [k, c] of Object.entries(b.changed)) if (c.seq > done) {
      this.settings[k] = c.value;
      this.seqs[b.deviceId] = Math.max(this.seqs[b.deviceId] ?? 0, c.seq);
    }
    const others: AccountState['others'] = {};
    for (const [d, all] of Object.entries(this.devices)) if (d !== b.deviceId) for (const [k, v] of Object.entries(all)) {
      const o = others[k];
      others[k] = { solved: (o?.solved ?? 0) + v.solved, best: o?.best == null ? v.best : v.best === null ? o.best : Math.min(o.best, v.best) };
    }
    return { own, others, settings: { ...this.settings }, seq: this.seqs[b.deviceId] ?? 0, full: false };
  }
}

describe('Endspieltrainer: Abgleich mit dem Konto', () => {
  let http: HttpTestingController;
  let auth: AuthService;
  let sync: EndgameSync;

  function setup(stored?: AuthResponse) {
    if (stored) localStorage.setItem('rookhub_user', JSON.stringify(stored));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(),
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: MatDialog, useValue: {} },
        { provide: LoginFollowUpService, useValue: { loadPreferences: () => undefined, afterLogin: () => undefined } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    sync = TestBed.inject(EndgameSync);
  }
  /** Neue Seite auf demselben Gerät. */
  function reload() { TestBed.resetTestingModule(); showAccountView(null); setup(); }
  const requests = () => http.match(URL);
  const wait = (ms = SYNC_DELAY_MS) => { jasmine.clock().tick(ms); return requests(); };
  const one = (list: TestRequest[]) => { expect(list.length).toBe(1); return list[0]; };

  beforeEach(() => { showAccountView(null); localStorage.clear(); sessionStorage.clear(); jasmine.clock().install(); });
  afterEach(() => { TestBed.resetTestingModule(); jasmine.clock().uninstall(); showAccountView(null); localStorage.clear(); sessionStorage.clear(); });

  it('übernimmt den Stand von früher beim ersten Öffnen und zeigt ihn sofort, ohne auf den Server zu warten', () => {
    put(1, { hard: true, stages: { 'bishop-knight': 'w' }, themes: { queen: { solved: 3, best: 1 } } });
    setup(user(1));
    expect(sync.open().of('queen')).toEqual({ solved: 3, best: 1 });
    expect(requests()).toEqual([]);
    const r = one(wait());
    expect(r.request.method).toBe('PUT');
    expect(r.request.body.deviceId).toMatch(/^[0-9a-f-]{32,36}$/);
    expect(r.request.body).toEqual({ deviceId: entry(1).device, progress: { queen: { solved: 3, best: 1 } }, changed: {}, initial: { hard: 'on', 'bishop-knight': 'w' } });
  });

  it('zwei Geräte: Summe der Lösungen, kleinster Bestwert, auch nach beliebig vielen Abgleichen', () => {
    const server = new Server();
    put(1, { themes: { queen: { solved: 3, best: 4 } } });
    setup(user(1));
    sync.open(); server.answer(one(wait()));
    const phone = localStorage.getItem(key(1))!;

    put(1, { themes: { queen: { solved: 2, best: 1 }, rook: { solved: 1, best: null } } });   // anderes Gerät
    reload();
    const desktop = sync.open(); server.answer(one(wait()));
    expect(desktop.of('queen')).toEqual({ solved: 5, best: 1 });
    expect(desktop.recordMate('queen', 2, true)).toEqual({ saved: true, newBest: false });
    server.answer(one(wait()));
    sync.request(); server.answer(one(wait()));
    expect(desktop.of('queen')).toEqual({ solved: 6, best: 1 });

    localStorage.setItem(key(1), phone);
    reload();
    const again = sync.open(); server.answer(one(wait()));
    expect(again.of('queen')).toEqual({ solved: 6, best: 1 });
    expect(again.of('rook')).toEqual({ solved: 1, best: null });
    expect(again.recordMate('queen', 0, true).newBest).toBeTrue();
  });

  it('Einstellungen: ohne lokale Änderung gewinnt das Konto, eine nicht übertragene lokale gewinnt', () => {
    put(1, { hard: true, tip: true, stages: { strength: 'easy' } });
    setup(user(1));
    const p = sync.open();
    p.setTip(false);
    const r = one(wait());
    expect(r.request.body.changed).toEqual({ tip: { value: 'off', seq: 1 } });
    expect(r.request.body.initial).toEqual({ hard: 'on', strength: 'easy' });
    p.setChoice('strength', 'strong');   // während der Anfrage geändert
    r.flush({ own: {}, others: {}, settings: { hard: 'off', tip: 'off', strength: 'medium', 'von-morgen': 'x' }, seq: 1 });
    expect([p.hard, p.tip, p.choice('strength', ['medium', 'easy', 'strong'])]).toEqual([false, false, 'strong']);
    expect(entry(1).pending).toEqual({ strength: 2 });
    expect(entry(1).stages!['von-morgen']).toBe('x');
    expect(one(wait()).request.body.changed).toEqual({ strength: { value: 'strong', seq: 2 } });
  });

  it('verlorene Antwort: die Wiederholung überschreibt die neuere Änderung eines anderen Geräts nicht', () => {
    const server = new Server();
    setup(user(1));
    sync.open().setHard(true);
    const lost = one(wait());
    server.handle(lost);
    lost.error(new ProgressEvent('error'));
    const phone = localStorage.getItem(key(1))!;

    localStorage.removeItem(key(1));   // anderes Gerät
    reload();
    const desktop = sync.open(); server.answer(one(wait()));
    expect(desktop.hard).toBeTrue();
    desktop.setHard(false); server.answer(one(wait()));

    localStorage.setItem(key(1), phone);
    reload();
    const again = sync.open(); server.answer(one(wait()));
    expect(server.settings['hard']).toBe('off');
    expect(again.hard).toBeFalse();
    again.setHard(true); server.answer(one(wait()));
    expect(server.settings['hard']).toBe('on');
  });

  it('Tab verlassen schickt nur Offenes, sofort; die Rückkehr gleicht immer ab', () => {
    setup(user(1));
    const state = spyOnProperty(document, 'visibilityState');
    const turn = (v: DocumentVisibilityState) => { state.and.returnValue(v); document.dispatchEvent(new Event('visibilitychange')); };
    const p = sync.open();
    one(wait()).flush({ own: {}, others: {}, settings: {} });
    turn('hidden');
    expect(requests()).toEqual([]);
    turn('visible');
    one(wait()).flush({ own: {}, others: {}, settings: {} });
    p.recordMate('queen', 0, true);
    turn('hidden');
    expect(one(requests()).request.body.progress.queen.solved).toBe(1);
  });

  it('Server oder Netz weg: der Stand bleibt, die Seite versucht es wieder, und bei der Rückkehr der Verbindung sofort', () => {
    setup(user(1));
    const p = sync.open();
    expect(p.recordMate('queen', 0, true).saved).toBeTrue();
    one(wait()).flush(null, { status: 504, statusText: 'weg' });
    expect(p.of('queen').solved).toBe(1);
    expect(wait(4000)).toEqual([]);
    one(wait(1000)).error(new ProgressEvent('error'));
    window.dispatchEvent(new Event('online'));
    const r = one(wait());
    expect(r.request.body.progress).toEqual({ queen: { solved: 1, best: 0 } });
    r.flush({ own: r.request.body.progress, others: {}, settings: {} });
    window.dispatchEvent(new Event('online'));
    expect(wait(120_000)).toEqual([]);
  });

  it('eine endgültige Ablehnung wird nicht in Schleife wiederholt und verliert nichts', () => {
    setup(user(1));
    const p = sync.open();
    p.recordMate('queen', 0, true);
    one(wait()).flush(null, { status: 400, statusText: 'nein' });
    expect(wait(120_000)).toEqual([]);
    p.recordMate('queen', 0, true);
    expect(one(wait()).request.body.progress.queen.solved).toBe(2);
  });

  it('ohne Konto bleibt alles im Browser und geht auch später in kein Konto', () => {
    setup();
    const p = sync.open();
    p.recordMate('queen', 0, true);
    p.setHard(true);
    expect(wait(120_000)).toEqual([]);
    expect(entry(0)).toEqual({ hard: true, themes: { queen: { solved: 1, best: 0 } } });
    auth.adoptSession(user(2));
    expect(one(wait()).request.body.progress).toEqual({});
  });

  it('Abmelden mit offenem Stand schickt ihn mit dem Token der endenden Sitzung und behält ihn am Gerät', () => {
    setup(user(1));
    sync.open().recordMate('queen', 0, true);
    auth.logout();
    const r = one(requests());
    expect(r.request.headers.get('Authorization')).toBe('Bearer e30.e30.1');
    expect(r.request.body.progress.queen.solved).toBe(1);
    r.error(new ProgressEvent('error'));
    expect(wait(120_000)).toEqual([]);
    expect(entry(1).themes).toEqual({ queen: { solved: 1, best: 0 } });
    auth.adoptSession(user(1));
    expect(one(wait()).request.body.progress.queen.solved).toBe(1);
  });

  it('Kontowechsel am selben Gerät: Zähler, Kennung und späte Antworten bleiben beim jeweiligen Konto', () => {
    setup(user(1));
    const p = sync.open();
    p.setHard(true);
    p.recordMate('queen', 0, true);
    const late = one(wait());
    auth.adoptSession(user(2));
    expect(sync.current(p).of('queen').solved).toBe(0);
    late.flush({ own: {}, others: { queen: { solved: 9, best: 0 } }, settings: { hard: 'on' } });
    const r = one(wait());
    expect(r.request.headers.get('Authorization')).toBe('Bearer e30.e30.2');
    expect(r.request.body.progress).toEqual({});
    expect(r.request.body.changed).toEqual({});
    expect(r.request.body.deviceId).not.toBe(entry(1).device as string);
    expect(entry(1).others).toEqual({ queen: { solved: 9, best: 0 } });
    expect(entry(2).others).toBeUndefined();
  });

  it('abgelaufene Anmeldung mitten in der Übung: das Ergebnis gehört weiter dem Konto', () => {
    setup(user(1));
    const p = sync.open();
    auth.logout();
    expect(sync.current(p)).toBe(p);
    p.recordMate('queen', 0, true);
    expect(wait(120_000)).toEqual([]);
    expect(localStorage.getItem(key(0))).toBeNull();
    auth.adoptSession(user(1));
    expect(one(wait()).request.body.progress).toEqual({ queen: { solved: 1, best: 0 } });
  });

  it('angesehenes Konto: nur lesen, nichts ans Gerät, nichts an den Server', () => {
    put(1, { themes: { queen: { solved: 3, best: 1 } } });
    setup(user(1));
    expect(auth.impersonate(user(9, { impersonating: true }))).toBeTrue();
    expect(auth.isImpersonating).toBeTrue();
    const p = sync.open();
    expect(p.of('queen').solved).toBe(0);
    const r = one(wait());
    expect(r.request.method).toBe('GET');
    r.flush({ own: {}, others: { queen: { solved: 7, best: 2 } }, settings: { hard: 'on' } });
    expect(p.of('queen')).toEqual({ solved: 7, best: 2 });
    expect(p.hard).toBeTrue();
    p.setHard(false);
    expect(p.hard).withContext('für die Ansicht umgeschaltet').toBeFalse();
    expect(p.recordMate('queen', 0, true)).toEqual({ saved: false, newBest: false });
    expect(p.of('queen').solved).toBe(7);
    expect(wait(120_000)).toEqual([]);
    auth.stopImpersonation();
    expect(wait().every(x => x.request.body.progress.queen.solved === 3)).toBeTrue();
    expect(Object.keys(localStorage).filter(k => k.includes(key(9)))).toEqual([]);
    expect(entry(1).hard).toBeUndefined();
  });

  it('zweiter Tab: sein Speichern erneuert die Anzeige, seine Auswahl gilt nicht als vom Konto gekommen', () => {
    setup(user(1));
    const p = sync.open(), before = sync.revision();
    new EndgameProgress(1).setChoice('bishop-knight', 'w');
    window.dispatchEvent(new StorageEvent('storage', { key: key(1) }));
    expect(sync.revision()).toBeGreaterThan(before);
    expect(p.takeArrived()('bishop-knight')).toBeFalse();
    one(wait()).flush({ own: {}, others: {}, settings: { 'bishop-knight': 'w', hard: 'on' } });
    const arrived = p.takeArrived();
    expect([arrived('bishop-knight'), arrived('hard'), p.takeArrived()('hard')]).toEqual([false, true, false]);
  });

  it('zweiter Tab: seine Bestätigung zwischen Anfrage und Antwort gilt, die überholte Antwort stellt nichts zurück', () => {
    const server = new Server();
    server.settings['hard'] = 'off';
    setup(user(1));
    const p = sync.open(), mine = one(wait()), late = server.handle(mine);   // verarbeitet, die Antwort ist noch unterwegs
    new EndgameProgress(1).setHard(true);
    const other = uploadOf(entry(1))!;
    put(1, mergeAccount(entry(1), server.handle({ request: { body: other } } as TestRequest)));
    expect([entry(1).hard, entry(1).pending, entry(1).done]).toEqual([true, {}, 1]);
    mine.flush(late);
    expect([p.hard, entry(1).done]).toEqual([true, 1]);
    sync.request();
    expect(one(wait()).request.body.initial).toEqual({ hard: 'on' });
  });

  it('gesperrter Speicher: ohne feste Gerätekennung geht nichts hinaus', () => {
    setup(user(1));
    spyOn(Storage.prototype, 'setItem').and.throwError('QuotaExceededError');
    expect(sync.open().recordMate('queen', 0, true).saved).toBeFalse();
    expect(wait(120_000)).toEqual([]);
  });

  it('schickt nur, was der Server annimmt', () => {
    const sent = uploadOf({ device: 'd', hard: 'ja', stages: { ok: 'on', 'mit leer': 'x', lang: 'x'.repeat(65), zahl: 3 },
      themes: { queen: { solved: 2, best: 5000 }, 'a b': { solved: 1, best: 0 }, rook: { solved: 0, best: null } } })!;
    expect(sent).toEqual({ deviceId: 'd', progress: { queen: { solved: 2, best: null } }, changed: {}, initial: { ok: 'on' } });
  });

  it('kennt das Konto für dieses Gerät mehr (alter Stand zurückgespielt), gilt der höhere Zähler', () => {
    const merged = mergeAccount({ device: 'd', themes: { queen: { solved: 1, best: 3 } } },
      { own: { queen: { solved: 4, best: 5 } }, others: {}, settings: {}, seq: 0, full: false });
    expect(merged.themes).toEqual({ queen: { solved: 4, best: 3 } });
  });

  it('eine überholte Antwort stellt keine Einstellung zurück, ihre Zähler gelten', () => {
    // Tab A fragt (nichts bestätigt), Tab B ändert „Schwer“ und bekommt es bestätigt, dann erst kommt die Antwort für A.
    const now: Stored = { device: 'd', hard: true, seq: 1, done: 1, pending: {} };
    const late: AccountState = { own: { queen: { solved: 2, best: 0 } }, others: {}, settings: { hard: 'off' }, seq: 0, full: false };
    const merged = mergeAccount(now, late, 0);
    expect([merged.hard, merged.done, merged.themes]).toEqual([true, 1, { queen: { solved: 2, best: 0 } }]);
  });

  it('hat das Konto die Nummer dieses Geräts vergessen, kommen Einstellungen weiter an', () => {
    const merged = mergeAccount({ device: 'd', hard: true, seq: 4, done: 4, pending: {} }, { own: {}, others: {}, settings: { hard: 'off' }, seq: 0, full: false });
    expect(merged.hard).toBeFalse();
  });

  it('ein Schalter, den die vorige Fassung nur als Auswahl ablegte, kommt nach dem Aktualisieren an', () => {
    const merged = mergeAccount({ device: 'd', stages: { tip: 'on' } }, { own: {}, others: {}, settings: { tip: 'on' }, seq: 0, full: false });
    expect(merged.tip).toBeTrue();
    expect(merged.arrived).toEqual({ tip: 1 });
    expect(uploadOf({ device: 'd', stages: { tip: 'on' } })!.initial).toEqual({});
  });
});
