import { of, throwError } from 'rxjs';
import { START_FEN, parsePgnText } from '../../shared/pgn-viewer/pgn-parser';
import { NO_OWN_MOVES, OwnMoves, placeOf } from '../../shared/reading/own-moves';
import { readingOf } from '../../shared/reading/reading.util';
import { AskSupplementStore, SupplementHome, SupplementStore } from '../repertoire/take/supplement-store';
import { LineStore } from './line-store';
import { LineStudyStore } from './line-study-store';

const PGN = '[Event "a"]\n\n1. e4 e5 2. Nf3 Nc6 *';
const GAMES = parsePgnText(PGN);
const BASE = readingOf(GAMES[0], PGN);

describe('LineStore', () => {
  it('ein Zug der Linie ist nichts Eigenes; ein anderer wird Variante, am Ende verlängert er sie', () => {
    const s = new LineStore(BASE);
    s.play(['e4', 'e5']);
    expect(s.own().paths).toEqual([]);
    s.play(['e4', 'c5']);
    s.play(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    expect(s.lines()[0].moves.map(m => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    expect(placeOf(s.lines(), ['e4', 'c5'])).toEqual({ line: 1, index: 0 });
    expect([s.inBase(['e4', 'e5']), s.inBase(['e4', 'c5'])]).toEqual([true, false]);
  });

  it('Löschen nimmt alles dahinter samt Notizen mit, Rückgängig bringt beides wieder', () => {
    const s = new LineStore(BASE);
    s.play(['e4', 'c5']);
    s.play(['e4', 'c5', 'Nf3']);
    s.setNote(['e4', 'c5', 'Nf3'], { comment: 'Offen' });
    const undo = s.remove(['e4', 'c5']);
    expect([s.own().paths, s.own().notes.size, s.lines().length]).toEqual([[], 0, 1]);
    undo();
    expect(s.own().paths).toEqual([['e4', 'c5', 'Nf3']]);
    expect(s.note(['e4', 'c5', 'Nf3'])).toEqual({ comment: 'Offen' });
  });
});

describe('SupplementStore', () => {
  let api: jasmine.SpyObj<{ saveOwnLine: () => unknown; setOwnLineNote: () => unknown; removeOwnLine: () => unknown }>;
  let training: jasmine.SpyObj<{ getConfig: () => unknown; patchDecisions: () => unknown }>;
  let home: SupplementHome;

  beforeEach(() => {
    jasmine.clock().install();
    api = jasmine.createSpyObj('api', { saveOwnLine: of({}), setOwnLineNote: of({}), removeOwnLine: of({}) });
    training = jasmine.createSpyObj('training', { getConfig: of({}), patchDecisions: of({}) });
    home = { repertoireId: 7, color: 'w', content: () => ({ lines: GAMES, colorOf: () => 'w' }), saved: jasmine.createSpy('saved'), failed: jasmine.createSpy('failed') };
  });
  afterEach(() => jasmine.clock().uninstall());

  const make = (type: typeof SupplementStore = SupplementStore, own: OwnMoves = NO_OWN_MOVES) => new type(BASE, own, api as never, training as never, home);

  it('mehrere Züge hintereinander gehen als eine Zugfolge in die Ergänzung', () => {
    const s = make();
    s.play(['e4', 'c5']);
    s.play(['e4', 'c5', 'Nf3']);
    expect([s.state(), api.saveOwnLine.calls.count()]).toEqual(['saving', 0]);
    jasmine.clock().tick(SupplementStore.SaveDelayMs);
    expect(api.saveOwnLine.calls.allArgs() as unknown).toEqual([[7, { moves: ['e4', 'c5', 'Nf3'], color: 'w', supplement: true }]]);
    expect(s.state()).toBe('saved');
    expect(home.saved).toHaveBeenCalledTimes(1);
  });

  it('„Direkt“ schreibt in die hochgeladene Datei; löschen und kommentieren findet der Server selbst', () => {
    home.direct = true;
    const s = make(SupplementStore, { paths: [['d4']], notes: new Map() });
    s.play(['e4', 'c5']);
    s.setNote(['e4', 'c5'], { sign: '!' });
    s.remove(['d4']);
    s.flush();
    const body = { moves: ['e4', 'c5'], color: 'w', supplement: true };
    expect(api.saveOwnLine.calls.allArgs() as unknown).toEqual([[7, { ...body, direct: true }]]);
    expect(api.setOwnLineNote.calls.allArgs() as unknown).toEqual([[7, { ...body, note: { sign: '!' } }]]);
    expect(api.removeOwnLine.calls.allArgs() as unknown).toEqual([[7, { ...body, moves: ['d4'] }]]);
    expect(s.target).toBe('boardView.save.inRepertoire');
  });

  it('ein eigener Zug neben dem des Repertoires bleibt Alternative: das Training fragt weiter nur den bisherigen', () => {
    const s = make();
    s.play(['e4', 'e5', 'Bc4']);
    s.flush();
    const [id, choices] = training.patchDecisions.calls.mostRecent().args as unknown as [number, Record<string, string>];
    expect([id, Object.values(choices)]).toEqual([7, ['g1f3']]);
  });

  it('ein Zug des Gegners ändert keine Entscheidung', () => {
    const s = make();
    s.play(['e4', 'c5']);
    s.flush();
    expect(training.patchDecisions).not.toHaveBeenCalled();
  });

  it('Verbindung weg: „Nicht gespeichert“, die Änderung bleibt und geht mit „erneut versuchen“ hinaus', () => {
    api.saveOwnLine.and.returnValue(throwError(() => ({ status: 0 })));
    const s = make();
    s.play(['e4', 'c5']);
    s.flush();
    expect([s.state(), api.saveOwnLine.calls.count()]).toEqual(['failed', 1]);
    api.saveOwnLine.and.returnValue(of({}));
    s.retry();
    expect([s.state(), api.saveOwnLine.calls.count()]).toEqual(['saved', 2]);
  });

  it('am Server schon weg: Löschen gilt als erledigt', () => {
    api.removeOwnLine.and.returnValue(throwError(() => ({ status: 404, error: { code: 'not_own_line' } })));
    const s = make(SupplementStore, { paths: [['e4', 'c5']], notes: new Map() });
    s.remove(['e4', 'c5']);
    s.flush();
    expect(s.state()).toBe('saved');
  });

  it('„erst auf Knopfdruck“: Ausprobiertes bleibt hier, Notizen am Repertoirezug gehen hinaus; nach dem Übernehmen auch die am neuen', () => {
    const s = make(AskSupplementStore) as AskSupplementStore;
    s.play(['e4', 'c5']);
    s.setNote(['e4', 'c5'], { sign: '!' });
    s.flush();
    expect([api.saveOwnLine.calls.count(), api.setOwnLineNote.calls.count(), s.state()]).toEqual([0, 0, null]);
    s.setNote(['e4'], { comment: 'Zentrum' });
    s.flush();
    expect(api.setOwnLineNote).toHaveBeenCalledTimes(1);
    s.taken(['e4', 'c5']);
    s.setNote(['e4', 'c5'], { sign: '?' });
    s.flush();
    expect(api.setOwnLineNote).toHaveBeenCalledTimes(2);
  });
});

describe('LineStudyStore', () => {
  it('liest die eigene Analyse zur Linie und speichert neue Züge samt Notiz dorthin', () => {
    jasmine.clock().install();
    try {
      const tree = { fen: START_FEN, nodes: [] };
      const put = jasmine.createSpy('save').and.returnValue(of({ total: 0, analyzed: 0 }));
      const api = { saving: () => false, get: () => throwError(() => ({ status: 404 })), save: put };
      const s = new LineStudyStore(BASE, 'Kurs', api as never, () => ['e4', 'c5'], () => undefined);
      s.play(['e4', 'c5']);
      s.setNote(['e4', 'c5'], { sign: '!', comment: 'Scharf' });
      jasmine.clock().tick(LineStudyStore.SaveDelayMs);
      expect(put).withContext(JSON.stringify(tree)).toHaveBeenCalled();
      expect(JSON.stringify(put.calls.mostRecent().args)).toContain('Scharf');
      s.destroy();
    } finally { jasmine.clock().uninstall(); }
  });
});
