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
import { AnalysisRoomComponent, ROOM_GOTO_MS } from './analysis-room.component';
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
});
