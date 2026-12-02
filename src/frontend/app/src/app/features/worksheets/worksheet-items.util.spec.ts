import { Chess } from 'chess.js';
import { isQuizLine, itemsFromLines, preMoveComment, solutionFrom, taskItemFromPuzzle } from './worksheet-items.util';
import { stripSolution } from '../../shared/course-text';

/** Kurs-Linie wie sie das Backend liefert (nur die Felder, die fürs Blatt zählen). */
const line = (over: Partial<any> = {}): any => ({
  id: 7,
  round: 1,
  fen: new Chess().fen(),
  moves: 'e2e4 e7e5 g1f3',
  startPly: 0,
  isInfoOnly: false,
  ...over,
});

describe('worksheet-items.util', () => {
  describe('isQuizLine', () => {
    it('nimmt abgefragte Linien', () => {
      expect(isQuizLine(line())).toBeTrue();
    });

    it('lässt Info-Seiten und zuglose Linien draußen — sie fragen nichts', () => {
      expect(isQuizLine(line({ isInfoOnly: true }))).toBeFalse();
      expect(isQuizLine(line({ moves: '   ' }))).toBeFalse();
    });
  });

  describe('itemsFromLines', () => {
    it('schickt die AUFGABEN-Stellung, nicht die Ausgangs-FEN (Vorspielzug eingespielt)', () => {
      const [item] = itemsFromLines(42, [line()]);
      const expected = new Chess();
      expected.move('e4');   // moves[0] ist Vorspiel (startPly 0)

      expect(item.fen).toBe(expected.fen());
      expect(item.orientation).toBe('black');
      expect(item.source).toBe('Book');
      expect(item.sourceId).toBe(7);
      expect(item.bookId).toBe(42);
    });

    it('nimmt die Lösung mit — das geteilte Blatt soll lösbar sein, nicht nur ansehbar', () => {
      const [item] = itemsFromLines(42, [line()]);
      expect(item.solutionMoves).toBe('e7e5 g1f3');
    });

    it('nimmt die Themen der Linie mit — daraus schlägt der Editor die Themen des Blatts vor', () => {
      const [item] = itemsFromLines(42, [line({ tags: 'fork backRankMate' })]);
      expect(item.sourceThemes).toBe('fork backRankMate');
    });

    it('lässt die Überschrift leer — ein Linientitel verriete die Aufgabe; ohne Kommentar kein Begleittext', () => {
      const [item] = itemsFromLines(42, [line({ title: 'Matt in 3' })]);
      expect(item.heading).toBeUndefined();
      expect(item.text).toBeUndefined();
    });

    it('nimmt den Kommentar vor dem ersten eigenen Zug als Begleittext mit — ohne angehängte Lösung', () => {
      const [item] = itemsFromLines(42, [line({
        startPly: -1,
        comment: 'White to move If only the king were... Solution 251 1.Rxe5 Qxe5 2.Nf6+',
        moveComments: { '-1': 'White to move If only the king were... Solution 251 1.Rxe5 Qxe5 2.Nf6+', '0': 'Nach 1.e4' },
      })]);
      expect(item.text).toBe('White to move If only the king were...');
    });

    it('überspringt kaputte Zuglisten und zuglose Aufgaben statt falscher Diagramme', () => {
      const items = itemsFromLines(42, [
        line({ id: 2, moves: 'e2e4 h8h1' }),   // zweiter Zug ist illegal
        line({ id: 4, moves: '' }),            // keine Info-Linie, fragt aber nichts
        line({ id: 3 }),
      ]);
      expect(items.map(i => i.sourceId)).toEqual([3]);
    });

    it('nimmt Info-Linien in Kursreihenfolge mit — gekennzeichnet und ohne Lösung (Blatt schaltet sie aus)', () => {
      const items = itemsFromLines(42, [
        line({ id: 1, isInfoOnly: true, moves: '' }),
        line({ id: 3 }),
        line({ id: 5, isInfoOnly: true }),
      ]);
      expect(items.map(i => i.sourceId)).toEqual([1, 3, 5]);
      expect(items.map(i => !!i.isInfoLine)).toEqual([true, false, true]);
      expect(items[0].fen).toBe(new Chess().fen());   // zuglose Info-Linie: die Stellung selbst
      expect(items[0].solutionMoves).toBe('');
      expect(items[2].solutionMoves).toBe('');
      expect(items[1].solutionMoves).toBe('e7e5 g1f3');
    });
  });

  describe('solutionFrom', () => {
    it('lässt das Vorspiel weg — die Lösung beginnt bei der Aufgabenstellung', () => {
      expect(solutionFrom('e2e4 e7e5 g1f3', 0)).toBe('e7e5 g1f3');
      expect(solutionFrom('e2e4 e7e5 g1f3', -1)).toBe('e2e4 e7e5 g1f3');
      expect(solutionFrom('e2e4 e7e5 g1f3 b8c6', 2)).toBe('b8c6');
    });

    it('ohne Züge bleibt sie leer (Stellung nur zum Rechnen)', () => {
      expect(solutionFrom('', 0)).toBe('');
      expect(solutionFrom(null, 0)).toBe('');
    });
  });

  describe('taskItemFromPuzzle', () => {
    it('Standard-Puzzle: der Gegnerzug moves[0] steht schon auf dem Brett', () => {
      const expected = new Chess();
      expected.move('e4');

      const item = taskItemFromPuzzle(
        { fen: new Chess().fen(), moves: 'e2e4 e7e5', orientation: 'black' }, 'Standard', { sourceId: 5 });

      expect(item!.fen).toBe(expected.fen());
      expect(item!.source).toBe('Standard');
      expect(item!.sourceId).toBe(5);
    });

    it('startPly −1: die FEN IST schon die Aufgabe', () => {
      const start = new Chess().fen();
      const item = taskItemFromPuzzle({ fen: start, moves: 'e2e4', orientation: 'white', startPly: -1 }, 'Book');
      expect(item!.fen).toBe(start);
    });

    it('Kurs-Linie mit Vorspiel: alle Züge bis einschließlich startPly kommen aufs Brett', () => {
      const expected = new Chess();
      expected.move('e4'); expected.move('e5'); expected.move('Nf3');

      const item = taskItemFromPuzzle(
        { fen: new Chess().fen(), moves: 'e2e4 e7e5 g1f3 b8c6', orientation: 'black', startPly: 2 },
        'Book', { sourceId: 9, bookId: 3 });

      expect(item!.fen).toBe(expected.fen());
      expect(item!.bookId).toBe(3);
    });

    it('unbrauchbare Stellung → null statt falscher Aufgabe', () => {
      expect(taskItemFromPuzzle({ fen: 'kaputt', moves: '', orientation: 'white' }, 'Standard')).toBeNull();
      expect(taskItemFromPuzzle(
        { fen: new Chess().fen(), moves: 'h8h1', orientation: 'white' }, 'Standard')).toBeNull();
    });
  });

  describe('preMoveComment', () => {
    it('startPly −1: nur die Einleitung — spätere Zugkommentare sieht man erst nach dem Zug', () => {
      expect(preMoveComment({ comment: 'Weiß zieht', moveComments: { '0': 'Stark!' }, startPly: -1 })).toBe('Weiß zieht');
    });

    it('mit Vorspiel: Einleitung + Kommentar des Vorspielzugs, gleiche Texte nur einmal', () => {
      expect(preMoveComment({ comment: 'Was nun?', moveComments: { '0': 'Schwarz greift an', '1': 'Lösung' }, startPly: 0 }))
        .toBe('Was nun?\n\nSchwarz greift an');
      expect(preMoveComment({ comment: 'Was nun?', moveComments: { '0': 'Was nun?' }, startPly: 0 })).toBe('Was nun?');
    });

    it('nur Lösung bzw. kein Kommentar → leer', () => {
      expect(preMoveComment({ comment: 'Solution 12 1.e4', startPly: -1 })).toBe('');
      expect(preMoveComment({ startPly: -1 })).toBe('');
    });

    it('kürzt auf die Länge, die das Blatt speichert', () => {
      const t = preMoveComment({ comment: 'x'.repeat(3000), startPly: -1 });
      expect(t.length).toBe(2000);
      expect(t.endsWith('…')).toBeTrue();
    });
  });

  describe('stripSolution', () => {
    it('schneidet bei „Solution <Nr>“ ab, lässt normale Sätze mit „solution“ stehen', () => {
      expect(stripSolution('White to move Discovery then double attack Solution 254 Discovered attack 1.Nf5'))
        .toBe('White to move Discovery then double attack');
      expect(stripSolution('Find the best solution for White')).toBe('Find the best solution for White');
    });
  });
});
