import { AnalysisRoomState, deepestOnPath, nodeAtUciPath, uciPath } from './analysis-room-state';
import { AnalysisRoomDto, RoomOpEvent } from './analysis-room.models';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const ME = 'meMeMeMe01';
const OTHER = 'otherOther02';

function room(over: Partial<AnalysisRoomDto> = {}): AnalysisRoomDto {
  return {
    token: 'AbCdEfGhIj', startFen: START, tree: { n: [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }] }, version: 3, mode: 'free',
    leader: OTHER, pos: ['e2e4'], lastMoveBy: null, canEdit: true, isOwner: false, ...over,
  };
}

function op(v: number, over: Partial<RoomOpEvent> = {}): RoomOpEvent {
  return { v, kind: 'addMove', path: [], uci: null, mode: 'free', leader: OTHER, pos: ['e2e4'], by: 'Ben', byId: OTHER,
    clientOpId: null, lastMoveBy: 'Ben', ...over };
}

describe('AnalysisRoomState', () => {
  it('load: Baum, Version, Modus; startet auf der gemeinsamen Stellung', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room());
    expect(s.version).toBe(3);
    expect(uciPath(s.current)).toEqual(['e2e4']);
    expect(s.root.children[0].children[0].uci).toBe('e7e5');
    expect(s.follows).toBeFalse();            // neue Räume: frei
    expect(s.drives).toBeFalse();             // nicht Leiter
  });

  it('apply: Zug eines anderen kommt in den Baum, eigene Stelle bleibt im freien Modus', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room());
    s.model.goToNode(s.root);
    expect(s.apply(op(4, { path: ['e2e4', 'e7e5'], uci: 'g1f3', pos: ['e2e4', 'e7e5', 'g1f3'] }))).toBe('applied');
    expect(nodeAtUciPath(s.root, ['e2e4', 'e7e5', 'g1f3'])).not.toBeNull();
    expect(s.current).toBe(s.root);
    expect(s.lastMoveBy).toBe('Ben');
  });

  it('apply: doppelte Ereignisse = stale, übersprungene Version = gap', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room());
    expect(s.apply(op(3))).toBe('stale');
    expect(s.apply(op(5))).toBe('gap');
    expect(s.version).toBe(3);
  });

  it('Folgen: springt auf die Stellung des Leiters; als Leiter folgt man nie sich selbst', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room());
    s.model.goToNode(s.root);
    s.follow = true;
    expect(s.syncPosition()).toBeTrue();
    expect(uciPath(s.current)).toEqual(['e2e4']);
    s.apply(op(4, { kind: 'goto', path: ['e2e4', 'e7e5'], pos: ['e2e4', 'e7e5'] }));
    expect(uciPath(s.current)).toEqual(['e2e4', 'e7e5']);
    s.apply(op(5, { kind: 'lead', leader: ME, pos: ['e2e4', 'e7e5'] }));
    expect(s.isLeader).toBeTrue();
    expect(s.follows).toBeFalse();
    expect(s.drives).toBeTrue();
  });

  it('gemeinsames Brett: alle folgen; eigene unbestätigte Bewegung wird nicht überschrieben, danach gilt der Server', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room({ mode: 'shared' }));
    expect(s.follows).toBeTrue();
    expect(s.drives).toBeTrue();              // Bearbeiter fahren im gemeinsamen Brett
    s.model.goToNode(s.root);                 // eigene Bewegung …
    s.addPending('mine');
    s.apply(op(4, { mode: 'shared', kind: 'goto', path: ['e2e4', 'e7e5'], pos: ['e2e4', 'e7e5'] }));
    expect(s.current).toBe(s.root);           // … bleibt, solange offen
    s.resolvePending('mine');
    expect(uciPath(s.current)).toEqual(['e2e4', 'e7e5']);   // letzter Stand des Servers gewinnt
  });

  it('eigene Bestätigung (clientOpId) löst das Offene', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room({ mode: 'shared' }));
    s.addPending('c1');
    s.apply(op(4, { mode: 'shared', path: ['e2e4', 'e7e5'], uci: 'g1f3', pos: ['e2e4', 'e7e5', 'g1f3'], byId: ME, clientOpId: 'c1' }));
    expect(s.pending).toBe(0);
    expect(uciPath(s.current)).toEqual(['e2e4', 'e7e5', 'g1f3']);
  });

  it('Zuschauer im gemeinsamen Brett navigieren nicht', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room({ mode: 'shared', canEdit: false }));
    expect(s.canNavigate).toBeFalse();
    expect(s.drives).toBeFalse();
  });

  it('remove: eigene Stelle im gelöschten Teilbaum rückt auf den Elternknoten; promote ändert die Reihenfolge', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room({ tree: { n: [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }, { p: 0, u: 'c7c5' }] } }));
    s.model.goToNode(nodeAtUciPath(s.root, ['e2e4', 'c7c5'])!);
    s.apply(op(4, { kind: 'promote', path: ['e2e4', 'c7c5'] }));
    expect(s.root.children[0].children[0].uci).toBe('c7c5');
    s.apply(op(5, { kind: 'remove', path: ['e2e4', 'c7c5'] }));
    expect(uciPath(s.current)).toEqual(['e2e4']);
    expect(nodeAtUciPath(s.root, ['e2e4', 'c7c5'])).toBeNull();
  });

  it('deepestOnPath bleibt am letzten vorhandenen Knoten stehen', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room());
    expect(uciPath(deepestOnPath(s.root, ['e2e4', 'd7d5', 'e4d5']))).toEqual(['e2e4']);
  });

  it('Anwesende und Stelle', () => {
    const s = new AnalysisRoomState(ME);
    s.setParticipants([{ id: OTHER, name: 'Ben', user: false, cursor: [] }], OTHER);
    s.setCursor(OTHER, ['e2e4']);
    expect(s.participants[0].cursor).toEqual(['e2e4']);
  });
});
