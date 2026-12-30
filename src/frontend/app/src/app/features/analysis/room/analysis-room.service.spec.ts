import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EVENT_SOURCE_FACTORY } from '../../../core/event-source';
import { FakeEventSource } from '../../../testing/fake-event-source';
import { AnalysisRoomService, ROOM_KEYS_KEY, ROOM_PID_KEY, ROOM_RETRY_MS, ROOM_SECRET_KEY } from './analysis-room.service';
import { RoomStreamEvent } from './analysis-room.models';

describe('AnalysisRoomService', () => {
  let service: AnalysisRoomService;
  let http: HttpTestingController;

  beforeEach(() => {
    FakeEventSource.reset();
    localStorage.removeItem(ROOM_KEYS_KEY);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: EVENT_SOURCE_FACTORY, useValue: FakeEventSource.factory }],
    });
    service = TestBed.inject(AnalysisRoomService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => { http.verify(); localStorage.removeItem(ROOM_KEYS_KEY); });

  it('Teilnehmer-Kennung bleibt je Gerät gleich', () => {
    const a = service.participantId();
    expect(a).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(service.participantId()).toBe(a);
    expect(localStorage.getItem(ROOM_PID_KEY)).toBe(a);
  });

  it('Schlüssel je Raum merken; Operationen tragen ihn im Header, nie in der Adresse', () => {
    service.rememberKey('AbCdEfGhIj', 'k'.repeat(24));
    expect(service.storedKey('AbCdEfGhIj')).toBe('k'.repeat(24));
    service.op('AbCdEfGhIj', service.storedKey('AbCdEfGhIj'), { op: 'addMove', path: [], uci: 'e2e4' }, 'Lena').subscribe();
    const req = http.expectOne('/api/analysis-rooms/AbCdEfGhIj/ops');
    expect(req.request.headers.get('X-Analysis-Room-Key')).toBe('k'.repeat(24));
    expect(req.request.body.participantId).toBe(service.participantId());
    expect(req.request.body.name).toBe('Lena');
    req.flush(null);
  });

  it('create schickt Stellung, Baum, Stelle und Teilnehmer', () => {
    service.create('fen', { n: [{ p: -1, u: 'e2e4' }] }, ['e2e4'], null).subscribe();
    const req = http.expectOne('/api/analysis-rooms');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(jasmine.objectContaining({ startFen: 'fen', current: ['e2e4'], participantId: service.participantId() }));
    req.flush({});
  });

  it('stream: snapshot/op/presence/cursor, Name und ngsw-bypass in der Adresse', () => {
    const got: RoomStreamEvent[] = [];
    const sub = service.stream('AbCdEfGhIj', 'Lena', () => null).subscribe(e => got.push(e));
    const es = FakeEventSource.last();
    expect(es.url).toBe(`/api/analysis-rooms/AbCdEfGhIj/stream?pid=${service.participantId()}&name=Lena&ngsw-bypass=1`);
    es.emit('snapshot', { v: 0, startFen: 'f', tree: {}, mode: 'free', leader: null, pos: [], lastMoveBy: null }, 0);
    es.emit('op', { v: 1, kind: 'addMove' }, 1);
    es.emit('presence', { participants: [{ id: 'x', name: 'Ben', user: false, cursor: [] }], leader: 'x' });
    es.emit('cursor', { id: 'x', path: ['e2e4'] });
    es.emit('op', { nope: true });
    expect(got.map(e => e.type)).toEqual(['state', 'snapshot', 'op', 'state', 'presence', 'cursor']);
    sub.unsubscribe();
    expect(es.closed).toBeTrue();
  });

  it('gibt der Browser auf, neuer Versuch mit since = zuletzt gesehene Version', fakeAsync(() => {
    const got: RoomStreamEvent[] = [];
    let version = 7;
    const sub = service.stream('AbCdEfGhIj', null, () => version).subscribe(e => got.push(e));
    expect(FakeEventSource.last().url).toContain('since=7');
    version = 9;
    FakeEventSource.last().fail(true);
    expect(got.at(-1)).toEqual({ type: 'state', state: 'offline' });
    http.expectOne('/api/analysis-rooms/AbCdEfGhIj').flush(null, { status: 503, statusText: 'x' });
    tick(ROOM_RETRY_MS[0]);
    expect(FakeEventSource.all.length).toBe(2);
    expect(FakeEventSource.last().url).toContain('since=9');
    FakeEventSource.last().fail(false);
    expect(got.at(-1)).toEqual({ type: 'state', state: 'reconnecting' });
    sub.unsubscribe();
  }));

  it('gibt der Browser auf und es gibt den Raum nicht mehr: gone, kein weiterer Versuch', fakeAsync(() => {
    const got: RoomStreamEvent[] = [];
    const sub = service.stream('AbCdEfGhIj', null, () => 3).subscribe(e => got.push(e));
    FakeEventSource.last().fail(true);
    http.expectOne('/api/analysis-rooms/AbCdEfGhIj').flush({ code: 'room_not_found' }, { status: 404, statusText: 'Not Found' });
    expect(got.at(-1)).toEqual({ type: 'state', state: 'gone' });
    tick(ROOM_RETRY_MS[0]);
    expect(FakeEventSource.all.length).toBe(1);
    sub.unsubscribe();
  }));

  it('meldet der Server das Ende des Raums: gone, der Strom wird geschlossen', fakeAsync(() => {
    const got: RoomStreamEvent[] = [];
    const sub = service.stream('AbCdEfGhIj', null, () => 3).subscribe(e => got.push(e));
    const es = FakeEventSource.last();
    es.emit('gone', {});
    expect(got).toEqual([{ type: 'state', state: 'gone' }]);
    expect(es.closed).toBeTrue();
    es.fail(true);
    tick(ROOM_RETRY_MS[2]);
    expect(FakeEventSource.all.length).toBe(1);
    sub.unsubscribe();
  }));

  // ── Phase 3 ───────────────────────────────────────────────────────────────────────────────────────────────────────

  it('Teilnehmer-Token: je Gerät eines, geht als Header mit jeder Operation, nie in Adresse oder Rumpf', () => {
    const secret = service.participantSecret();
    expect(secret).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(service.participantSecret()).toBe(secret);
    expect(localStorage.getItem(ROOM_SECRET_KEY)).toBe(secret);
    service.op('AbCdEfGhIj', null, { op: 'cursor', path: [] }, null).subscribe();
    const req = http.expectOne('/api/analysis-rooms/AbCdEfGhIj/ops');
    expect(req.request.headers.get('X-Analysis-Room-Participant')).toBe(secret);
    expect(JSON.stringify(req.request.body)).not.toContain(secret);
    req.flush(null);
    service.create('fen', {}, [], null).subscribe();
    const c = http.expectOne('/api/analysis-rooms');
    expect(c.request.body.participantSecret).toBe(secret);
    c.flush({});
  });

  it('claim meldet das Token an und liefert den Nachweis; der Strom trägt ihn in der Adresse', () => {
    let proof = '';
    service.claim('AbCdEfGhIj', 'edit-key').subscribe(p => proof = p);
    const req = http.expectOne('/api/analysis-rooms/AbCdEfGhIj/ops');
    expect(req.request.headers.get('X-Analysis-Room-Key')).toBe('edit-key');
    expect(req.request.body).toEqual({ op: 'join', participantId: service.participantId() });
    expect(req.request.headers.get('X-Analysis-Room-Participant')).toBe(service.participantSecret());
    req.flush({ proof: 'p'.repeat(32) });
    expect(proof).toBe('p'.repeat(32));
    const sub = service.stream('AbCdEfGhIj', null, () => null, proof).subscribe();
    expect(FakeEventSource.last().url).toContain(`proof=${'p'.repeat(32)}`);
    sub.unsubscribe();
  });

  it('stream: geteilte Linien und ihr Ende', () => {
    const got: RoomStreamEvent[] = [];
    const sub = service.stream('AbCdEfGhIj', null, () => null).subscribe(e => got.push(e));
    const es = FakeEventSource.last();
    es.emit('lines', { by: 'x', name: 'Anna', path: ['e2e4'], depth: 18, lines: [{ cp: 20, pv: ['e7e5'] }] });
    es.emit('lines', { by: 'x', stopped: true });
    expect(got).toEqual([
      { type: 'lines', lines: { by: 'x', name: 'Anna', path: ['e2e4'], depth: 18, lines: [{ cp: 20, pv: ['e7e5'] }] } },
      { type: 'lines', lines: null },
    ]);
    sub.unsubscribe();
  });

  it('shareLines schickt die Ausgabe bzw. ohne Linien das Ende', () => {
    service.shareLines('AbCdEfGhIj', 'k'.repeat(24), { path: ['e2e4'], depth: 12, lines: [{ cp: 5, pv: ['e7e5'] }] }).subscribe();
    const a = http.expectOne('/api/analysis-rooms/AbCdEfGhIj/ops');
    expect(a.request.body.op).toBe('lines');
    expect(a.request.body.lines.depth).toBe(12);
    a.flush(null);
    service.shareLines('AbCdEfGhIj', null, null).subscribe();
    const b = http.expectOne('/api/analysis-rooms/AbCdEfGhIj/ops');
    expect(b.request.body.lines).toBeUndefined();
    b.flush(null);
  });
});
