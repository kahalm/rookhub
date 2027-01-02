import { AnalysisRoomState } from './analysis-room-state';
import { AnalysisRoomDto, RoomOpEvent, RoomRules } from './analysis-room.models';
import { DEFAULT_ROOM_SETTINGS, ROOM_RULES_KEY, RoomSettings, rulesRequest, settingsOf, storedRoomSettings } from './room-rules';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const ME = 'meMeMeMe01', OTHER = 'otherOther02';

function state(rules: Partial<RoomRules>, over: Partial<AnalysisRoomDto> = {}): AnalysisRoomState {
  const s = new AnalysisRoomState(ME);
  s.load({
    token: 'T', startFen: START, tree: { n: [{ p: -1, u: 'e2e4' }] }, version: 1, mode: 'free', leader: OTHER, pos: ['e2e4'], lastMoveBy: null,
    canEdit: true, isOwner: false, owned: true, rules: { lead: 'give', follow: 'loose', write: 'link', ...rules }, ...over,
  });
  return s;
}

describe('Regeln des Analyseraums', () => {
  afterEach(() => localStorage.removeItem(ROOM_RULES_KEY));

  it('Dialog → Server: alle + folgen = gemeinsames Brett, alle + frei = Leitung frei nehmbar', () => {
    const of = (p: Partial<RoomSettings>) => { const r = rulesRequest({ ...DEFAULT_ROOM_SETTINGS, ...p }); return [r.mode, r.rules.lead, r.rules.follow]; };
    expect(of({})).toEqual(['free', 'give', 'loose']);
    expect(of({ passOn: false })).toEqual(['free', 'fixed', 'loose']);
    expect(of({ lead: 'all', follow: 'fixed' })).toEqual(['shared', 'take', 'fixed']);
    expect(of({ lead: 'all', follow: 'free' })).toEqual(['free', 'take', 'free']);
  });

  it('Server → Dialog: wer führt, aus Sicht des Lesers', () => {
    expect(settingsOf(state({})).lead).toBe('person');
    expect(settingsOf(state({}, { leader: ME })).lead).toBe('me');
    expect(settingsOf(state({ lead: 'take' })).lead).toBe('all');
    expect(settingsOf(state({ lead: 'take', follow: 'free' }, { mode: 'shared' }))).toEqual(jasmine.objectContaining({ lead: 'all', follow: 'loose' }));
  });

  it('Gespeichertes: Unbekanntes fällt auf die Vorgabe', () => {
    expect(storedRoomSettings()).toEqual(DEFAULT_ROOM_SETTINGS);
    localStorage.setItem(ROOM_RULES_KEY, JSON.stringify({ lead: 'niemand', engine: 'eval', passOn: false }));
    expect(storedRoomSettings()).toEqual({ ...DEFAULT_ROOM_SETTINGS, engine: 'eval', passOn: false });
  });

  it('Räume von vor den Regeln bleiben, wie sie waren', () => {
    const s = state({}, { rules: undefined, owned: undefined });
    expect([s.follow, s.canEdit, s.leadLocked, s.mustFollow]).toEqual([false, true, false, false]);
  });

  it('„Ja, dürfen sich lösen“: folgt von Anfang an, ein Vollstand danach stellt eine eigene Wahl nicht zurück', () => {
    const s = state({ follow: 'loose' });
    expect([s.follow, s.mustFollow]).toEqual([true, false]);
    s.follow = false;
    const evt: RoomOpEvent = { v: 2, kind: 'addMove', path: ['e2e4'], uci: 'e7e5', mode: 'free', leader: OTHER, pos: ['e2e4'], by: 'Ben', byId: OTHER, clientOpId: null, lastMoveBy: 'Ben', rules: s.rules };
    s.apply(evt);
    expect(s.follow).toBeFalse();
    s.apply({ ...evt, v: 3, kind: 'rules', uci: null, path: [], rules: { ...s.rules, follow: 'fixed' } });
    expect([s.follow, s.mustFollow]).toEqual([true, true]);
  });

  it('auf „Ja, immer“ umgestellt: eigene Züge sind weg, das Brett steht bei der Leitung', () => {
    const s = state({ follow: 'free' });
    s.follow = true;
    s.detached = true;
    s.playLocal(s.current, 'c7c5');
    s.apply({ v: 2, kind: 'rules', path: [], uci: null, mode: 'free', leader: OTHER, pos: ['e2e4'], by: 'A', byId: OTHER, clientOpId: null, lastMoveBy: null, rules: { ...s.rules, follow: 'fixed' } });
    expect([s.detached, s.hasLocal]).toEqual([false, false]);
    expect(s.current.uci).toBe('e2e4');
  });

  it('Rechte: Schreiben je Regel, Führen unabhängig davon, Regeln ändern', () => {
    expect(state({ write: 'leader' }).canEdit).toBeFalse();
    expect(state({ write: 'leader' }, { leader: ME }).canEdit).toBeTrue();
    expect(state({ write: 'leader' }, { mode: 'shared' }).drives).toBeTrue();
    expect(state({ write: 'all' }, { canEdit: false }).canEdit).toBeTrue();
    expect(state({ write: 'link' }, { canEdit: false }).canEdit).toBeFalse();
    expect(state({ lead: 'give' }, { leader: ME }).canManage).toBeTrue();
    expect(state({ lead: 'fixed' }, { leader: ME }).canManage).toBeFalse();
    expect(state({ lead: 'fixed' }, { isOwner: true }).canManage).toBeTrue();
  });

  it('Leitung nehmen: nur bei „Alle führen“, sonst Besitzer — im Raum ohne Besitzer, wenn sie weg ist', () => {
    expect(state({ lead: 'give' }).leadLocked).toBeTrue();
    expect(state({ lead: 'give' }, { isOwner: true }).leadLocked).toBeFalse();
    expect(state({ lead: 'take' }).leadLocked).toBeFalse();
    const guest = state({ lead: 'give' }, { owned: false });
    expect(guest.leadLocked).toBeFalse();
    guest.participants = [{ id: OTHER, name: 'Ben', user: false, cursor: [] }];
    expect(guest.leadLocked).toBeTrue();
  });
});
