import { ComponentFixture, TestBed, fakeAsync, tick, flush } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { EVENT_SOURCE_FACTORY } from '../../../core/event-source';
import { FakeEventSource } from '../../../testing/fake-event-source';
import { AnalysisEngineService } from '../analysis-engine.service';
import { AnalysisRoomComponent, ROOM_GOTO_MS, participantLabels } from './analysis-room.component';
import { AnalysisRoomDto, RoomOpEvent } from './analysis-room.models';
import { ROOM_KEYS_KEY, ROOM_NAME_KEY } from './analysis-room.service';
import { uciPath } from './analysis-room-state';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const TOKEN = 'AbCdEfGhIj';
const KEY = 'K'.repeat(24);

function dto(over: Partial<AnalysisRoomDto> = {}): AnalysisRoomDto {
  return { token: TOKEN, startFen: START, tree: { n: [] }, version: 0, mode: 'free', leader: 'leaderLead01', pos: [], lastMoveBy: null,
    canEdit: true, isOwner: false, ...over };
}

describe('AnalysisRoomComponent', () => {
  let fixture: ComponentFixture<AnalysisRoomComponent>;
  let c: AnalysisRoomComponent;
  let http: HttpTestingController;
  let fragment: string | null;
  const engine = {
    analysis$: new Subject(), setDepth: () => {}, setMultiPv: () => {}, analyze: () => Promise.resolve(), stop: () => {},
  };

  async function setup(opts: { loggedIn?: boolean; guestName?: string | null; frag?: string | null } = {}): Promise<void> {
    FakeEventSource.reset();
    localStorage.removeItem(ROOM_KEYS_KEY);
    if (opts.guestName) localStorage.setItem(ROOM_NAME_KEY, opts.guestName); else localStorage.removeItem(ROOM_NAME_KEY);
    fragment = opts.frag ?? null;
    await TestBed.configureTestingModule({
      imports: [AnalysisRoomComponent],
      providers: [
        provideNoopAnimations(), provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: EVENT_SOURCE_FACTORY, useValue: FakeEventSource.factory },
        { provide: AnalysisEngineService, useValue: engine },
        { provide: AuthService, useValue: { isLoggedIn: !!opts.loggedIn, has: () => false } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ token: TOKEN }), get fragment() { return fragment; } } } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AnalysisRoomComponent);
    c = fixture.componentInstance;
    fixture.detectChanges();
  }

  afterEach(() => {
    localStorage.removeItem(ROOM_KEYS_KEY);
    localStorage.removeItem(ROOM_NAME_KEY);
  });

  function op(v: number, over: Partial<RoomOpEvent>): RoomOpEvent {
    return { v, kind: 'addMove', path: [], uci: null, mode: 'free', leader: 'leaderLead01', pos: [], by: 'Anna', byId: 'leaderLead01',
      clientOpId: null, lastMoveBy: 'Anna', ...over };
  }

  it('Gast ohne Namen: erst Name, dann Strom mit Name; der Zug eines anderen erscheint im Baum', async () => {
    await setup({ frag: `key=${KEY}` });
    const get = http.expectOne(`/api/analysis-rooms/${TOKEN}`);
    expect(get.request.headers.get('X-Analysis-Room-Key')).toBe(KEY);   // Schlüssel aus dem Anker übernommen
    get.flush(dto());
    fixture.detectChanges();
    expect(c.needsName).toBeTrue();
    expect(FakeEventSource.all.length).toBe(0);
    c.nameInput = 'Ben';
    c.submitName();
    const es = FakeEventSource.last();
    expect(es.url).toContain('name=Ben');
    es.emit('op', op(1, { path: [], uci: 'e2e4', pos: ['e2e4'] }), 1);
    fixture.detectChanges();
    expect(c.root.children.map(n => n.uci)).toEqual(['e2e4']);
    expect(c.current).toBe(c.root);                         // frei: das eigene Brett bleibt
    expect(fixture.nativeElement.querySelector('app-analysis-move-tree')).not.toBeNull();
  });

  it('Folgen: das Brett springt auf die Stellung des Leiters', async () => {
    await setup({ guestName: 'Ben' });
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush(dto({ canEdit: false }));
    c.setFollow(true);
    FakeEventSource.last().emit('op', op(1, { uci: 'e2e4', pos: ['e2e4'] }), 1);
    expect(uciPath(c.current)).toEqual(['e2e4']);
    expect(c.boardFen).toContain('4P3');
  });

  it('Zuschauer: keine Zugziele, ein Zug geht nicht an den Server', async () => {
    await setup({ guestName: 'Ben' });
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush(dto({ canEdit: false }));
    expect(c.dests.size).toBe(0);
    c.onMove({ orig: 'e2', dest: 'e4' });
    http.expectNone(`/api/analysis-rooms/${TOKEN}/ops`);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('analysisRoom.viewer');
  });

  it('Bearbeiter zieht: addMove mit Elternweg; die Antwort hebt die Version', async () => {
    await setup({ loggedIn: true, frag: `key=${KEY}` });
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush(dto());
    c.onMove({ orig: 'e2', dest: 'e4' });
    const req = http.expectOne(`/api/analysis-rooms/${TOKEN}/ops`);
    expect(req.request.body).toEqual(jasmine.objectContaining({ op: 'addMove', path: [], uci: 'e2e4' }));
    expect(req.request.headers.get('X-Analysis-Room-Key')).toBe(KEY);
    req.flush(op(1, { uci: 'e2e4', byId: c.state.me, clientOpId: req.request.body.clientOpId }));
    expect(c.state.version).toBe(1);
    expect(uciPath(c.current)).toEqual(['e2e4']);
    expect(c.state.pending).toBe(0);
  });

  it('gemeinsames Brett: eigenes Blättern stellt nach kurzer Pause die gemeinsame Stellung um', fakeAsync(() => {
    void setup({ loggedIn: true, frag: `key=${KEY}` });
    flush();
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush(dto({ mode: 'shared', tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
    expect(uciPath(c.current)).toEqual(['e2e4']);
    c.prev();
    expect(c.current).toBe(c.root);
    // ein fremdes goto, solange das eigene noch offen ist, lässt das Brett stehen
    FakeEventSource.last().emit('op', op(1, { kind: 'goto', mode: 'shared', path: ['e2e4'], pos: ['e2e4'] }), 1);
    expect(c.current).toBe(c.root);
    tick(ROOM_GOTO_MS);
    const req = http.expectOne(`/api/analysis-rooms/${TOKEN}/ops`);
    expect(req.request.body).toEqual(jasmine.objectContaining({ op: 'goto', path: [] }));
    req.flush(op(2, { kind: 'goto', mode: 'shared', path: [], pos: [], byId: c.state.me, clientOpId: req.request.body.clientOpId }));
    expect(c.current).toBe(c.root);
    expect(c.state.pending).toBe(0);
    flush();
  }));

  it('Raum weg: Karte mit Weg zurück', async () => {
    await setup({ guestName: 'Ben' });
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush({ code: 'room_not_found' }, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('mat-card.gone-card')).not.toBeNull();
  });

  // ── Phase 2 ───────────────────────────────────────────────────────────────────────────────────────────────────────

  it('Kurzzeichen: erster Buchstabe, bei Gleichstand zwei', () => {
    const l = participantLabels([{ id: 'a', name: 'anna' }, { id: 'b', name: 'Alex' }, { id: 'c', name: 'Ben' }, { id: 'd', name: '' }]);
    expect([...l.values()]).toEqual(['AN', 'AL', 'B', '?']);
  });

  it('Marken: die anderen stehen im Zugbaum (Leiter auf der Raumstellung), Klick springt dorthin; im gemeinsamen Brett keine', async () => {
    await setup({ guestName: 'Ben' });
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush(dto({ tree: { n: [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }] }, pos: ['e2e4'] }));
    const es = FakeEventSource.last();
    es.emit('presence', { participants: [
      { id: 'leaderLead01', name: 'Anna', user: false, cursor: [], color: 0 },
      { id: 'cleoCleo0003', name: 'Cleo', user: false, cursor: ['e2e4', 'e7e5'], color: 2 },
      { id: c.state.me, name: 'Ben', user: false, cursor: [], color: 1 },
    ], leader: 'leaderLead01' });
    fixture.detectChanges();
    const e4 = c.root.children[0];
    expect(c.markers.get(e4)!.map(m => m.label)).toEqual(['A']);
    expect(c.markers.get(e4.children[0])!.map(m => [m.label, m.color])).toEqual([['C', '#2e7d32']]);
    expect([...c.markers.values()].flat().some(m => m.id === c.state.me)).toBeFalse();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('app-analysis-move-tree button.mk').length).toBe(2);
    expect(el.querySelector('.person .swatch')!.textContent).toBeTruthy();
    c.jumpToId('cleoCleo0003');
    expect(uciPath(c.current)).toEqual(['e2e4', 'e7e5']);
    es.emit('op', op(1, { kind: 'mode', mode: 'shared', pos: ['e2e4'] }), 1);
    expect(c.markers.size).toBe(0);
  });

  it('Zeichnen: eigene Formen gehen als shapes-Operation an den Server, fremde stehen in ihrer Farbe auf dem Brett', async () => {
    await setup({ loggedIn: true, frag: `key=${KEY}` });
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush(dto({ notes: {
      comments: [], colors: { otherOther02: 4 },
      shapes: [{ path: [], by: 'otherOther02', color: 4, shapes: [{ o: 'd7', d: 'd5' }] }],
    } }));
    expect(c.shapes).toEqual([jasmine.objectContaining({ orig: 'd7', dest: 'd5', brush: 'p4' })]);
    c.onUserShapes([{ orig: 'e2', dest: 'e4', brush: 'red' }, { orig: 'e2', dest: 'e4', brush: 'green' }, { orig: 'd4', brush: 'green' }]);
    const req = http.expectOne(`/api/analysis-rooms/${TOKEN}/ops`);
    expect(req.request.body).toEqual(jasmine.objectContaining({ op: 'shapes', path: [], shapes: [{ o: 'e2', d: 'e4' }, { o: 'd4' }] }));
    expect(c.userShapes.length).toBe(2);
    expect(c.hasMyShapes).toBeTrue();
    req.flush(op(1, { kind: 'shapes', byId: c.state.me, clientOpId: req.request.body.clientOpId, shapes: req.request.body.shapes, color: 0 }));
    expect(c.userShapes.length).toBe(2);
    expect(c.pgnShapes.get(c.root)!.length).toBe(3);
  });

  it('Zuschauer zeichnet nicht: das Brett bekommt drawEnabled = false', async () => {
    await setup({ guestName: 'Ben' });
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush(dto({ canEdit: false }));
    fixture.detectChanges();
    c.onUserShapes([{ orig: 'e2', dest: 'e4', brush: 'green' }]);
    http.expectNone(`/api/analysis-rooms/${TOKEN}/ops`);
  });

  it('Kommentar, Symbol: Operationen mit dem Weg der Stellung auf dem Brett', async () => {
    await setup({ loggedIn: true, frag: `key=${KEY}` });
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
    expect(uciPath(c.current)).toEqual(['e2e4']);
    c.addComment('Zentrum');
    http.expectOne(r => r.body?.op === 'comment').flush(op(1, { kind: 'comment', path: ['e2e4'],
      comment: { id: 'c1', path: ['e2e4'], text: 'Zentrum', by: c.state.me, name: 'Ich', at: '2026-12-01T10:00:00Z' } }));
    expect(c.currentComments.map(x => x.text)).toEqual(['Zentrum']);
    expect(c.current.comment).toBe('Ich: Zentrum');
    c.setGlyph('!');
    const g = http.expectOne(r => r.body?.op === 'glyph');
    expect(g.request.body).toEqual(jasmine.objectContaining({ path: ['e2e4'], glyph: '!' }));
    g.flush(op(2, { kind: 'glyph', path: ['e2e4'], glyph: '!' }));
    expect(c.current.glyph).toBe('!');
    c.deleteComment('c1');
    expect(http.expectOne(r => r.body?.op === 'deleteComment').request.body.commentId).toBe('c1');
  });
});
