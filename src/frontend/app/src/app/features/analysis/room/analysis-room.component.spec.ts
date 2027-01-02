import { ComponentFixture, TestBed, fakeAsync, tick, flush, flushMicrotasks } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { HandoffService } from '../../../core/handoff.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { EVENT_SOURCE_FACTORY } from '../../../core/event-source';
import { FakeEventSource } from '../../../testing/fake-event-source';
import { AnalysisEngineService } from '../analysis-engine.service';
import { AnalysisRoomComponent, ROOM_ENGINE_RETRY_MS, ROOM_GOTO_MS, ROOM_OP_TIMEOUT_MS, participantLabels } from './analysis-room.component';
import { AnalysisRoomDto, RoomOpEvent } from './analysis-room.models';
import { ROOM_KEYS_KEY, ROOM_NAME_KEY, ROOM_PID_KEY } from './analysis-room.service';
import { ANALYSIS_DEPTH_KEY, ANALYSIS_ENGINE_ON_KEY, ANALYSIS_LINES_KEY } from '../analysis-settings';
import { uciPath } from './analysis-room-state';
import { RoomEndService } from './room-end.service';
import type { RoomRulesDialogData } from './room-rules-dialog.component';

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
    analysis$: new Subject(), engineFatalError$: new BehaviorSubject<string | null>(null), setDepth: () => {}, setMultiPv: () => {}, analyze: (_fen: string) => Promise.resolve(), stop: () => {},
  };

  async function setup(opts: { loggedIn?: boolean; guestName?: string | null; frag?: string | null; club?: boolean } = {}): Promise<void> {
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
        { provide: AuthService, useValue: { isLoggedIn: !!opts.loggedIn, has: () => !!opts.club } },
        { provide: HandoffService, useValue: { leagueHubUrl: 'https://leaguehub.example' } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ token: TOKEN }), get fragment() { return fragment; } } } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AnalysisRoomComponent);
    c = fixture.componentInstance;
    fixture.detectChanges();
  }

  afterEach(() => {
    engine.engineFatalError$.next(null);
    // Die Engine-Schalter merken sich ihren Stand unter denselben Schlüsseln wie das Analysebrett.
    for (const k of [ROOM_KEYS_KEY, ROOM_NAME_KEY, ANALYSIS_ENGINE_ON_KEY, ANALYSIS_DEPTH_KEY, ANALYSIS_LINES_KEY]) localStorage.removeItem(k);
  });

  /** Teilnehmer-Token anmelden (Phase 3): vor dem Strom geht `join` hinaus — mit Nachweis beantworten. */
  function joinOk(): void {
    http.match(r => r.url === `/api/analysis-rooms/${TOKEN}/ops` && r.body?.op === 'join').forEach(r => r.flush({ proof: 'P'.repeat(32) }));
  }

  /** Raum laden (GET) und den Beitritt bestätigen. */
  function load(d: AnalysisRoomDto | object): void {
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush(d);
    joinOk();
  }

  function op(v: number, over: Partial<RoomOpEvent>): RoomOpEvent {
    return { v, kind: 'addMove', path: [], uci: null, mode: 'free', leader: 'leaderLead01', pos: [], by: 'Anna', byId: 'leaderLead01',
      clientOpId: null, lastMoveBy: 'Anna', ...over };
  }

  it('„FEN kopieren“ steht in der Brettzeile', async () => {
    await setup({ loggedIn: true });
    load(dto());
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('app-analysis-board [data-testid="board-copy-fen"]')).not.toBeNull();
  });

  // d16-rk-raum-betreten-gesperrt-ohne-grund (DESIGN 5.4)
  it('Gast ohne Namen: unter dem gesperrten „Raum betreten“ steht der Grund, mit Namen wieder der Hinweis', async () => {
    await setup();
    http.expectOne(`/api/analysis-rooms/${TOKEN}`).flush(dto());
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const card = (fixture.nativeElement as HTMLElement).querySelector('.name-card')!;
    const join = card.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(join.disabled).toBeTrue();
    expect(card.querySelector('.lead')!.textContent).toBe('analysisRoom.name.need');
    const input = card.querySelector('input')!;
    input.value = 'Ben';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(join.disabled).toBeFalse();
    expect(card.querySelector('.lead')!.textContent).toBe('analysisRoom.name.hint');
  });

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
    joinOk();
    const es = FakeEventSource.last();
    expect(es.url).toContain('proof=' + 'P'.repeat(32));
    expect(es.url).toContain('name=Ben');
    es.emit('op', op(1, { path: [], uci: 'e2e4', pos: ['e2e4'] }), 1);
    fixture.detectChanges();
    expect(c.root.children.map(n => n.uci)).toEqual(['e2e4']);
    expect(c.current).toBe(c.root);                         // frei: das eigene Brett bleibt
    expect(fixture.nativeElement.querySelector('app-analysis-move-tree')).not.toBeNull();
  });

  // d16-rk-raum-brett-drehen-in-zugleiste
  it('Brett drehen: Knopf in der Brettzeile, der in der Zugleiste nur im Vollbild', async () => {
    await setup({ guestName: 'Ben' });
    load(dto());
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const before = c.orientation;
    const icon = Array.from(el.querySelectorAll('app-analysis-board button mat-icon')).find(i => i.textContent!.trim() === 'cached')!;
    (icon.closest('button') as HTMLButtonElement).click();
    expect(c.orientation).not.toBe(before);
    const fs = el.querySelector('.controls .flip-fs')!;
    expect(getComputedStyle(fs).display).toBe('none');
    document.documentElement.classList.add('app-fullscreen');
    try { expect(getComputedStyle(fs).display).not.toBe('none'); } finally { document.documentElement.classList.remove('app-fullscreen'); }
  });

  it('ein schwarzer Zug steht in der Anzeige mit „…“ (d16)', async () => {
    await setup({ guestName: 'Ben' });
    load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }] }, pos: ['e2e4', 'e7e5'] }));
    c.goTo(2);
    fixture.detectChanges();
    expect(c.currentLabel).toBe('1…e5');
    expect(fixture.nativeElement.textContent).toContain('1…e5');
  });

  it('Folgen: das Brett springt auf die Stellung des Leiters', async () => {
    await setup({ guestName: 'Ben' });
    load(dto({ canEdit: false }));
    c.setFollow(true);
    FakeEventSource.last().emit('op', op(1, { uci: 'e2e4', pos: ['e2e4'] }), 1);
    expect(uciPath(c.current)).toEqual(['e2e4']);
    expect(c.boardFen).toContain('4P3');
  });

  it('Zuschauer (1.103.0): zieht frei, aber nur bei sich — kein Zug an den Server, Leiste „nur bei dir“', async () => {
    await setup({ guestName: 'Ben' });
    load(dto({ canEdit: false }));
    expect(c.dests.size).toBeGreaterThan(0);
    const before = uciPath(c.current);
    const legal = [...c.dests.entries()][0];
    c.onMove({ orig: legal[0], dest: legal[1][0] });
    http.expectNone(`/api/analysis-rooms/${TOKEN}/ops`);
    expect(uciPath(c.current).length).toBe(before.length + 1);
    expect(c.onLocal).toBeTrue();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('analysisRoom.viewer');
    expect(fixture.nativeElement.querySelector('.local-bar')?.textContent).toContain('analysisRoom.local.onlyYou');
  });

  it('Zuschauer: ein kurzer Satz in der Karte, der Weg zum Mitmachen hinter dem ? (d15-rk-raum-zuschauerkarte-fliesstext)', async () => {
    await setup({ guestName: 'Ben' });
    load(dto({ canEdit: false }));
    fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('.mode-card') as HTMLElement;
    expect(Array.from(card.querySelectorAll('.lead')).map(p => p.textContent!.trim())).toEqual(['analysisRoom.viewOnlyLocal']);
    expect(card.querySelector('.follow-row app-help-hint button')!.getAttribute('aria-label')).toContain('analysisRoom.mode.viewerHint');
  });

  it('höchstens drei Rahmenknöpfe zum Sichern, die Vereinsdatenbank im ⋮ (d15-rk-raum-vier-ausgabeknoepfe)', async () => {
    await setup({ loggedIn: true, frag: `key=${KEY}`, club: true });
    load(dto());
    fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('.io-card') as HTMLElement;
    expect(card.querySelectorAll('.mat-mdc-outlined-button').length).toBe(3);
    expect(card.querySelector('.actions > .save-btn')).not.toBeNull();
    expect(card.querySelector('.more-btn')).not.toBeNull();
    expect(card.textContent).not.toContain('analysis.gameActions.club');
  });

  it('Folgen (1.103.0): eigener Zug löst vom Leiter, „Zurück zum Leiter“ holt die gemeinsame Stellung', async () => {
    await setup({ loggedIn: true, frag: `key=${KEY}` });
    load(dto());
    c.state.follow = true;
    expect(c.state.follows).toBeTrue();
    const legal = [...c.dests.entries()][0];
    c.onMove({ orig: legal[0], dest: legal[1][0] });
    http.expectNone(`/api/analysis-rooms/${TOKEN}/ops`);
    expect(c.state.detached).toBeTrue();
    fixture.detectChanges();
    const btn = fixture.nativeElement.querySelector('.local-bar .rejoin-btn') as HTMLButtonElement;
    expect(btn.textContent).toContain('analysisRoom.local.backLeader');
    btn.click();
    expect(c.state.detached).toBeFalse();
    expect(c.onLocal).toBeFalse();
  });

  it('Bearbeiter zieht: addMove mit Elternweg; die Antwort hebt die Version', async () => {
    await setup({ loggedIn: true, frag: `key=${KEY}` });
    load(dto());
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
    load(dto({ mode: 'shared', tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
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
    // d13-rk-raum-ungueltig-sperrkarte: die gemeinsame „Link ungültig“-Karte mit Weg zum Brett UND zur Startseite
    const card = (fixture.nativeElement as HTMLElement).querySelector('app-share-unavailable.gone-card')!;
    expect(card.textContent).toContain('analysisRoom.notFound');
    expect(Array.from(card.querySelectorAll('a')).map(a => a.getAttribute('href'))).toEqual(['/analysis', '/']);
    expect(fixture.nativeElement.querySelectorAll('h1').length).toBe(1);
  });

  it('Gast ohne Namen: Statuszeile nur „Du schaust zu“, kein Trennpunkt im Text (d13-rk-raum-verwaister-trennpunkt)', async () => {
    await setup();
    load(dto({ canEdit: false }));
    fixture.detectChanges();
    const meta = (fixture.nativeElement as HTMLElement).querySelector('.room-meta')!;
    expect(meta.classList).toContain('rh-dots');
    expect(meta.children.length).toBe(1);
    expect(meta.textContent!.trim()).toBe('analysisRoom.viewer');
  });

  // ── Phase 2 ───────────────────────────────────────────────────────────────────────────────────────────────────────

  it('Kurzzeichen: erster Buchstabe, bei Gleichstand zwei', () => {
    const l = participantLabels([{ id: 'a', name: 'anna' }, { id: 'b', name: 'Alex' }, { id: 'c', name: 'Ben' }, { id: 'd', name: '' }]);
    expect([...l.values()]).toEqual(['AN', 'AL', 'B', '?']);
  });

  it('Marken: die anderen stehen im Zugbaum (Leiter auf der Raumstellung), Klick springt dorthin; im gemeinsamen Brett keine', async () => {
    await setup({ guestName: 'Ben' });
    load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }] }, pos: ['e2e4'] }));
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
    // Ohne Namen = Konto gelöscht: neutrale Angabe in der Liste.
    es.emit('presence', { participants: [{ id: 'cleoCleo0003', name: '', user: false, cursor: [], color: 2 }], leader: null });
    fixture.detectChanges();
    expect(el.querySelector('.person .name')!.textContent).toContain('analysisRoom.deletedAccount');
    es.emit('op', op(1, { kind: 'mode', mode: 'shared', pos: ['e2e4'] }), 1);
    expect(c.markers.size).toBe(0);
  });

  it('Zeichnen: eigene Formen gehen als shapes-Operation an den Server, fremde stehen in ihrer Farbe auf dem Brett', async () => {
    await setup({ loggedIn: true, frag: `key=${KEY}` });
    load(dto({ notes: {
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
    load(dto({ canEdit: false }));
    fixture.detectChanges();
    c.onUserShapes([{ orig: 'e2', dest: 'e4', brush: 'green' }]);
    http.expectNone(`/api/analysis-rooms/${TOKEN}/ops`);
  });

  it('Kommentar, Symbol: Operationen mit dem Weg der Stellung auf dem Brett', async () => {
    await setup({ loggedIn: true, frag: `key=${KEY}` });
    load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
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

  // ── Phase 3 ───────────────────────────────────────────────────────────────────────────────────────────────────────

  it('Engine-Sperre „aus“: Nicht-Leiter ohne Engine-Karte, Balken und „Bewertung zeigen“, die Engine rechnet nicht', async () => {
    const analyze = spyOn(engine, 'analyze').and.callThrough();
    await setup({ guestName: 'Ben' });
    load(dto({ engine: 'off' }));
    c.onEngineToggle(true);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(c.engineActive).toBeFalse();
    expect(el.querySelector('app-analysis-engine-card')).toBeNull();
    expect(el.querySelector('app-eval-peek')).toBeNull();
    expect(el.querySelector('.eval-bar')).toBeNull();
    expect(el.querySelector('app-room-engine-card .locked')).not.toBeNull();
    expect(analyze).not.toHaveBeenCalled();
    // Die Leitung stellt auf „nur Bewertung“: „Bewertung zeigen“ kommt zurück, die Engine-Karte nicht.
    FakeEventSource.last().emit('op', op(1, { kind: 'engine', engine: 'eval' }), 1);
    fixture.detectChanges();
    expect(el.querySelector('app-eval-peek')).not.toBeNull();
    expect(el.querySelector('app-analysis-engine-card')).toBeNull();
    FakeEventSource.last().emit('op', op(2, { kind: 'engine', engine: 'free' }), 2);
    fixture.detectChanges();
    expect(el.querySelector('app-analysis-engine-card')).not.toBeNull();
    expect(analyze).toHaveBeenCalled();
    // Der Balken fluchtet mit dem gezeichneten Brett (begann 24 px darüber, neben der Vollbild-Knopfzeile; UI-Sweep 08.12.).
    await new Promise(r => setTimeout(r, 100));
    const bar = el.querySelector('.eval-bar')!.getBoundingClientRect();
    const board = el.querySelector('cg-board')!.getBoundingClientRect();
    expect(Math.abs(bar.top - board.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(bar.bottom - board.bottom)).toBeLessThanOrEqual(1);
  });

  describe('eigene Engine startet nur bei Änderung von Stellung, Erlaubnis oder Einstellung', () => {
    const line = (depth: number) => ({ multipv: 1, depth, scoreType: 'cp' as const, score: 30, evalText: '+0.30', pvUci: ['e7e5', 'g1f3'] });

    /** Raum auf 1.e4 mit laufender Engine, die schon eine Zeile geliefert hat. */
    async function running(over: Partial<AnalysisRoomDto> = {}) {
      await setup({ guestName: 'Ben', frag: `key=${KEY}` });
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'], ...over }));
      c.onEngineToggle(false);
      const analyze = spyOn(engine, 'analyze').and.callThrough();
      const stop = spyOn(engine, 'stop').and.callThrough();
      c.onEngineToggle(true);
      expect(analyze).toHaveBeenCalledTimes(1);
      engine.analysis$.next({ fen: c.current.fen, depth: 18, lines: [line(18)] });
      expect(c.displayLines.length).toBe(1);
      analyze.calls.reset();
      stop.calls.reset();
      return { analyze, stop, es: FakeEventSource.last() };
    }

    it('Kommentar, Formen und Züge anderswo im Baum: kein Neustart, Linien und Tiefe bleiben stehen', async () => {
      const { analyze, stop, es } = await running();
      es.emit('op', op(1, { kind: 'comment', path: ['e2e4'], pos: ['e2e4'],
        comment: { id: 'c1', path: ['e2e4'], text: 'gut', by: 'leaderLead01', name: 'Anna', at: '2026-12-01T10:00:00Z' } }), 1);
      es.emit('op', op(2, { kind: 'shapes', path: ['e2e4'], pos: ['e2e4'], shapes: [{ o: 'e7', d: 'e5' }], color: 0 }), 2);
      es.emit('op', op(3, { path: [], uci: 'd2d4', pos: ['e2e4'] }), 3);
      expect(c.state.version).toBe(3);
      expect(c.currentComments.length).toBe(1);
      expect(c.shapes.some(x => x.orig === 'e7' && x.dest === 'e5' && x.brush === 'p0')).toBeTrue();
      expect(analyze).not.toHaveBeenCalled();
      expect(stop).not.toHaveBeenCalled();
      expect(c.depth).toBe(18);
      expect(c.displayLines.length).toBe(1);
      expect(c.evalText).toBe('+0.30');
    });

    it('andere Stellung, andere Tiefe und andere Linienzahl starten je einmal neu', async () => {
      const { analyze } = await running();
      c.goToNode(c.root);
      expect(analyze).toHaveBeenCalledOnceWith(START);
      expect(c.displayLines).toEqual([]);
      analyze.calls.reset();
      c.onDepthChange(c.depthSetting + 2);
      expect(analyze).toHaveBeenCalledTimes(1);
      c.onLinesChange(c.linesCount === 1 ? 2 : 1);
      expect(analyze).toHaveBeenCalledTimes(2);
    });

    it('Erlaubnis weg: die Engine hält sofort und die Linien verschwinden; wieder erlaubt: sie startet neu', async () => {
      const { analyze, stop, es } = await running();
      es.emit('op', op(1, { kind: 'engine', engine: 'off', pos: ['e2e4'] }), 1);
      expect(stop).toHaveBeenCalled();
      expect(c.displayLines).toEqual([]);
      expect(analyze).not.toHaveBeenCalled();
      es.emit('op', op(2, { kind: 'engine', engine: 'free', pos: ['e2e4'] }), 2);
      expect(analyze).toHaveBeenCalledTimes(1);
    });

    it('Leitung unter Sperre geht an jemand anderen (nur Anwesenheit): die eigene Engine hält', async () => {
      const { analyze, stop, es } = await running();
      const people = [
        { id: c.state.me, name: 'Ben', user: false, cursor: [], color: 1 }, { id: 'leaderLead01', name: 'Anna', user: false, cursor: [], color: 0 }];
      es.emit('presence', { participants: people, leader: c.state.me });
      es.emit('op', op(1, { kind: 'engine', engine: 'off', leader: c.state.me, pos: ['e2e4'] }), 1);
      expect(c.engineActive).toBeTrue();
      expect(stop).not.toHaveBeenCalled();
      es.emit('presence', { participants: people, leader: 'leaderLead01' });
      expect(c.engineActive).toBeFalse();
      expect(stop).toHaveBeenCalled();
      expect(analyze).not.toHaveBeenCalled();
    });

    it('geteilte Engine: nach einem Kommentar geht der letzte Stand weiter an alle', fakeAsync(() => {
      void setup({ guestName: 'Anna', frag: `key=${KEY}` });
      flush();
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
      c.state.leader = c.state.me;
      c.onEngineToggle(true);
      engine.analysis$.next({ fen: c.current.fen, depth: 20, lines: [line(20)] });
      expect(c.presentView()).withContext('die eigene Engine fürs Publikum').toEqual(jasmine.objectContaining({ depth: 20, lines: c.displayLines, evaluation: c.displayLines[0].evalText }));
      c.setSharing(true);
      FakeEventSource.last().emit('op', op(1, { kind: 'comment', path: ['e2e4'], pos: ['e2e4'], leader: c.state.me,
        comment: { id: 'c1', path: ['e2e4'], text: 'gut', by: 'x', name: 'Ben', at: '2026-12-01T10:00:00Z' } }), 1);
      tick(0);
      const sent = http.expectOne(r => r.body?.op === 'lines');
      expect(sent.request.body.lines.depth).toBe(20);
      sent.flush(null);
      flush();
    }));
  });

  describe('eigene Engine fällt aus', () => {
    /** Raum auf 1.e4; `analyze` scheitert wie im Dienst (Meldung + abgelehntes Promise), solange `broken.on` gilt. */
    function broken() {
      const state = { on: true };
      void setup({ guestName: 'Ben', frag: `key=${KEY}` });
      flush();
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
      c.onEngineToggle(false);
      const analyze = spyOn(engine, 'analyze').and.callFake(() => {
        if (!state.on) return Promise.resolve();
        engine.engineFatalError$.next('Stockfish init timeout');
        return Promise.reject(new Error('Stockfish init timeout'));
      });
      return { state, analyze, es: FakeEventSource.last() };
    }
    const comment = (v: number) => op(v, { kind: 'comment', path: ['e2e4'], pos: ['e2e4'],
      comment: { id: 'c' + v, path: ['e2e4'], text: 'gut', by: 'leaderLead01', name: 'Anna', at: '2026-12-01T10:00:00Z' } });
    const notice = () => (fixture.nativeElement as HTMLElement).querySelector('app-load-error');

    it('Hinweis statt „Berechne…“, genau ein neuer Versuch nach der Pause; Kommentare stoßen keinen an', fakeAsync(() => {
      const { analyze, es } = broken();
      c.onEngineToggle(true);
      flushMicrotasks();
      fixture.detectChanges();
      expect(analyze).toHaveBeenCalledTimes(1);
      expect(notice()?.textContent).toContain('analysis.engineCrashed');
      es.emit('op', comment(1), 1);
      tick(ROOM_ENGINE_RETRY_MS - 1);
      expect(analyze).toHaveBeenCalledTimes(1);
      tick(1);
      expect(analyze).toHaveBeenCalledTimes(2);
      es.emit('op', comment(2), 2);
      tick(ROOM_ENGINE_RETRY_MS * 10);
      fixture.detectChanges();
      expect(analyze).toHaveBeenCalledTimes(2);
      expect(notice()).not.toBeNull();                     // aufgegeben, aber nicht still
      flush();
    }));

    it('der neue Versuch gelingt: Hinweis weg, Linien da', fakeAsync(() => {
      const { state, analyze } = broken();
      c.onEngineToggle(true);
      state.on = false;
      tick(ROOM_ENGINE_RETRY_MS);
      expect(analyze).toHaveBeenCalledTimes(2);
      engine.analysis$.next({ fen: c.current.fen, depth: 9,
        lines: [{ multipv: 1, depth: 9, scoreType: 'cp', score: 30, evalText: '+0.30', pvUci: ['e7e5'] }] });
      fixture.detectChanges();
      expect(notice()).toBeNull();
      expect(c.displayLines.length).toBe(1);
      flush();
    }));

    it('Bewertungsleiste ohne Zeile leer und gestrichelt statt halb voll mit „0.00“; mit Zeile gefüllt (d15-rk-bewertungsleiste-engine-aus)', fakeAsync(() => {
      const { state } = broken();
      const bar = () => {
        fixture.detectChanges();
        const b = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.eval-bar')!;
        return [b.title, b.querySelector<HTMLElement>('.eval-white')?.style.height ?? null, getComputedStyle(b).borderTopStyle];
      };
      const empty = ['analysis.evalPeek.failed', null, 'dashed'];
      c.onEngineToggle(true);
      flushMicrotasks();
      expect(c.engineFailed).toBeTrue();
      expect(bar()).withContext('Engine ausgefallen').toEqual(empty);
      state.on = false;
      c.retryEngine();
      expect(bar()).withContext('Engine an, noch keine Zeile').toEqual(empty);
      engine.analysis$.next({ fen: c.current.fen, depth: 9,
        lines: [{ multipv: 1, depth: 9, scoreType: 'cp', score: 0, evalText: '0.00', pvUci: ['e7e5'] }] });
      expect(bar()).withContext('echtes 0.00').toEqual(['0.00', '50%', 'solid']);
      c.goToNode(c.root);
      expect(bar()).withContext('andere Stellung').toEqual(empty);
      flush();
    }));

    it('andere Stellung und „Erneut versuchen“ starten sofort; aus nimmt Hinweis und Wartezeit weg', fakeAsync(() => {
      const { analyze } = broken();
      c.onEngineToggle(true);
      c.goToNode(c.root);
      expect(analyze).toHaveBeenCalledTimes(2);
      c.retryEngine();
      expect(analyze).toHaveBeenCalledTimes(3);
      expect(c.engineFailed).toBeTrue();
      c.onEngineToggle(false);
      expect(c.engineFailed).toBeFalse();
      tick(ROOM_ENGINE_RETRY_MS);
      expect(analyze).toHaveBeenCalledTimes(3);
      flush();
    }));

    it('ein alter Fehler von einer anderen Seite löst beim Betreten nichts aus', fakeAsync(() => {
      engine.engineFatalError$.next('crash');
      void setup({ guestName: 'Ben', frag: `key=${KEY}` });
      flush();
      expect(c.engineFailed).toBeFalse();
      flush();
    }));
  });

  it('der Leiter behält seine Engine unter Sperre und stellt die Stufe um', async () => {
    await setup({ guestName: 'Anna', frag: `key=${KEY}` });
    load(dto({ engine: 'off' }));
    c.state.leader = c.state.me;
    c.onEngineToggle(true);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-analysis-engine-card')).not.toBeNull();
    expect(c.engineActive).toBeTrue();
    spyOn(TestBed.inject(MatDialog), 'open').and.returnValue({ afterClosed: () => of({ settings: { ...c.roomSettings, engine: 'eval' }, person: null }) } as never);
    (el.querySelector('.rules-btn') as HTMLButtonElement).click();
    const req = http.expectOne(r => r.body?.op === 'rules');
    expect(req.request.body).toEqual(jasmine.objectContaining({ mode: 'free', engine: 'eval', rules: { lead: 'take', follow: 'free', write: 'link' } }));
    req.flush(op(1, { kind: 'rules', engine: 'eval', leader: c.state.me }));
    expect(c.state.engine).toBe('eval');
  });

  it('„Ja, immer“ folgen: kein eigener Zug, kein Blättern, kein Umschalter — nur der Hinweis', async () => {
    await setup({ guestName: 'Ben' });
    load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'], rules: { lead: 'fixed', follow: 'fixed', write: 'link' } }));
    fixture.detectChanges();
    const info = spyOn(TestBed.inject(SnackbarService), 'info');
    c.prev();
    c.onMove({ orig: 'e7', dest: 'e5' });
    expect(uciPath(c.current)).toEqual(['e2e4']);
    expect(info).toHaveBeenCalledTimes(2);
    expect((fixture.nativeElement as HTMLElement).querySelector('.follow-row')).toBeNull();
  });

  it('Regel „Nur die Leitung schreibt“: geführt wird mit vorhandenen Zügen, ein neuer bleibt bei einem selbst', fakeAsync(() => {
    void setup({ guestName: 'Ben', frag: `key=${KEY}` });
    flush();
    load(dto({ mode: 'shared', tree: { n: [{ p: -1, u: 'e2e4' }] }, rules: { lead: 'give', follow: 'loose', write: 'leader' } }));
    c.onMove({ orig: 'e2', dest: 'e4' });
    tick(ROOM_GOTO_MS);
    http.expectOne(r => r.body?.op === 'goto').flush(op(1, { kind: 'goto', mode: 'shared', path: ['e2e4'], pos: ['e2e4'] }));
    c.onMove({ orig: 'e7', dest: 'e5' });
    expect(c.onLocal).toBeTrue();
    http.expectNone(r => r.body?.op === 'addMove');
    flush();
  }));

  it('Regeln ändern: die ausgewählte Person bekommt die Leitung', async () => {
    await setup({ guestName: 'Anna', frag: `key=${KEY}` });
    load(dto({ isOwner: true, owned: true, leader: 'x', rules: { lead: 'give', follow: 'loose', write: 'link' } }));
    c.state.participants = [{ id: 'benBenBen002', name: 'Ben', user: false, cursor: [], editor: true }, { id: 'cleoCleo0003', name: 'Cleo', user: false, cursor: [] }];
    const open = spyOn(TestBed.inject(MatDialog), 'open').and.returnValue(
      { afterClosed: () => of({ settings: { ...c.roomSettings, lead: 'person' }, person: 'benBenBen002' }) } as never);
    c.changeRules();
    expect((open.calls.mostRecent().args[1]!.data as RoomRulesDialogData).people.map(p => p.name)).toEqual(['Ben']);   // Cleo schaut nur zu
    http.expectOne(r => r.body?.op === 'rules').flush(null);
    expect(http.expectOne(r => r.body?.op === 'giveLead').request.body.to).toBe('benBenBen002');
  });

  it('Beenden: erst übernehmen, dann die Leitung holen, das Schreiben sperren und weg', async () => {
    await setup({ guestName: 'Anna', frag: `key=${KEY}` });
    load(dto({ isOwner: true, owned: true, rules: { lead: 'take', follow: 'free', write: 'all' } }));
    fixture.detectChanges();
    const go = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    const end = spyOn(TestBed.inject(RoomEndService), 'end').and.returnValue(of(false));
    const button = (fixture.nativeElement as HTMLElement).querySelector('.end-btn') as HTMLButtonElement;
    button.click();
    http.expectNone(r => r.body?.op === 'rules');
    end.and.returnValue(of(true));
    button.click();
    http.expectOne(r => r.body?.op === 'lead').flush(null);
    expect(http.expectOne(r => r.body?.op === 'rules').request.body.rules).toEqual({ lead: 'fixed', follow: 'free', write: 'leader' });
    expect(go).toHaveBeenCalledWith('/analysis/rooms');
  });

  it('Meine Engine zeigen: gedrosselt (1/s), nur bei neuer Tiefe/neuem Bestzug, mit dem Weg der Stellung; aus = Ende', fakeAsync(() => {
    void setup({ guestName: 'Anna', frag: `key=${KEY}` });
    flush();
    load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
    c.state.leader = c.state.me;
    c.onEngineToggle(true);
    const fen = c.current.fen;
    const line = (depth: number, best: string) => ({ multipv: 1, depth, scoreType: 'cp' as const, score: 30, evalText: '+0.30', pvUci: [best, 'g1f3'] });
    c.setSharing(true);
    engine.analysis$.next({ fen, depth: 10, lines: [line(10, 'e7e5')] });
    tick(0);
    const first = http.expectOne(r => r.body?.op === 'lines');
    expect(first.request.body.lines).toEqual({ path: ['e2e4'], depth: 10, lines: [{ cp: 30, pv: ['e7e5', 'g1f3'] }] });
    first.flush(null);
    engine.analysis$.next({ fen, depth: 11, lines: [line(11, 'e7e5')] });
    engine.analysis$.next({ fen, depth: 12, lines: [line(12, 'c7c5')] });
    tick(500);
    http.expectNone(r => r.body?.op === 'lines');                 // noch keine Sekunde vorbei
    tick(500);
    const second = http.expectOne(r => r.body?.op === 'lines');
    expect(second.request.body.lines.depth).toBe(12);             // nur der neueste Stand
    second.flush(null);
    engine.analysis$.next({ fen, depth: 12, lines: [line(12, 'c7c5')] });
    tick(1500);
    http.expectNone(r => r.body?.op === 'lines');                 // nichts Neues: nichts geschickt
    c.setSharing(false);
    const stop = http.expectOne(r => r.body?.op === 'lines');
    expect(stop.request.body.lines).toBeUndefined();
    stop.flush(null);
    flush();
  }));

  it('Empfänger: „Engine von X“ nur zur selben Stellung, als Pfeil ohne eigene Engine; Ende nimmt die Karte weg', async () => {
    await setup({ guestName: 'Ben' });
    load(dto({ engine: 'off', tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: [] }));
    const es = FakeEventSource.last();
    es.emit('lines', { by: 'leaderLead01', name: 'Anna', path: ['e2e4'], depth: 20, lines: [{ cp: -25, pv: ['c7c5', 'g1f3'] }] });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(c.sharedHere).toBeNull();                               // Ben steht auf der Ausgangsstellung
    expect(c.sharedElsewhere).toBeTrue();
    c.goToNode(c.root.children[0]);
    fixture.detectChanges();
    expect(el.querySelector('app-room-engine-card .card-title')!.textContent).toContain('analysisRoom.engine.sharedTitle');
    expect(el.querySelector('app-room-engine-card .line-eval')!.textContent!.trim()).toBe('-0.25');
    expect(el.querySelector('app-room-engine-card .line-san')!.textContent).toContain('c5');
    expect(c.shapes.some(x => x.orig === 'c7' && x.dest === 'c5')).toBeTrue();
    es.emit('lines', { by: 'leaderLead01', stopped: true });
    fixture.detectChanges();
    expect(c.sharedHere).toBeNull();
    expect(c.shapes.some(x => x.orig === 'c7')).toBeFalse();
  });

  it('Brett übernehmen ist unter Sperre gesperrt, solange die Leitung da ist', async () => {
    await setup({ guestName: 'Ben', frag: `key=${KEY}` });
    load(dto({ engine: 'off' }));
    FakeEventSource.last().emit('presence', { participants: [{ id: 'leaderLead01', name: 'Anna', user: false, cursor: [] }], leader: 'leaderLead01' });
    fixture.detectChanges();
    const btn = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.lead-btn')!;
    expect(btn.disabled).toBeTrue();
    FakeEventSource.last().emit('presence', { participants: [], leader: 'leaderLead01' });
    fixture.detectChanges();
    expect(btn.disabled).toBeFalse();
  });
  describe('eigene Operationen: der Reihe nach, im richtigen Bezug', () => {
    const OPS = `/api/analysis-rooms/${TOKEN}/ops`;
    const ROOM = `/api/analysis-rooms/${TOKEN}`;
    const isOp = (kind: string) => (r: { url: string; body: unknown }) => r.url === OPS && (r.body as { op?: string } | null)?.op === kind;

    it('Folgen: auch nach dem Blättern bleibt ein eigener Zug nur bei einem selbst', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
      c.setFollow(true);
      c.prev();
      expect(c.state.detached).toBeTrue();
      c.onMove({ orig: 'd2', dest: 'd4' });
      http.expectNone(isOp('addMove'));
      expect(c.onLocal).toBeTrue();
      fixture.destroy();
    });

    it('Brett übernehmen aus einer eigenen Erkundung: goto auf den letzten gemeinsamen Zug, nicht mehr gelöst', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
      c.setFollow(true);
      c.onMove({ orig: 'e7', dest: 'e5' });
      expect(c.onLocal).toBeTrue();
      c.takeLead();
      http.expectOne(isOp('lead')).flush(op(1, { kind: 'lead', leader: c.state.me, byId: c.state.me, pos: ['e2e4'] }));
      expect(http.expectOne(isOp('goto')).request.body.path).toEqual(['e2e4']);
      expect(c.state.detached).toBeFalse();
      expect(uciPath(c.current)).withContext('die eigene Linie bleibt auf dem Brett').toEqual(['e2e4', 'e7e5']);
      fixture.destroy();
    });

    it('nach dem Übernehmen aus einer eigenen Linie: Knopf zurück zur geteilten Stellung, der nächste Zug geht an alle', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
      c.setFollow(true);
      c.onMove({ orig: 'e7', dest: 'e5' });
      c.takeLead();
      http.expectOne(isOp('lead')).flush(op(1, { kind: 'lead', leader: c.state.me, byId: c.state.me, pos: ['e2e4'] }));
      const go = http.expectOne(isOp('goto'));
      go.flush(op(2, { kind: 'goto', leader: c.state.me, byId: c.state.me, pos: ['e2e4'], clientOpId: go.request.body.clientOpId }));
      fixture.detectChanges();
      const btn = fixture.nativeElement.querySelector('.local-bar .rejoin-btn') as HTMLButtonElement;
      expect(btn.textContent).toContain('analysisRoom.private.back');
      btn.click();
      fixture.detectChanges();
      expect(uciPath(c.current)).toEqual(['e2e4']);
      expect(fixture.nativeElement.querySelector('.local-bar')).toBeNull();
      c.onMove({ orig: 'c7', dest: 'c5' });
      expect(http.expectOne(isOp('addMove')).request.body).toEqual(jasmine.objectContaining({ path: ['e2e4'], uci: 'c7c5' }));
      fixture.destroy();
    });

    it('zwei schnelle Züge: der zweite geht erst hinaus, wenn der erste beantwortet ist', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto());
      c.onMove({ orig: 'e2', dest: 'e4' });
      c.onMove({ orig: 'e7', dest: 'e5' });
      const first = http.expectOne(isOp('addMove'));
      expect(first.request.body.uci).toBe('e2e4');
      first.flush(op(1, { uci: 'e2e4', byId: c.state.me, clientOpId: first.request.body.clientOpId }));
      const second = http.expectOne(isOp('addMove'));
      expect(second.request.body).toEqual(jasmine.objectContaining({ path: ['e2e4'], uci: 'e7e5' }));
      fixture.destroy();
    });

    it('scheitert ein Zug, fallen die wartenden Folgezüge mit ihm weg', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto());
      c.onMove({ orig: 'e2', dest: 'e4' });
      c.onMove({ orig: 'e7', dest: 'e5' });
      http.expectOne(isOp('addMove')).flush(null, { status: 503, statusText: 'x' });
      http.expectNone(isOp('addMove'));
      http.expectOne(ROOM).flush(dto());
      http.expectNone(isOp('addMove'));
      expect(c.root.children.length).toBe(0);
      expect(c.state.pending).toBe(0);
      fixture.destroy();
    });

    it('eine Operation ohne Antwort hält die nächsten nicht auf', fakeAsync(() => {
      void setup({ loggedIn: true, frag: `key=${KEY}` });
      flush();
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: [] }));
      c.addComment('eins');
      c.addComment('zwei');
      expect(http.expectOne(isOp('comment')).request.body.text).toBe('eins');
      tick(ROOM_OP_TIMEOUT_MS);
      http.expectOne(ROOM).flush(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: [] }));
      expect(http.expectOne(isOp('comment')).request.body.text).toBe('zwei');
      fixture.destroy();
      flush();
    }));

    it('scheitern Zug und Neuladen, holt das nächste Lebenszeichen des Stroms den Vollstand', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto());
      c.onMove({ orig: 'e2', dest: 'e4' });
      http.expectOne(isOp('addMove')).flush(null, { status: 503, statusText: 'x' });
      http.expectOne(ROOM).flush(null, { status: 503, statusText: 'x' });
      expect(c.root.children.length).toBe(1);
      FakeEventSource.last().emit('presence', { participants: [], leader: null });
      http.expectOne(ROOM).flush(dto());
      expect(c.root.children.length).toBe(0);
      FakeEventSource.last().emit('presence', { participants: [], leader: null });
      http.expectNone(ROOM);
      fixture.destroy();
    });

    it('Privat ausprobieren gleich nach dem Blättern: geteilt wird die Stelle vor dem Einschalten', fakeAsync(() => {
      void setup({ loggedIn: true, frag: `key=${KEY}` });
      flush();
      load(dto({ mode: 'shared', tree: { n: [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }] }, pos: ['e2e4', 'e7e5'] }));
      c.prev();
      c.setPrivate(true);
      expect(http.expectOne(isOp('goto')).request.body.path).toEqual(['e2e4']);
      c.onMove({ orig: 'c7', dest: 'c5' });
      tick(ROOM_GOTO_MS + 100);
      http.expectNone(isOp('goto'));
      fixture.destroy();
      flush();
    }));

    it('nach dem Verlassen: die späte Antwort eines Zugs startet die Engine nicht', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto());
      c.onEngineToggle(true);
      c.onMove({ orig: 'e2', dest: 'e4' });
      const req = http.expectOne(isOp('addMove'));
      fixture.destroy();
      const analyze = spyOn(engine, 'analyze').and.callThrough();
      req.flush(op(1, { uci: 'e2e4', byId: c.state.me, clientOpId: req.request.body.clientOpId }));
      expect(analyze).not.toHaveBeenCalled();
    });

    it('nach dem Verlassen: weder die Antwort des Ladens noch die des Beitritts öffnet einen Strom', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      http.expectOne(ROOM).flush(dto());
      expect(FakeEventSource.all.length).toBe(0);
      fixture.destroy();
      joinOk();
      expect(FakeEventSource.all.length).toBe(0);
    });

    it('Raum gelöscht: die Karte erscheint, der Strom ist zu und die Engine hält', async () => {
      await setup({ guestName: 'Ben' });
      load(dto());
      const stop = spyOn(engine, 'stop').and.callThrough();
      FakeEventSource.last().emit('gone', {});
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('app-share-unavailable.gone-card')?.textContent).toContain('analysisRoom.notFound');
      expect(FakeEventSource.last().closed).toBeTrue();
      expect(stop).toHaveBeenCalled();
      fixture.destroy();
    });
  });

  describe('Privat ausprobieren (1.104.0)', () => {
    const OPS = `/api/analysis-rooms/${TOKEN}/ops`;

    async function asLeader(): Promise<void> {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
      c.state.leader = c.state.me;
      fixture.detectChanges();
    }

    it('Umschalter: Flag an den Server, Züge und Blättern bleiben lokal, die anderen sehen nichts', fakeAsync(() => {
      void asLeader();
      flush();
      const toggle = fixture.nativeElement.querySelector('.private-toggle');
      expect(toggle).not.toBeNull();
      c.setPrivate(true);
      const flag = http.expectOne(r => r.url === OPS && r.body?.op === 'cursor');
      expect(flag.request.body).toEqual(jasmine.objectContaining({ private: true, path: ['e2e4'] }));
      flag.flush(null);
      c.onMove({ orig: 'e7', dest: 'e5' });
      c.prev();
      c.next();
      tick(ROOM_GOTO_MS + 2000);
      http.expectNone(OPS);
      expect(c.onLocal).toBeTrue();
      expect(c.state.roomPos).toEqual(['e2e4']);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.private-bar .share-line-btn')?.textContent).toContain('analysisRoom.private.shareLine');
      flush();
    }));

    it('„Diese Linie teilen“: Zug für Zug addMove ab dem geteilten Knoten, danach goto dorthin', fakeAsync(() => {
      void asLeader();
      flush();
      c.setPrivate(true);
      http.expectOne(r => r.body?.op === 'cursor').flush(null);
      c.onMove({ orig: 'e7', dest: 'e5' });
      c.onMove({ orig: 'g1', dest: 'f3' });
      c.sharePrivateLine();
      const m1 = http.expectOne(r => r.body?.op === 'addMove');
      expect(m1.request.body).toEqual(jasmine.objectContaining({ path: ['e2e4'], uci: 'e7e5' }));
      m1.flush(op(1, { path: ['e2e4'], uci: 'e7e5', leader: c.state.me, byId: c.state.me, pos: ['e2e4', 'e7e5'] }));
      const m2 = http.expectOne(r => r.body?.op === 'addMove');
      expect(m2.request.body).toEqual(jasmine.objectContaining({ path: ['e2e4', 'e7e5'], uci: 'g1f3' }));
      m2.flush(op(2, { path: ['e2e4', 'e7e5'], uci: 'g1f3', leader: c.state.me, byId: c.state.me, pos: ['e2e4', 'e7e5', 'g1f3'] }));
      const go = http.expectOne(r => r.body?.op === 'goto');
      expect(go.request.body.path).toEqual(['e2e4', 'e7e5', 'g1f3']);
      go.flush(op(3, { kind: 'goto', path: go.request.body.path, leader: c.state.me, byId: c.state.me, pos: go.request.body.path,
        clientOpId: go.request.body.clientOpId }));
      http.expectOne(r => r.body?.op === 'cursor' && r.body?.private === false).flush(null);
      expect(c.state.privateTry).toBeFalse();
      expect(c.onLocal).toBeFalse();
      expect(uciPath(c.current)).toEqual(['e2e4', 'e7e5', 'g1f3']);
      flush();
      http.match(OPS).forEach(r => r.flush(null));
    }));

    it('Zurück zur geteilten Stellung ohne private Züge: ohne Rückfrage, Flag aus', fakeAsync(() => {
      void asLeader();
      flush();
      c.setPrivate(true);
      http.expectOne(r => r.body?.op === 'cursor').flush(null);
      c.prev();
      c.backToShared();
      expect(c.state.privateTry).toBeFalse();
      expect(uciPath(c.current)).toEqual(['e2e4']);
      http.expectOne(r => r.body?.op === 'cursor' && r.body?.private === false).flush(null);
      flush();
      http.match(OPS).forEach(r => r.flush(null));
    }));

    it('geteilte Engine pausiert privat (Teilen-Ende an den Server, keine Linien) und läuft danach weiter', fakeAsync(() => {
      void asLeader();
      flush();
      c.onEngineToggle(true);
      c.setSharing(true);
      c.setPrivate(true);
      http.expectOne(r => r.body?.op === 'cursor').flush(null);
      const pause = http.expectOne(r => r.body?.op === 'lines');
      expect(pause.request.body.lines).toBeUndefined();
      pause.flush(null);
      const line = { multipv: 1, depth: 14, scoreType: 'cp' as const, score: 30, evalText: '+0.30', pvUci: ['e7e5', 'g1f3'] };
      engine.analysis$.next({ fen: c.current.fen, depth: 14, lines: [line] });
      tick(2000);
      http.expectNone(r => r.body?.op === 'lines');
      expect(c.sharing).toBeTrue();
      c.backToShared();
      http.expectOne(r => r.body?.op === 'cursor').flush(null);
      engine.analysis$.next({ fen: c.current.fen, depth: 15, lines: [line] });
      tick(1000);
      expect(http.expectOne(r => r.body?.op === 'lines').request.body.lines.path).toEqual(['e2e4']);
      flush();
      http.match(OPS).forEach(r => r.flush(null));
    }));

    it('Baumaktionen auf gemeinsamen Zügen: nur ein Hinweis, der gemeinsame Baum bleibt', fakeAsync(() => {
      void setup({ loggedIn: true, frag: `key=${KEY}` });
      flush();
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }, { p: -1, u: 'd2d4' }] }, pos: ['e2e4'] }));
      c.state.leader = c.state.me;
      c.setPrivate(true);
      http.expectOne(r => r.body?.op === 'cursor').flush(null);
      const info = spyOn(TestBed.inject(SnackbarService), 'info');
      const d4 = c.root.children[1];
      for (const kind of ['delete', 'promote', 'mainline'] as const) c.onTreeAction({ kind, node: d4 });
      http.expectNone(OPS);
      expect(info.calls.allArgs().map(a => a[0])).toEqual(Array(3).fill('analysisRoom.local.treeLocked'));
      expect(c.root.children.map(n => n.uci)).toEqual(['e2e4', 'd2d4']);
      flush();
    }));

    it('Baumaktionen auf eigenen Zügen: wie gewohnt, nur örtlich', fakeAsync(() => {
      void asLeader();
      flush();
      c.setPrivate(true);
      http.expectOne(r => r.body?.op === 'cursor').flush(null);
      const info = spyOn(TestBed.inject(SnackbarService), 'info');
      const e4 = c.root.children[0];
      c.onMove({ orig: 'e7', dest: 'e5' });
      c.prev();
      c.onMove({ orig: 'c7', dest: 'c5' });
      c.prev();
      c.onMove({ orig: 'e7', dest: 'e6' });
      c.onTreeAction({ kind: 'promote', node: e4.children[1] });
      expect(e4.children.map(n => n.uci)).toEqual(['c7c5', 'e7e5', 'e7e6']);
      c.onTreeAction({ kind: 'mainline', node: e4.children[2] });
      expect(e4.children.map(n => n.uci)).toEqual(['e7e6', 'c7c5', 'e7e5']);
      for (const n of [...e4.children]) c.onTreeAction({ kind: 'delete', node: n });
      expect(e4.children).toEqual([]);
      expect(c.current).toBe(e4);
      expect(c.state.hasLocal).toBeFalse();   // nichts mehr zu verwerfen: „Zurück“ fragt nicht nach
      expect(info).not.toHaveBeenCalled();
      http.expectNone(OPS);
      flush();
    }));

    it('wer sich vom Leiter gelöst hat, ändert den gemeinsamen Baum erst nach dem Zurück wieder', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
      c.setFollow(true);
      c.prev();
      expect(c.state.detached).toBeTrue();
      const info = spyOn(TestBed.inject(SnackbarService), 'info');
      c.onTreeAction({ kind: 'delete', node: c.root.children[0] });
      expect(info).toHaveBeenCalledOnceWith('analysisRoom.local.treeLocked');
      expect(http.match(r => r.body?.op === 'remove').length).toBe(0);
      c.rejoin();
      c.onTreeAction({ kind: 'delete', node: c.root.children[0] });
      expect(http.match(r => r.body?.op === 'remove').length).toBe(1);
    });

    it('Folgen, blättern, dann „Frei“: Züge und Baumaktionen gelten wieder für alle', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
      c.setFollow(true);
      c.prev();
      expect(c.state.detached).toBeTrue();
      c.setFollow(false);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.local-bar')).toBeNull();
      c.onMove({ orig: 'd2', dest: 'd4' });
      expect(c.onLocal).toBeFalse();
      const move = http.expectOne(r => r.body?.op === 'addMove');
      expect(move.request.body).toEqual(jasmine.objectContaining({ path: [], uci: 'd2d4' }));
      move.flush(null);
      const info = spyOn(TestBed.inject(SnackbarService), 'info');
      c.onTreeAction({ kind: 'delete', node: c.root.children[0] });
      expect(http.expectOne(r => r.body?.op === 'remove').request.body.path).toEqual(['e2e4']);
      expect(info).not.toHaveBeenCalled();
    });

    it('Folgen, eigener Zug, dann „Frei“: die eigene Linie bleibt örtlich, der Weg zurück steht da, daneben wird geteilt', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
      c.setFollow(true);
      c.onMove({ orig: 'e7', dest: 'e5' });
      c.setFollow(false);
      c.onMove({ orig: 'g1', dest: 'f3' });
      expect(c.onLocal).toBeTrue();
      expect(http.match(r => r.body?.op === 'addMove').length).toBe(0);
      fixture.detectChanges();
      (fixture.nativeElement.querySelector('.local-bar .rejoin-btn') as HTMLButtonElement).click();
      expect(c.state.hasLocal).toBeFalse();
      expect(c.currentPath).toEqual(['e2e4']);
      c.onMove({ orig: 'c7', dest: 'c5' });
      expect(http.expectOne(r => r.body?.op === 'addMove').request.body.uci).toBe('c7c5');
    });

    it('Leitung beim privaten Ausprobieren abgegeben: eigene Züge bleiben bis zum Zurück örtlich', async () => {
      await setup({ loggedIn: true, frag: `key=${KEY}` });
      load(dto({ tree: { n: [{ p: -1, u: 'e2e4' }] }, pos: ['e2e4'] }));
      c.state.leader = c.state.me;
      c.setPrivate(true);
      FakeEventSource.last().emit('op', op(1, { kind: 'lead', pos: ['e2e4'] }), 1);
      expect(c.state.detached).toBeTrue();
      c.onMove({ orig: 'e7', dest: 'e5' });
      expect(c.onLocal).toBeTrue();
      expect(http.match(r => r.body?.op === 'addMove').length).toBe(0);
    });

    it('Folgende: Hinweis „probiert privat“, Kennzeichen in der Liste', async () => {
      await setup({ guestName: 'Ben' });
      load(dto());
      const es = FakeEventSource.last();
      es.emit('presence', { participants: [{ id: 'leaderLead01', name: 'Anna', user: false, cursor: [] }], leader: 'leaderLead01' });
      es.emit('cursor', { id: 'leaderLead01', path: [], private: true });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.leader-private')?.textContent).toContain('analysisRoom.private.leaderBusy');
      expect(fixture.nativeElement.querySelector('.private-badge')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.private-toggle')).toBeNull();
    });
  });

  // Design-Durchsicht d14 (DESIGN 5.12, 3.2): gemessen im Testfenster 1400 × 900.
  describe('Maße der Raumseite (d14)', () => {
    const el = () => fixture.nativeElement as HTMLElement;
    const rect = (sel: string) => el().querySelector(sel)!.getBoundingClientRect();
    function show(d: AnalysisRoomDto): void {
      document.body.appendChild(el());
      load(d);
      fixture.detectChanges();
    }
    afterEach(() => el().remove());

    it('Leiste und Seitenspalte enden an derselben Kante', async () => {
      await setup({ guestName: 'Ben' });
      show(dto());
      expect(Math.abs(rect('app-room-bar').right - rect('.body').right)).toBeLessThanOrEqual(1);
    });

    it('nichts zu zeigen: die Raum-Engine-Karte nimmt keinen Platz', async () => {
      await setup({ guestName: 'Ben' });
      show(dto({ canEdit: false }));
      expect(el().querySelector('app-room-engine-card')?.getBoundingClientRect().height ?? 0).toBe(0);
    });

    it('Tasten: 2 öffnet den Reiter „Raum“, 1 die Züge, e schaltet die eigene Engine', async () => {
      await setup({ guestName: 'Ben' });
      show(dto());
      const press = (key: string) => c.onKey(new KeyboardEvent('keydown', { key }));
      press('2');
      fixture.detectChanges();
      expect(rect('.people').height).toBeGreaterThan(0);
      press('1');
      expect(c.tabs.movesShown()).toBeTrue();
      const on = c.engineOn;
      press('e');
      expect(c.engineOn).toBe(!on);
    });

    it('für die Leitung steht die Raum-Engine-Karte da', async () => {
      await setup({ guestName: 'Ben' });
      show(dto({ canEdit: true, leader: localStorage.getItem(ROOM_PID_KEY) }));
      expect(rect('app-room-engine-card').height).toBeGreaterThan(0);
    });

    it('„Raum betreten“ steht mittig zum Namensfeld', async () => {
      await setup();
      show(dto());
      const mid = (r: DOMRect) => r.top + r.height / 2;
      expect(Math.abs(mid(rect('.name-form .mat-mdc-text-field-wrapper')) - mid(rect('.name-form button')))).toBeLessThanOrEqual(1);
    });
  });
});
