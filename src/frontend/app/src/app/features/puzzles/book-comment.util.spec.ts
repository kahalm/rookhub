import {
  commentForPlyPlayed, latestCommentUpTo, displayComment, buildCommentLines, hasTrailingSolutionComment, hasInstructiveMoveComment, MoveComments,
  CommentLinesState,
} from './book-comment.util';

describe('book-comment.util', () => {
  const MC = { '-1': 'Intro', '0': 'Zug 0', '2': 'Zug 2' };

  describe('commentForPlyPlayed', () => {
    it('liefert den Kommentar zum Ply (−1 = Einleitung)', () => {
      expect(commentForPlyPlayed(MC, -1)).toBe('Intro');
      expect(commentForPlyPlayed(MC, 0)).toBe('Zug 0');
      expect(commentForPlyPlayed(MC, 2)).toBe('Zug 2');
    });
    it('liefert null für einen Ply ohne Kommentar bzw. ohne Map', () => {
      expect(commentForPlyPlayed(MC, 1)).toBeNull();
      expect(commentForPlyPlayed(null, 0)).toBeNull();
      expect(commentForPlyPlayed(undefined, 0)).toBeNull();
    });
  });

  describe('latestCommentUpTo', () => {
    it('geht rückwärts bis zum zuletzt kommentierten Zug', () => {
      expect(latestCommentUpTo(MC, 0, 3)).toBe('Zug 2');   // 3,ohne → 2 hat einen
      expect(latestCommentUpTo(MC, 0, 1)).toBe('Zug 0');   // 1 ohne → 0 hat einen
    });
    it('liefert null, wenn im Bereich keiner kommentiert ist', () => {
      expect(latestCommentUpTo(MC, 3, 5)).toBeNull();
      expect(latestCommentUpTo(null, 0, 5)).toBeNull();
    });
  });

  describe('displayComment', () => {
    it('außerhalb des Reviews die Einleitung', () => {
      expect(displayComment(false, 5, 'ignoriert', 'Einleitung')).toBe('Einleitung');
      expect(displayComment(false, 0, null, undefined)).toBeNull();
    });
    it('im Review bevorzugt den Zug-Kommentar; Einleitung nur bei reviewIndex 0', () => {
      expect(displayComment(true, 0, 'Zug', 'Einleitung')).toBe('Zug');
      expect(displayComment(true, 0, null, 'Einleitung')).toBe('Einleitung');   // Fallback vor 1. Zug
      expect(displayComment(true, 1, null, 'Einleitung')).toBeNull();           // ab Zug 1 kein Intro-Fallback
      expect(displayComment(true, 3, 'Zug', 'Einleitung')).toBe('Zug');
    });
  });

  describe('buildCommentLines', () => {
    const base: CommentLinesState = {
      reviewMode: false, reviewIndex: 0, moveComment: null, puzzleComment: 'Einleitung',
      moveComments: { '0': 'Guter erster Zug', '2': 'Springer raus' },
      onSolutionPath: true, moveIndex: 0, solving: true, startPly: 0,
    };

    it('stapelt gespielte Zug-Kommentare (kein Intro-Rückfall nach dem 1. Löserzug)', () => {
      expect(buildCommentLines({ ...base, moveIndex: 0 })).toEqual(['Einleitung']);
      // moveIndex 1 = erster Löserzug noch ausstehend (firstUserPly bei startPly 0) → Intro bleibt oben stehen
      expect(buildCommentLines({ ...base, moveIndex: 1 })).toEqual(['Einleitung', 'Guter erster Zug']);
      expect(buildCommentLines({ ...base, moveIndex: 2 })).toEqual(['Guter erster Zug']);
      expect(buildCommentLines({ ...base, moveIndex: 3 })).toEqual(['Guter erster Zug', 'Springer raus']);
      expect(buildCommentLines({ ...base, moveIndex: 4 })).toEqual(['Guter erster Zug', 'Springer raus']);
    });

    it('zeigt den Text der Aufgabenstellung nur EINMAL, wenn er auch am vorgespielten Zug hängt', () => {
      // Chessable-Partie-Linie: der Kommentar des vorgespielten Zuges IST die Aufgabenstellung, und
      // der Import legt ihn zusätzlich als Linien-Kommentar ab — angezeigt stand er doppelt da.
      const frage = 'Wie bestrafte er den Großmeister hier?';
      const doppelt: CommentLinesState = {
        ...base, startPly: 0, puzzleComment: frage, moveComments: { '0': frage, '2': 'Danach ist es vorbei' },
      };
      expect(buildCommentLines({ ...doppelt, moveIndex: 1 })).toEqual([frage]);
      expect(buildCommentLines({ ...doppelt, moveIndex: 3 })).toEqual([frage, 'Danach ist es vorbei']);
    });

    it('lässt die Einleitung bei Aufbauzügen (startPly ≥ 0) einen Halbzug länger stehen', () => {
      // startPly 2 → erster Löserzug ist Ply 3; moveIndex startet dort. Intro (nur Ply -1) verschwände
      // sonst sofort, weil der Stapel-Zweig erst ab Ply 0 sucht → hier ohne Zug-Kommentare leer.
      const setup: CommentLinesState = { ...base, startPly: 2, puzzleComment: 'Kontext', moveComments: { '-1': 'Kontext', '4': 'Späterer Zug' } };
      expect(buildCommentLines({ ...setup, moveIndex: 3 })).toEqual(['Kontext']);   // erster Löserzug ausstehend → Intro sichtbar
      expect(buildCommentLines({ ...setup, moveIndex: 4 })).toEqual([]);             // 1. Löserzug gemacht, Ply 3 ohne Kommentar → Intro weg
      expect(buildCommentLines({ ...setup, moveIndex: 5 })).toEqual(['Späterer Zug']);
    });

    it('off-path (Fehlzug) → leer, kein Intro-Rückfall', () => {
      expect(buildCommentLines({ ...base, moveIndex: 3, onSolutionPath: false })).toEqual([]);
    });

    it('Mid-Line (startPly ≥ 1) zeigt Zug-Kommentare nicht zu früh', () => {
      // puzzleComment null → keine Einleitung; Zug-Kommentar erst nach dem zugehörigen Zug
      const mid: CommentLinesState = { ...base, startPly: 2, puzzleComment: null, moveComments: { '3': 'Springer-Kommentar' } };
      expect(buildCommentLines({ ...mid, moveIndex: 3 })).toEqual([]);
      expect(buildCommentLines({ ...mid, moveIndex: 4 })).toEqual(['Springer-Kommentar']);
    });

    it('Review: EIN Absatz, Intro nur bei reviewIndex 0', () => {
      expect(buildCommentLines({ ...base, reviewMode: true, reviewIndex: 0, moveComment: null }))
        .toEqual(['Einleitung']);
      expect(buildCommentLines({ ...base, reviewMode: true, reviewIndex: 1, moveComment: null }))
        .toEqual([]);
      expect(buildCommentLines({ ...base, reviewMode: true, reviewIndex: 2, moveComment: 'Zug' }))
        .toEqual(['Zug']);
    });

    it('vor dem 1. Zug ohne Kommentare: Einleitung; solving=false ebenso', () => {
      expect(buildCommentLines({ ...base, moveComments: undefined, moveIndex: 0 })).toEqual(['Einleitung']);
      // gespielt, aber keine moveComments → leer (kein Intro während des Lösens)
      expect(buildCommentLines({ ...base, moveComments: undefined, moveIndex: 2 })).toEqual([]);
    });
  });

  describe('hasTrailingSolutionComment', () => {
    it('true bei lehrreichem Kommentar nach dem letzten Zug', () => {
      expect(hasTrailingSolutionComment('e2e4', { '0': 'Abschlusstext' })).toBeTrue();
    });
    it('false ohne Kommentar nach dem letzten Zug (nur Einleitung zählt nicht)', () => {
      expect(hasTrailingSolutionComment('e2e4', { '-1': 'nur intro' })).toBeFalse();
      expect(hasTrailingSolutionComment('', { '0': 'x' })).toBeFalse();
      expect(hasTrailingSolutionComment('e2e4', null)).toBeFalse();
    });
    it('false bei reiner Ergebnis-/Zitat-Floskel', () => {
      expect(hasTrailingSolutionComment('e2e4', { '0': 'White wins.' })).toBeFalse();
    });
  });

  describe('hasInstructiveMoveComment', () => {
    const p = { moves: 'e2e4 e7e5 g1f3', startPly: -1 };
    it('true bei lehrreichem Kommentar an irgendeinem Lösungszug', () => {
      for (const ply of ['0', '1', '2']) expect(hasInstructiveMoveComment({ ...p, moveComments: { [ply]: 'Lenkt den Turm ab.' } })).toBeTrue();
    });
    it('false bei Floskel, Partieangabe, Einleitung oder ohne Kommentar', () => {
      const without: MoveComments[] = [{ '0': '✔' }, { '1': 'White wins.' }, { '0': 'Bayer - Kuenitz, Wiesbaden, 2015.' }, { '-1': 'Lenkt den Turm ab.' }, null];
      for (const moveComments of without)
        expect(hasInstructiveMoveComment({ ...p, comment: 'Lenkt den Turm ab.', moveComments })).toBeFalse();
    });
    it('vorgespielte Züge: erst ab dem Trainingsstart, und die dort wiederholte Einleitung zählt nicht', () => {
      const line = { ...p, startPly: 1, comment: 'Wie gewinnt Weiß?' };
      expect(hasInstructiveMoveComment({ ...line, moveComments: { '0': 'Früher.', '1': 'Wie gewinnt Weiß? ' } })).toBeFalse();
      expect(hasInstructiveMoveComment({ ...line, moveComments: { '1': 'Der Bauer hängt.' } })).toBeTrue();
    });
  });
});
