import { parsePgnTextWithSource } from '../../../shared/pgn-viewer/pgn-parser';
import { ReadingCursor } from '../../../shared/reading/reading-cursor';
import { readingOf } from '../../../shared/reading/reading.util';
import { NOTE_EVALUATIONS, NOTE_SIGNS, annotate, readNotes, splitNotes, withNotes } from './own-notes';

const COURSE = '[Event "K"]\n[White "L"]\n[Black "A"]\n\n1. e4 e5 {Klassisch} 2. Nf3 Nc6 *\n';
const OWN = '[Event "K"]\n[RookHubOwn "1"]\n[White "1. e4 e5 2. Nc3"]\n[Black "A"]\n[ChessableColor "white"]\n\n1. e4 e5 2. Nc3 $5 {Wiener} *\n';
const NOTE = '[Event "K"]\n[RookHubOwn "1"]\n[White "Info | 1. e4 e5"]\n[Black "A"]\n[ChessableColor "white"]\n[RookHubNote "1"]\n\n1. e4 e5 $2 $16 {Besser 1... c5} *\n';

describe('Eigene Kommentare', () => {
  it('Zeichen wie am Server (MoveSignNags)', () => {
    expect(NOTE_SIGNS).toEqual({ 1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!' });
    expect(NOTE_EVALUATIONS).toEqual({ 10: '=', 13: '∞', 14: '⩲', 15: '⩱', 16: '±', 17: '∓', 18: '+−', 19: '−+' });
  });

  it('liest Zeichen und Kommentar am richtigen Zug', () => {
    expect([...readNotes(OWN)]).toEqual([[2, { sign: '!?', comment: 'Wiener' }]]);
    expect([...readNotes(NOTE)]).toEqual([[1, { sign: '?', evaluation: '±', comment: 'Besser 1... c5' }]]);
  });

  it('eine Notiz-Partie ist keine Linie; ihr Kommentar steht hinter dem des Kurses', () => {
    const { lines, notes, course } = splitNotes(parsePgnTextWithSource([COURSE, OWN, NOTE].join('\n')));
    expect(lines.length).toBe(2);
    expect(course.map(c => [c.moves.join(' '), c.color])).toEqual([['e4 e5', 'w']]);
    const cursor = new ReadingCursor(), split = (text: string) => [{ text }];
    cursor.load(annotate(readingOf(lines[0].game, lines[0].raw), lines[0].game, notes));
    expect(cursor.partsAt(split, 0, 1)).toEqual([{ text: 'Klassisch' }, { own: true, text: '\n' }, { text: '? ± Besser 1... c5' }]);
    expect(cursor.partsAt(split, 0, 2)).withContext('anderer Zug als in der eigenen Linie').toEqual([]);
    const own = annotate(readingOf(lines[1].game, lines[1].raw), lines[1].game, notes);
    cursor.load(own);
    expect(cursor.partsAt(split, 0, 2)).withContext('eigene Linie: nicht doppelt').toEqual([{ own: true, text: '' }, { text: '!? Wiener' }]);
  });

  it('eine leere Notiz nimmt sie weg', () => {
    const { notes } = splitNotes(parsePgnTextWithSource(NOTE));
    expect(withNotes(notes, ['e4', 'e5'], [{ ply: 2 }]).size).toBe(0);
    expect(withNotes(notes, ['e4'], [{ ply: 1, sign: '!' }]).get('e4')).toEqual({ sign: '!' });
  });
});
