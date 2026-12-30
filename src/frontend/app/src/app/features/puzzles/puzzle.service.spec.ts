import { forgetBookShareTokens, openBookRef } from './book-share-ref';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PuzzleService } from './puzzle.service';

describe('PuzzleService', () => {
  let service: PuzzleService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [PuzzleService, provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(PuzzleService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => { httpMock.verify(); localStorage.clear(); });

  it('Einzel-/Nächste-/Zufalls-Linie im Buch schicken die Sprache als lang mit (Kurs-Übersetzung)', () => {
    service.getBookPuzzleById(5, 'de').subscribe();
    const one = httpMock.expectOne(r => r.url === '/api/book-puzzles/5');
    expect(one.request.params.get('lang')).toBe('de');
    one.flush({});
    service.getNextBookPuzzle(5, 'fr').subscribe();
    const next = httpMock.expectOne(r => r.url === '/api/book-puzzles/5/next');
    expect(next.request.params.get('lang')).toBe('fr');
    next.flush({});
    service.getRandomBookPuzzle(5, 'hr').subscribe();
    const rnd = httpMock.expectOne(r => r.url === '/api/book-puzzles/5/random');
    expect(rnd.request.params.get('lang')).toBe('hr');
    rnd.flush({});
    // Ohne Sprache (Tagespuzzle, geteilte Links alter Clients) bleibt es beim Original.
    service.getBookPuzzleById(5).subscribe();
    const plain = httpMock.expectOne('/api/book-puzzles/5');
    expect(plain.request.params.has('lang')).toBeFalse();
    plain.flush({});
  });

  it('recordBookAttempt schickt die Spielweise als mode mit', () => {
    service.recordBookAttempt(42, true, 30, 1, 'easy').subscribe();
    const req = httpMock.expectOne('/api/book-puzzles/42/attempt');
    expect(req.request.body).toEqual({ solved: true, timeSeconds: 30, hintsUsed: 1, mode: 'easy', startToken: null });
    req.flush({});
  });

  it('recordBookAttempt reicht die Startmarke des Tagespuzzles durch (A2-014)', () => {
    service.recordBookAttempt(42, true, 30, 0, 'training', 'tok').subscribe();
    const req = httpMock.expectOne('/api/book-puzzles/42/attempt');
    expect(req.request.body.startToken).toBe('tok');
    req.flush({});
  });

  it('recordBookAttemptAnonymous schickt die Spielweise ebenfalls mit', () => {
    service.recordBookAttemptAnonymous(42, true, 30, 'training').subscribe();
    const req = httpMock.expectOne('/api/book-puzzles/42/attempt/anonymous');
    expect(req.request.body.mode).toBe('training');
    expect(typeof req.request.body.sessionId).toBe('string');
    req.flush({});
  });

  it('getRandom lässt nicht gesetzte optionale Parameter weg', () => {
    service.getRandom().subscribe();
    const req = httpMock.expectOne(r => r.url === '/api/puzzles/random');
    expect(req.request.params.keys().length).toBe(0);
    req.flush({});
  });

  it('getRandom setzt nur die übergebenen Parameter', () => {
    service.getRandom(1200, 1600, undefined, true, 'fork pin').subscribe();
    const req = httpMock.expectOne(r => r.url === '/api/puzzles/random');
    expect(req.request.params.get('minRating')).toBe('1200');
    expect(req.request.params.get('maxRating')).toBe('1600');
    expect(req.request.params.get('excludeSolved')).toBe('true');
    expect(req.request.params.get('themesAny')).toBe('fork pin');
    expect(req.request.params.has('themes')).toBeFalse();
    req.flush({});
  });

  it('getWorstThemes mappt die Theme-Stats auf reine Theme-Namen', () => {
    let result: string[] | undefined;
    service.getWorstThemes(2, 5).subscribe(r => (result = r));
    const req = httpMock.expectOne(r => r.url === '/api/puzzles/stats/worst-themes');
    expect(req.request.params.get('count')).toBe('2');
    expect(req.request.params.get('minAttempts')).toBe('5');
    req.flush([{ theme: 'fork', attempts: 10, solved: 2 }, { theme: 'pin', attempts: 8, solved: 1 }]);
    expect(result).toEqual(['fork', 'pin']);
  });

  it('recordAttempt schickt Solve-Daten + Bildschirmgröße', () => {
    service.recordAttempt(5, true, 42, 'log', 2, true, 1, 3).subscribe();
    const req = httpMock.expectOne('/api/puzzles/5/attempt');
    expect(req.request.method).toBe('POST');
    expect(req.request.body.solved).toBeTrue();
    expect(req.request.body.timeSpentSeconds).toBe(42);
    expect(req.request.body.visualizationLevel).toBe(2);
    expect(req.request.body.hintsUsed).toBe(3);
    expect(req.request.body.screenWidth).toBe(window.innerWidth);
    expect('revengeUserId' in req.request.body).toBeFalse();   // ohne Revanche bleibt das Feld weg
    req.flush({});
  });

  it('recordAttempt schickt im Revanche-Modus revengeUserId mit (Server legt die Glocke an, N9-001)', () => {
    service.recordAttempt(5, true, 42, 'log', 2, true, 1, 3, 9).subscribe();
    const req = httpMock.expectOne('/api/puzzles/5/attempt');
    expect(req.request.body.revengeUserId).toBe(9);
    req.flush({});
  });

  it('ensureSessionId erzeugt eine stabile UUID und persistiert sie', () => {
    const id1 = service.ensureSessionId();
    const id2 = service.ensureSessionId();
    expect(id1).toBe(id2);
    expect(localStorage.getItem('rookhub_puzzle_session')).toBe(id1);
  });

  it('getAnonymousStats hängt die Session-Id als Parameter an', () => {
    const id = service.ensureSessionId();
    service.getAnonymousStats().subscribe();
    const req = httpMock.expectOne(r => r.url === '/api/puzzles/stats/anonymous');
    expect(req.request.params.get('sessionId')).toBe(id);
    req.flush({});
  });

  it('getDailyPuzzle baut die Datums-Route', () => {
    service.getDailyPuzzle('20260630').subscribe();
    httpMock.expectOne('/api/book-puzzles/daily/20260630').flush({});
  });

  it('ensureSessionId funktioniert ohne crypto.randomUUID und ohne localStorage', () => {
    // `crypto.randomUUID` ist an einen SICHEREN Kontext gebunden und auf dem HTTP-Dev-Stack
    // `undefined`; bei gesperrten Site-Daten wirft schon der Zugriff auf localStorage. Ungeschützt
    // riss das JEDE anonyme Versuchs-Meldung mitten im Ablauf ab — im Fehlerfall blieb sogar die
    // Lösungs-Durchsicht aus, weil die Zeilen NACH recordAttempt nie liefen.
    // spyOn(Storage.prototype) statt direkter Zuweisung: eine eigene Property am localStorage
    // würde die Prototyp-Spies ANDERER Suiten verdecken.
    spyOn(Storage.prototype, 'getItem').and.throwError('SecurityError');
    spyOn(Storage.prototype, 'setItem').and.throwError('SecurityError');
    const realUuid = (crypto as { randomUUID?: () => string }).randomUUID;
    try {
      (crypto as { randomUUID?: () => string }).randomUUID = undefined;

      const first = service.ensureSessionId();
      expect(first).toBeTruthy();
      expect(service.ensureSessionId()).toBe(first);   // stabil innerhalb der Sitzung
      // Und sie muss durch das Muster des Servers passen (ValidationConstants.SessionIdPattern:
      // Hex + Bindestrich, 32-36 Zeichen). Die alte Rueckfallebene vergab `s-<zeit>-<zufall>` und
      // lief damit auf dem HTTP-Dev-Stack (kein crypto.randomUUID) in ein 400 — jede anonyme
      // Meldung, lautlos.
      expect(first).toMatch(/^[a-fA-F0-9-]{32,36}$/);
    } finally {
      (crypto as { randomUUID?: () => string }).randomUUID = realUuid;
    }
  });


  it('Teilen-Token: holen und danach bei Laden, Versuch und Zählern mitschicken', () => {
    let token = '';
    service.createBookShareToken(7).subscribe(t => token = t);
    httpMock.expectOne(r => r.method === 'POST' && r.url === '/api/book-puzzles/7/share-link').flush({ token: 'tok' });
    expect(token).toBe('tok');
    openBookRef('7-tok');
    service.getBookPuzzleById(7, 'de').subscribe();
    httpMock.expectOne('/api/book-puzzles/7?share=tok&lang=de').flush({});
    service.recordBookAttempt(7, true, 3).subscribe();
    httpMock.expectOne('/api/book-puzzles/7/attempt?share=tok').flush({});
    service.trackSharedAttempt(7, true).subscribe();
    httpMock.expectOne('/api/book-puzzles/7/track?share=tok').flush({});
    service.getSharedCounts(7).subscribe();
    httpMock.expectOne('/api/book-puzzles/7/track-counts?share=tok').flush({});
    forgetBookShareTokens();
  });
});
