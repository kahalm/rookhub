import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { BehaviorSubject } from 'rxjs';
import { AuthResponse, AuthService } from '@rh/core/auth.service';
import { KidsProgressSync, SYNC_DEBOUNCE_MS, UNSYNCED_KEY } from './kids-progress-sync.service';
import { KidsProgressDto, KidsProgressStore } from './kids-progress.store';
import { KidsEndlessStore } from './kids-endless.store';
import { KidsStarsStore } from './kids-stars.store';
import { EndlessRun } from './kids-endless';
import { flushBeforeLogout } from '@rh/core/logout-flush';

describe('KidsProgressSync', () => {
  const KEY = 'rh-kids-progress-v1';
  const clearStorage = () => {
    for (const k of [KEY, 'rh-kids-endless-v1', 'rh-kids-stars-v1', UNSYNCED_KEY, 'rh-kids-held-v1', 'rh-kids-handed-v1']) localStorage.removeItem(k);
  };
  const lena: AuthResponse = { token: 'e30.e30.x', username: 'lena', userId: 7, isAdmin: false };
  const tom: AuthResponse = { token: 'e30.e30.y', username: 'tom', userId: 8, isAdmin: false };
  const empty: KidsProgressDto = { levels: [], courses: [] };

  // Der Dienst liest nur `currentUser$` — die echte Anmeldung laedt Einstellungen per dynamischem Import,
  // und der laeuft unter fakeAsync in einen Chunk-Timeout.
  let user: BehaviorSubject<AuthResponse | null>;

  beforeEach(() => {
    clearStorage();
    user = new BehaviorSubject<AuthResponse | null>(null);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: { currentUser$: user } }],
    });
  });
  afterEach(clearStorage);

  const http = () => TestBed.inject(HttpTestingController);
  const progressCalls = () => http().match(r => r.url === '/api/kids/progress');
  function start() {
    const sync = TestBed.inject(KidsProgressSync);
    TestBed.tick();
    return sync;
  }

  it('ohne Anmeldung fragt es nie', fakeAsync(() => {
    start();
    TestBed.inject(KidsProgressStore).completeRun(1);
    TestBed.tick();
    tick(SYNC_DEBOUNCE_MS * 2);
    expect(progressCalls().length).toBe(0);
  }));

  it('beim Anmelden geht der Stand ohne Konto hinauf, zurueck kommt der gemeinsame', fakeAsync(() => {
    const store = TestBed.inject(KidsProgressStore);
    store.completeRun(1);                                 // ohne Konto gespielt
    const sync = start();

    user.next(lena);
    const [req] = progressCalls();
    expect(req.request.method).toBe('PUT');
    expect(req.request.body.levels[0]).toEqual(jasmine.objectContaining({ level: 1, stars: 3 }));
    req.flush({ levels: [{ level: 1, stars: 3, runIndex: 0, runMistakes: 0, runAt: 1 }, { level: 2, stars: 2, runIndex: 0, runMistakes: 0, runAt: 1 }], courses: [] });

    expect(store.level(2).stars).toBe(2);                 // vom anderen Geraet
    expect(store.owner()).toBe(7);
    expect(sync.state()).toBe('saved');
  }));

  it('schon auf die neue Adresse mitgegangen: das Konto bekommt ihn erst nach Ja, Nein und Abmelden geben ihn zurueck', fakeAsync(() => {
    const store = TestBed.inject(KidsProgressStore);
    store.completeRun(1);
    const sync = start();
    sync.markHanded();

    user.next(lena);
    const [req] = progressCalls();
    expect(req.request.body.levels).toEqual([]);
    req.flush(empty);
    expect(sync.held()).toBeTrue();
    sync.answerHeld(false);
    expect(sync.held()).toBeFalse();
    expect(store.totalStars()).toBe(0);

    user.next(null);                                      // wieder ohne Konto: die Sterne sind noch da
    expect(store.level(1).stars).toBe(3);
    expect(store.owner()).toBeNull();

    user.next(tom);
    progressCalls().forEach(r => r.flush(empty));
    expect(sync.held()).toBeTrue();
    sync.answerHeld(true);
    expect(store.level(1).stars).toBe(3);
    expect(store.owner()).toBe(8);
    expect(localStorage.getItem('rh-kids-held-v1')).toBeNull();
    tick(SYNC_DEBOUNCE_MS * 2);
    progressCalls().forEach(r => r.flush(empty));
  }));

  it('nimmt der Speicher das Beiseitegelegte nicht an, bleibt es beim Uebernehmen — nichts geht verloren', fakeAsync(() => {
    const store = TestBed.inject(KidsProgressStore);
    store.completeRun(1);
    const sync = start();
    sync.markHanded();
    const real = Storage.prototype.setItem;
    spyOn(Storage.prototype, 'setItem').and.callFake(function (this: Storage, k: string, v: string) {
      if (k === 'rh-kids-held-v1') throw new DOMException('voll', 'QuotaExceededError');
      real.call(this, k, v);
    });
    user.next(lena);
    expect(progressCalls()[0].request.body.levels.length).toBe(1);
    expect(sync.held()).toBeFalse();
  }));

  it('Endlos-Läufe und Sternenjagd gehen ins Konto und kommen nach dem Abmelden zurück (1.020.0)', fakeAsync(() => {
    const endless = TestBed.inject(KidsEndlessStore);
    const stars = TestBed.inject(KidsStarsStore);
    endless.record({ at: 100, solved: 6, maxRating: 900, firstMistakeRating: 950 });
    stars.complete(1);
    start();
    user.next(lena);
    const [req] = progressCalls();
    expect(req.request.body.endless.runs.length).toBe(1);
    expect(req.request.body.stars.done).toEqual([1]);
    req.flush({ ...empty, endless: { runs: [{ at: 50, solved: 9, maxRating: 1000, firstMistakeRating: null },
      { at: 100, solved: 6, maxRating: 900, firstMistakeRating: 950 }], best: 9 }, stars: { done: [1, 2], unlocked: [] } });
    expect(endless.runs().length).toBe(2);
    expect(endless.best()).toBe(9);
    expect(stars.isDone(2)).toBeTrue();
    // Abmelden räumt das Tablet …
    user.next(null);
    expect(endless.runs().length).toBe(0);
    expect(stars.isDone(1)).toBeFalse();
    // … wieder anmelden: aus dem Konto zurück.
    user.next(lena);
    progressCalls()[0].flush({ ...empty, endless: { runs: [{ at: 50, solved: 9, maxRating: 1000, firstMistakeRating: null }], best: 9 },
      stars: { done: [1, 2], unlocked: [] } });
    expect(endless.best()).toBe(9);
    expect(stars.isDone(1)).toBeTrue();
    tick(SYNC_DEBOUNCE_MS * 2);
    progressCalls().forEach(r => r.flush(empty));
  }));

  it('Aenderungen gehen gebuendelt hinauf', fakeAsync(() => {
    start();
    user.next(lena);
    progressCalls()[0].flush(empty);

    const store = TestBed.inject(KidsProgressStore);
    store.recordSolved(1, 0);
    store.recordSolved(1, 1);
    TestBed.tick();
    tick(SYNC_DEBOUNCE_MS - 1);
    expect(progressCalls().length).toBe(0);
    tick(1);
    const calls = progressCalls();
    expect(calls.length).toBe(1);
    expect(calls[0].request.body.levels[0]).toEqual(jasmine.objectContaining({ level: 1, runIndex: 2, runMistakes: 1 }));
    calls[0].flush(calls[0].request.body);
  }));

  it('Abmelden leert den Stand des Kontos hier — Anmelden mit einem anderen Konto uebernimmt ihn nicht', fakeAsync(() => {
    const store = TestBed.inject(KidsProgressStore);
    start();
    user.next(lena);
    progressCalls()[0].flush({ levels: [{ level: 1, stars: 3, runIndex: 0, runMistakes: 0, runAt: 1 }], courses: [] });
    expect(store.totalStars()).toBe(3);

    user.next(null);                                      // abgemeldet
    expect(store.totalStars()).toBe(0);
    expect(store.owner()).toBeNull();

    // Ohne Abmelden direkt ein anderes Konto (z. B. per Sprung): Lenas Stand darf nicht zu Tom.
    user.next(lena);
    progressCalls()[0].flush({ levels: [{ level: 1, stars: 3, runIndex: 0, runMistakes: 0, runAt: 1 }], courses: [] });
    user.next(tom);
    const [req] = progressCalls();
    // Leer — auch Endlos und Sternenjagd (seit 1.020.0 im Rumpf) sind die von Tom, nicht Lenas.
    expect(req.request.body).toEqual({ ...empty, endless: { runs: [], best: 0 }, stars: { done: [], unlocked: [] } });
    req.flush(empty);
    expect(store.owner()).toBe(8);
  }));

  // F7-013: Endlos-Rekord und -Kurve sowie die Sternenjagd blieben nach dem Abmelden liegen — das naechste Kind am
  // geteilten Tablet sah „Rekord: 25“ und startete mit der steilen Kurve des vorigen.
  it('Abmelden leert auch Endlos-Laeufe, Rekord und Sternenjagd; ohne Anmeldung bleiben sie', fakeAsync(() => {
    const endless = TestBed.inject(KidsEndlessStore);
    const stars = TestBed.inject(KidsStarsStore);
    const run: EndlessRun = { at: 1, solved: 25, maxRating: 1600, firstMistakeRating: null };
    start();
    endless.record(run);
    stars.complete(1);
    tick(SYNC_DEBOUNCE_MS);
    expect(endless.best()).toBe(25);                      // ohne Konto gespielt: bleibt
    expect(stars.done()).toBe(1);

    user.next(lena);
    progressCalls()[0].flush(empty);
    endless.record({ ...run, solved: 30 });
    user.next(null);                                      // abgemeldet
    expect(endless.best()).toBe(0);
    expect(endless.runs()).toEqual([]);
    expect(stars.done()).toBe(0);
    expect(JSON.parse(localStorage.getItem('rh-kids-endless-v1')!)).toEqual({ runs: [], best: 0 });
  }));

  // Codereview F4-010: Wechsel A → B ohne Abmelden (geteilte Anmeldung) übernahm Sternenjagd und Endlos-Rekord von A.
  it('direkter Kontowechsel ohne Abmelden leert Endlos und Sternenjagd des vorigen Kinds', fakeAsync(() => {
    const endless = TestBed.inject(KidsEndlessStore);
    const stars = TestBed.inject(KidsStarsStore);
    start();
    user.next(lena);
    progressCalls()[0].flush(empty);
    endless.record({ at: 1, solved: 25, maxRating: 1600, firstMistakeRating: null });
    stars.complete(1);
    tick(SYNC_DEBOUNCE_MS);
    progressCalls().forEach(r => r.flush(empty));
    expect(endless.best()).toBe(25);
    expect(stars.done()).toBe(1);

    user.next(tom);                                       // ohne null dazwischen
    expect(endless.best()).toBe(0);
    expect(stars.done()).toBe(0);
    progressCalls().forEach(r => r.flush(empty));
  }));

  it('ohne Netz bleibt alles lokal und der Zustand sagt es', fakeAsync(() => {
    const store = TestBed.inject(KidsProgressStore);
    store.completeRun(1);
    const sync = start();
    user.next(lena);
    progressCalls()[0].flush('weg', { status: 503, statusText: 'Service Unavailable' });
    expect(sync.state()).toBe('offline');
    expect(store.level(1).stars).toBe(3);
  }));

  // Umzug auf die neue Adresse (KidsMoveService).
  it('settle: wahr erst, wenn das Konto den ganzen Stand hat; ohne Anmeldung, ohne Netz und nach der Zeit falsch', fakeAsync(() => {
    const sync = start();
    const store = TestBed.inject(KidsProgressStore);
    let got: boolean | undefined;
    const settle = () => { got = undefined; void sync.settle(3000).then(v => got = v); tick(); };

    settle();
    expect(got).withContext('nicht angemeldet').toBeFalse();

    user.next(lena);
    store.completeRun(1);
    settle();
    expect(got).toBeUndefined();
    progressCalls()[0].flush(empty);                      // noch ohne die Stufe … die zweite Anfrage nimmt sie mit
    tick(50);
    progressCalls().forEach(r => r.flush(r.request.body));
    tick(50);
    expect(got).toBeTrue();
    settle();
    expect(got).withContext('nichts offen').toBeTrue();
    expect(progressCalls().length).toBe(0);

    store.completeRun(2);
    settle();
    progressCalls()[0].flush('weg', { status: 503, statusText: 'weg' });
    tick(50);
    expect(got).withContext('kein Netz').toBeFalse();

    settle();
    tick(3100);
    expect(got).withContext('keine Antwort').toBeFalse();
    progressCalls().forEach(r => r.flush(r.request.body));
    tick(SYNC_DEBOUNCE_MS * 2);
    progressCalls().forEach(r => r.flush(r.request.body));
  }));

  it('guestState: nur ohne Konto Gespieltes', fakeAsync(() => {
    const sync = start();
    expect(sync.isEmpty).toBeTrue();
    expect(sync.guestState).toBeNull();
    TestBed.inject(KidsStarsStore).complete(1);
    expect(sync.guestState?.stars?.done).toEqual([1]);
    user.next(lena);
    expect(sync.guestState).toBeNull();
    progressCalls().forEach(r => r.flush(r.request.body));
    tick(SYNC_DEBOUNCE_MS);
    progressCalls().forEach(r => r.flush(r.request.body));
  }));

  // Ungesicherter Stand beim Abmelden: er wartet am Geraet auf SEIN Konto.
  function playOfflineAndLeave() {
    const store = TestBed.inject(KidsProgressStore);
    start();
    user.next(lena);
    progressCalls()[0].flush(empty);
    store.completeRun(1);
    TestBed.inject(KidsEndlessStore).record({ at: 5, solved: 12, maxRating: 1000, firstMistakeRating: null });
    TestBed.inject(KidsStarsStore).complete(1);
    TestBed.tick();
    tick(SYNC_DEBOUNCE_MS);
    progressCalls().forEach(r => r.flush('weg', { status: 503, statusText: 'Service Unavailable' }));
    user.next(null);
    return store;
  }
  const offline = { status: 0, statusText: 'Unknown Error' };

  it('Abmelden ohne Netz: der Stand wartet am Gerät und geht beim nächsten Anmelden desselben Kontos hinauf', fakeAsync(() => {
    const store = playOfflineAndLeave();
    expect(store.totalStars()).toBe(0);                   // fuer das naechste Kind leer
    expect(TestBed.inject(KidsEndlessStore).best()).toBe(0);
    expect(TestBed.inject(KidsStarsStore).done()).toBe(0);

    user.next(lena);
    const [req] = progressCalls();
    expect(req.request.body.levels).toEqual([jasmine.objectContaining({ level: 1, stars: 3 })]);
    expect(req.request.body.endless.best).toBe(12);
    expect(req.request.body.stars.done).toEqual([1]);
    expect(localStorage.getItem(UNSYNCED_KEY)).not.toBeNull();   // erst weg, wenn das Konto ihn hat
    req.flush(req.request.body);
    expect(localStorage.getItem(UNSYNCED_KEY)).toBeNull();
    expect(store.totalStars()).toBe(3);
    tick(SYNC_DEBOUNCE_MS);
    progressCalls().forEach(r => r.flush(r.request.body));
  }));

  it('ein anderes Konto bekommt den wartenden Stand nie, er bleibt für seines liegen', fakeAsync(() => {
    playOfflineAndLeave();
    user.next(tom);
    const [req] = progressCalls();
    expect(req.request.body).toEqual({ ...empty, endless: { runs: [], best: 0 }, stars: { done: [], unlocked: [] } });
    req.flush(empty);
    user.next(null);
    user.next(lena);
    expect(progressCalls()[0].request.body.stars.done).toEqual([1]);
  }));

  it('direkter Kontowechsel: Ungesichertes des vorigen Kontos wartet ebenfalls', fakeAsync(() => {
    start();
    user.next(lena);
    progressCalls()[0].flush(empty);
    TestBed.inject(KidsProgressStore).completeRun(1);
    user.next(tom);                                       // vor dem gebuendelten Abgleich
    const [toms] = progressCalls();
    expect(toms.request.body.levels).toEqual([]);
    toms.flush(empty);
    user.next(lena);
    expect(progressCalls()[0].request.body.levels[0]).toEqual(jasmine.objectContaining({ level: 1, stars: 3 }));
  }));

  it('Start mit dem Stand eines anderen Kontos: auch Endlos und Sternenjagd bleiben bei diesem', fakeAsync(() => {
    localStorage.setItem(KEY, JSON.stringify({ levels: { 1: { stars: 3, runIndex: 0, runMistakes: 0, runAt: 1 } }, courses: {}, owner: 7 }));
    localStorage.setItem('rh-kids-endless-v1', JSON.stringify({ runs: [{ at: 1, solved: 25, maxRating: 1600, firstMistakeRating: null }], best: 25 }));
    localStorage.setItem('rh-kids-stars-v1', JSON.stringify({ done: [1] }));
    start();
    user.next(tom);
    const [toms] = progressCalls();
    expect(toms.request.body).toEqual({ ...empty, endless: { runs: [], best: 0 }, stars: { done: [], unlocked: [] } });
    toms.flush(empty);
    user.next(null);
    user.next(lena);
    const [lenas] = progressCalls();
    expect(lenas.request.body.levels[0].stars).toBe(3);
    expect(lenas.request.body.endless.best).toBe(25);
    expect(lenas.request.body.stars.done).toEqual([1]);
  }));

  it('alles im Konto: beim Abmelden bleibt nichts am Gerät zurück', fakeAsync(() => {
    start();
    user.next(lena);
    TestBed.inject(KidsProgressStore).completeRun(1);
    progressCalls()[0].flush(empty);                      // Antwort kennt die neue Aenderung noch nicht
    TestBed.tick();
    tick(SYNC_DEBOUNCE_MS);
    const [req] = progressCalls();
    expect(req.request.body.levels[0].stars).toBe(3);
    req.flush(req.request.body);
    user.next(null);
    expect(localStorage.getItem(UNSYNCED_KEY)).toBeNull();
  }));

  it('Abmelden mit Netz: Ungesichertes geht noch mit dem Token der endenden Sitzung hinauf', fakeAsync(() => {
    start();
    user.next(lena);
    progressCalls()[0].flush(empty);
    flushBeforeLogout('tok');
    expect(progressCalls().length).toBe(0);               // nichts offen, nichts zu schicken
    TestBed.inject(KidsProgressStore).completeRun(1);
    flushBeforeLogout('tok');
    user.next(null);
    const [req] = progressCalls();
    expect(req.request.headers.get('Authorization')).toBe('Bearer tok');
    expect(req.request.body.levels[0].stars).toBe(3);
    expect(localStorage.getItem(UNSYNCED_KEY)).not.toBeNull();
    req.flush(req.request.body);
    expect(localStorage.getItem(UNSYNCED_KEY)).toBeNull();
    expect(TestBed.inject(KidsProgressStore).totalStars()).toBe(0);   // die Antwort gehoert nicht mehr hierher
  }));

  it('ein nur teilweise gesicherter Stand wartet ganz: der Rest fehlt nach dem Abmelden nicht', fakeAsync(() => {
    start();
    user.next(lena);
    const store = TestBed.inject(KidsProgressStore);
    store.completeRun(1);
    const [first] = progressCalls();                      // unterwegs, ohne Stufe 1
    first.flush(empty);
    user.next(null);                                      // vor dem naechsten Abgleich
    expect(progressCalls().length).toBe(0);
    user.next(lena);
    const [req] = progressCalls();
    expect(req.request.body.levels[0].stars).toBe(3);
    req.error(new ProgressEvent('error'), offline);
    user.next(null);                                      // wieder ohne Netz
    user.next(lena);
    expect(progressCalls()[0].request.body.levels[0].stars).toBe(3);
  }));
});
