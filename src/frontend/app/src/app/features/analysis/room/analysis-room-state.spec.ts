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

  it('Zuschauer im gemeinsamen Brett folgen, lösen sich mit eigenen Zügen und kommen zurück (1.103.0)', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room({ mode: 'shared', canEdit: false, pos: ['e2e4'] }));
    expect(s.drives).toBeFalse();
    expect(s.follows).toBeTrue();
    s.detached = true;
    expect(s.follows).toBeFalse();
    const local = s.playLocal(s.current, 'c7c5')!;
    expect(s.isLocal(local)).toBeTrue();
    expect(s.sharedAncestor(local)).toBe(nodeAtUciPath(s.root, ['e2e4'])!);
    s.playLocal(local, 'g1f3');
    expect(uciPath(s.current)).toEqual(['e2e4', 'c7c5', 'g1f3']);
    // Fremder Zug an einer gemeinsamen Stelle kommt an, die eigene Stelle bleibt.
    s.apply(op(4, { mode: 'shared', kind: 'addMove', path: ['e2e4'], uci: 'e7e5', pos: ['e2e4', 'e7e5'] }));
    expect(uciPath(s.current)).toEqual(['e2e4', 'c7c5', 'g1f3']);
    s.rejoin();
    expect(s.detached).toBeFalse();
    expect(uciPath(s.current)).toEqual(['e2e4', 'e7e5']);
    expect(nodeAtUciPath(s.root, ['e2e4', 'c7c5'])).toBeNull();
  });

  it('lokaler Zug, den danach jemand teilt, wird gemeinsam', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room({ canEdit: false }));
    const local = s.playLocal(s.root, 'd2d4')!;
    expect(s.isLocal(local)).toBeTrue();
    s.apply(op(4, { kind: 'addMove', path: [], uci: 'd2d4', byId: OTHER }));
    expect(s.isLocal(nodeAtUciPath(s.root, ['d2d4'])!)).toBeFalse();
  });

  it('Umbenennen kommt als Ereignis „title“ an', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room());
    s.apply(op(4, { kind: 'title', title: 'Neu' }));
    expect(s.title).toBe('Neu');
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

  // ── Phase 2: Anmerkungen ──────────────────────────────────────────────────────────────────────────────────────────

  const comment = (id: string, path: string[], text: string, by = OTHER, name = 'Ben') =>
    ({ id, path, text, by, name, at: '2026-12-01T10:00:00Z', edited: null });

  it('load: Kommentare landen zusammengefasst am Knoten, Farben aus dem Vollstand', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room({ notes: { comments: [comment('c1', ['e2e4'], 'Zentrum'), comment('c2', ['e2e4'], 'ja', ME, 'Ich')],
      shapes: [{ path: ['e2e4'], by: OTHER, color: 3, shapes: [{ o: 'e7', d: 'e5' }] }], colors: { [OTHER]: 3, [ME]: 0 } } }));
    expect(nodeAtUciPath(s.root, ['e2e4'])!.comment).toBe('Ben: Zentrum | Ich: ja');
    expect(s.commentsAt(['e2e4']).length).toBe(2);
    expect(s.shapesAt(['e2e4'])[0].shapes).toEqual([{ o: 'e7', d: 'e5' }]);
    expect(s.colorOf(OTHER)).toBe(3);
  });

  it('apply: Symbol, Kommentar anlegen/ändern/löschen', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room());
    const e4 = () => nodeAtUciPath(s.root, ['e2e4'])!;
    s.apply(op(4, { kind: 'glyph', path: ['e2e4'], glyph: '!?' }));
    expect(e4().glyph).toBe('!?');
    s.apply(op(5, { kind: 'comment', path: ['e2e4'], comment: comment('c1', ['e2e4'], 'gut') }));
    expect(e4().comment).toBe('Ben: gut');
    s.apply(op(6, { kind: 'editComment', path: ['e2e4'], comment: { ...comment('c1', ['e2e4'], 'besser'), edited: 'x' } }));
    expect(e4().comment).toBe('Ben: besser');
    expect(s.comments.length).toBe(1);
    s.apply(op(7, { kind: 'deleteComment', path: ['e2e4'], commentId: 'c1' }));
    expect(e4().comment).toBeUndefined();
    s.apply(op(8, { kind: 'glyph', path: ['e2e4'], glyph: null }));
    expect(e4().glyph).toBeUndefined();
  });

  it('apply: Formen je Teilnehmer, alle löschen, Löschen des Knotens räumt Kommentare und Formen', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room());
    s.apply(op(4, { kind: 'shapes', path: ['e2e4'], shapes: [{ o: 'd5' }], color: 2 }));
    s.apply(op(5, { kind: 'shapes', path: ['e2e4', 'e7e5'], byId: ME, shapes: [{ o: 'g1', d: 'f3' }], color: 0 }));
    s.apply(op(6, { kind: 'comment', path: ['e2e4', 'e7e5'], comment: comment('c1', ['e2e4', 'e7e5'], 'weg') }));
    expect(s.colorOf(OTHER)).toBe(2);
    expect(s.shapesAt(['e2e4']).length).toBe(1);
    s.apply(op(7, { kind: 'clearShapes', path: ['e2e4'] }));
    expect(s.shapesAt(['e2e4'])).toEqual([]);
    s.apply(op(8, { kind: 'remove', path: ['e2e4', 'e7e5'] }));
    expect(s.shapeSets).toEqual([]);
    expect(s.comments).toEqual([]);
  });

  it('eigene Formen: sofort lokal, ein älteres Echo überschreibt den neueren Stand nicht', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room());
    s.setMyShapes(['e2e4'], [{ o: 'a1' }], 'op1');
    s.setMyShapes(['e2e4'], [{ o: 'a1' }, { o: 'b2' }], 'op2');
    s.apply(op(4, { kind: 'shapes', path: ['e2e4'], byId: ME, clientOpId: 'op1', shapes: [{ o: 'a1' }] }));
    expect(s.shapesAt(['e2e4'])[0].shapes.length).toBe(2);
    s.apply(op(5, { kind: 'shapes', path: ['e2e4'], byId: ME, clientOpId: 'op2', shapes: [{ o: 'a1' }, { o: 'b2' }] }));
    expect(s.shapesAt(['e2e4'])[0].shapes.length).toBe(2);
    s.setMyShapes(['e2e4'], [], 'op3');
    expect(s.shapesAt(['e2e4'])).toEqual([]);
  });

  it('Rechte: Kommentar ändern Autor, Leitung oder Besitz; Formen aller löschen nur Leitung/Besitz', () => {
    const s = new AnalysisRoomState(ME);
    s.load(room());
    expect(s.mayEditComment(comment('a', [], 'x', ME))).toBeTrue();
    expect(s.mayEditComment(comment('b', [], 'x', OTHER))).toBeFalse();
    expect(s.mayModerate).toBeFalse();
    s.load(room({ leader: ME }));
    expect(s.mayEditComment(comment('b', [], 'x', OTHER))).toBeTrue();
    expect(s.mayModerate).toBeTrue();
    s.load(room({ canEdit: false, leader: ME }));
    expect(s.mayEditComment(comment('a', [], 'x', ME))).toBeFalse();
  });

  it('Anwesende tragen ihre Farbe in die Farbtabelle', () => {
    const s = new AnalysisRoomState(ME);
    s.setParticipants([{ id: OTHER, name: 'Ben', user: false, cursor: [], color: 5 }], null);
    expect(s.colorOf(OTHER)).toBe(5);
  });
});
