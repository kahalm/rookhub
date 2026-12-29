import { of } from 'rxjs';
import { BookCommentHost, BookCommentView } from './book-comment-view';

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('BookCommentView (Zerlegung Z18)', () => {
  function host(over: Record<string, unknown> = {}): BookCommentHost {
    return {
      puzzle: { id: 1, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b', comment: 'Einleitung', moveComments: { '0': 'Gut.' } } as any,
      state: 'AWAITING_USER_MOVE', reviewMode: false, reviewIndex: 0, moveComment: null, onSolutionPath: true,
      moveIndex: 0, startPly: 0, titleDisplay: 'T', chapterDisplay: 'K', displayBookName: 'B',
      dialog: { open: jasmine.createSpy('open').and.returnValue({ afterClosed: () => of({ fen: 'f', from: 'e2', to: 'e4' }) }) } as any,
      variationPreview: null, stopCountdown: jasmine.createSpy('stopCountdown'), clearSolutionPlay: jasmine.createSpy('clearSolutionPlay'),
      ...over,
    } as BookCommentHost;
  }

  it('vor dem ersten Zug die Einleitung, im Review der Kommentar der Stelle', () => {
    expect(new BookCommentView(host()).lines).toEqual(['Einleitung']);
    expect(new BookCommentView(host({ reviewMode: true, reviewIndex: 1, moveComment: 'Gut.' })).display).toBe('Gut.');
    expect(new BookCommentView(host({ puzzle: null })).lines).toEqual([]);
  });

  // Kurs 452 (Prod): Einleitung = Aufgabe + angehängte Lösung „Solution N …“ (Wunsch 02.12.2026).
  it('vor dem Lösen nur der Aufgabenteil, nach Lösen/Aufgeben/Review der ganze Kommentar', () => {
    const full = 'White to move If only the king were... Solution 251 1.Rxe5 Qxe5 2.Nf6+';
    const p = { id: 2, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b', comment: full, moveComments: { '-1': full } } as any;
    expect(new BookCommentView(host({ puzzle: p, startPly: -1 })).lines).toEqual(['White to move If only the king were...']);
    for (const state of ['SOLVED', 'FAILED']) {
      expect(new BookCommentView(host({ puzzle: p, startPly: -1, state })).lines).withContext(state).toEqual([full]);
    }
    expect(new BookCommentView(host({ puzzle: p, startPly: -1, reviewMode: true, reviewIndex: 0 })).lines).toEqual([full]);
  });

  it('mit Vorspiel: auch der Kommentar des Vorspielzugs ohne Lösung, solange gelöst wird', () => {
    const p = { id: 3, fen: FEN, moves: 'e2e4 e7e5 g1f3', bookFileName: 'b', comment: 'Aufgabe',
      moveComments: { '0': 'Weiß droht. Lösung 7 1...e5' } } as any;
    const v = new BookCommentView(host({ puzzle: p, startPly: 0, moveIndex: 1, state: 'AWAITING_USER_MOVE' }));
    expect(v.lines).toEqual(['Aufgabe', 'Weiß droht.']);
  });

  it('Zug-Chip setzt die Brett-Vorschau; das Fenster spielt den gewählten Zug ebenso vor', () => {
    const h = host();
    const v = new BookCommentView(h);
    v.previewMove({ text: '', move: 'e4', fen: 'x', from: 'e2', to: 'e4' } as any);
    expect(h.variationPreview).toEqual({ fen: 'x', lastMove: ['e2', 'e4'] });
    expect(h.stopCountdown).withContext('Auto-Weiter hält an').toHaveBeenCalled();
    expect(h.clearSolutionPlay).toHaveBeenCalled();
    v.exitPreview();
    expect(h.variationPreview).toBeNull();
    v.openDialog();
    expect((h.dialog.open as jasmine.Spy).calls.mostRecent().args[1].data.subtitle).toBe('K · B');
    expect(h.variationPreview!.fen).toBe('f');
  });
  it('Tasten gehen durch die Varianten; ohne Variante bleiben sie der Seite', () => {
    const h = host({ puzzle: { id: 9, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b', comment: 'Instead 1.d4 d5 is also good.' } });
    const v = new BookCommentView(h);
    expect([v.key('ArrowRight'), v.key('Escape')]).toEqual([false, false]);
    expect([v.key('ArrowDown'), h.variationPreview?.lastMove, v.activeMove?.from]).toEqual([true, ['d2', 'd4'], 'd2'] as never);
    expect([v.key('ArrowRight'), h.variationPreview?.lastMove]).toEqual([true, ['d7', 'd5']] as never);
    expect([v.key('Escape'), h.variationPreview, v.activeMove]).toEqual([true, null, null]);
  });
  // Woodpecker, Aufgabe 334 (Prod BookPuzzles 35193, gemeldet 2026-11-27): Spoilerschutz + Drohung als Nullzug.
  describe('Spoilerschutz und Drohung (Aufgabe 334)', () => {
    const P334 = {
      id: 35193, fen: '5r1k/p2q2p1/2n5/3r3p/1bQ2B2/1P3P2/P3R1PP/4RN1K w - - 0 1', moves: 'e2e8 d5d4 e8f8 b4f8 c4e6',
      bookFileName: 'b', moveComments: {},
      comment: '334. Jose Raul Capablanca - Boris Kostic, Havana (3) 1919 White already has two pawns, but Black '
        + 'threatens 1...Bxe1 and 1...Rd4. There is a solution to both of these threats:',
    } as any;
    const chips = (v: BookCommentView) => v.blocks.flat().filter(x => x.move);

    it('beim Lösen nur bisher gespielte Halbzüge, in Review/nach dem Lösen die ganze Linie', () => {
      expect(new BookCommentView(host({ puzzle: P334, startPly: -1, moveIndex: 0 })).spoilerPlayed).toBe(0);
      expect(new BookCommentView(host({ puzzle: P334, startPly: -1, moveIndex: 2, state: 'THINKING' })).spoilerPlayed).toBe(2);
      expect(new BookCommentView(host({ puzzle: P334, reviewMode: true })).spoilerPlayed).toBeUndefined();
      for (const state of ['SOLVED', 'FAILED', 'INFO', 'COURSE_DONE']) {
        expect(new BookCommentView(host({ puzzle: P334, state })).spoilerPlayed).withContext(state).toBeUndefined();
      }
    });

    it('Einleitung beim Lösen: beide Drohzüge ohne den Lösungszug 1.Re8; die Leiste kennt die Drohung', () => {
      const h = host({ puzzle: P334, startPly: -1, moveIndex: 0 });
      const v = new BookCommentView(h);
      const moves = chips(v);
      expect(moves.map(x => x.move)).toEqual(['1...Bxe1', '1...Rd4']);
      expect(moves.every(x => x.threat && x.fen!.startsWith('5r1k/'))).toBeTrue();   // e8 leer: kein 1.Re8
      v.previewMove(moves[1]);
      expect(h.variationPreview?.threat).toBeTrue();
    });

    it('Review an der Einleitung (volle Linie): weiterhin Drohung statt Lösungszug', () => {
      const v = new BookCommentView(host({ puzzle: P334, startPly: -1, reviewMode: true, reviewIndex: 0 }));
      expect(chips(v).every(x => x.threat && x.fen!.startsWith('5r1k/'))).toBeTrue();
    });

    it('Spoilerschutz: ein Kommentar-Zug, der nur hinter einem ungespielten Lösungszug geht, bleibt Text', () => {
      const p = { ...P334, comment: 'Then 2.Rxf8+ wins.', moveComments: { '1': 'Then 2.Rxf8+ wins.' } };
      expect(chips(new BookCommentView(host({ puzzle: p, startPly: -1, moveIndex: 0 })))).toEqual([]);
      // Nach 1.Re8 Rd4 (moveIndex 2) ist 2.Rxf8+ verankerbar.
      expect(chips(new BookCommentView(host({ puzzle: p, startPly: -1, moveIndex: 2, state: 'AWAITING_USER_MOVE' })))
        .map(x => x.move)).toEqual(['2.Rxf8+']);
      expect(chips(new BookCommentView(host({ puzzle: p, startPly: -1, state: 'SOLVED' }))).map(x => x.move)).toEqual(['2.Rxf8+']);
    });
  });

  // Woodpecker, Aufgabe 236 (Prod BookPuzzles 35095, gemeldet 2026-11-30): nach dem Lösen steht der Endkommentar
  // unter der Aufgabe — seine Züge gelten in der Schlussstellung, nicht in der Ausgangsstellung.
  it('Aufgabe 236: Endkommentar nach dem Lösen spielt aus der Schlussstellung', () => {
    const p236 = {
      id: 35095, fen: 'r3kbnr/p1pp1p1p/1pn5/1P4pq/3PPp2/5N2/1PP2KPP/R1BQ1B1R b kq - 0 1',
      moves: 'c6d4 c1f4 g5f4 f3d4 h5h4 f2g1 f8c5', bookFileName: 'b', comment: '236. Steinitz - Martinez',
      moveComments: { '-1': '236. Steinitz - Martinez', '6': 'Black continues with ...Ne7 or ...Nf6 and ...O-O.' },
    } as any;
    const end = 'r3k2r/p1pp1p1p/1p6/1Pb5/3NPp1q/8/1PP3PP/R2Q1BKR';
    for (const over of [{ state: 'SOLVED', reviewMode: true, reviewIndex: 7 }, { state: 'SOLVED', reviewMode: true, reviewIndex: 7, startPly: -1 }]) {
      const v = new BookCommentView(host({ puzzle: p236, moveComment: p236.moveComments['6'], ...over }));
      const moves = v.blocks.flat().filter(x => x.move);
      expect(moves.map(x => x.move)).toEqual(['Ne7', 'Nf6', 'O-O']);
      expect(moves[0].fen!.split(' ')[0]).toBe(end.replace('p1pp1p1p', 'p1ppnp1p'));
    }
  });
});
