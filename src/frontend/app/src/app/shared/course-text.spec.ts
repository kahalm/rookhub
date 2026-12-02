import { splitCourseText, splitSolution, stripSolution } from './course-text';

/** UI-Sweep 2026-10-11 (r2-k-course-heading): Texte wörtlich aus Buch 50 (Dev, /api/kids/courses/50/puzzles). */
describe('splitCourseText', () => {
  it('leer → nichts', () => {
    expect(splitCourseText(null)).toEqual([]);
    expect(splitCourseText('  ')).toEqual([]);
  });

  it('ohne Überschrift bleibt der Text ein Absatz', () => {
    expect(splitCourseText('Das Ergebnis ist jedoch genau anders herum, wenn in Stellung 1.4 Schwarz am Zug ist.'))
      .toEqual([{ kind: 'p', text: 'Das Ergebnis ist jedoch genau anders herum, wenn in Stellung 1.4 Schwarz am Zug ist.' }]);
  });

  it('angeklebte Überschrift am Anfang wird abgesetzt', () => {
    expect(splitCourseText('Den Weg verstellen und den Bauern mit dem König unterstützenSchauen wir uns nun Stellung 1.3 an.'))
      .toEqual([
        { kind: 'h', text: 'Den Weg verstellen und den Bauern mit dem König unterstützen' },
        { kind: 'p', text: 'Schauen wir uns nun Stellung 1.3 an.' },
      ]);
  });

  it('angeklebte Überschrift mitten im Text beginnt nach dem letzten Satzende', () => {
    expect(splitCourseText('Das ist normalerweise verloren. Das GewinnmanöverIn diesem ersten Beispiel gewinnt Weiß.'))
      .toEqual([
        { kind: 'p', text: 'Das ist normalerweise verloren.' },
        { kind: 'h', text: 'Das Gewinnmanöver' },
        { kind: 'p', text: 'In diesem ersten Beispiel gewinnt Weiß.' },
      ]);
  });

  it('„Abschnitt 5." ist kein Satzende', () => {
    expect(splitCourseText('Abschnitt 5. Der RandbauerDer Randbauer hat ihre eigenen Regeln.'))
      .toEqual([
        { kind: 'h', text: 'Abschnitt 5. Der Randbauer' },
        { kind: 'p', text: 'Der Randbauer hat ihre eigenen Regeln.' },
      ]);
  });

  it('eine eigene kurze Zeile ohne Satzzeichen ist eine Überschrift', () => {
    expect(splitCourseText('Opposition\\nWir haben gerade gesehen, was passiert.'.replace('\\n', '\n')))
      .toEqual([{ kind: 'h', text: 'Opposition' }, { kind: 'p', text: 'Wir haben gerade gesehen, was passiert.' }]);
  });

  it('Markennamen und kurze Wörter bleiben unangetastet', () => {
    const text = 'Gemäß den Kommentaren in ChessBase Magazine ist das remis. Mit demTurm geht es nicht.';
    expect(splitCourseText(text)).toEqual([{ kind: 'p', text }]);
  });

  it('Fließtext-Zeilen hintereinander bleiben ein Absatz', () => {
    expect(splitCourseText('Erster Satz.\nZweiter Satz.')).toEqual([{ kind: 'p', text: 'Erster Satz.\nZweiter Satz.' }]);
  });
  it('mit Leerzeichen angeklebte Überschrift am Anfang (Nachprüfung 2026-10-11, Buch 50)', () => {
    expect(splitCourseText('Opposition Wir haben gerade gesehen, was passiert.')).toEqual([
      { kind: 'h', text: 'Opposition' }, { kind: 'p', text: 'Wir haben gerade gesehen, was passiert.' }]);
    expect(splitCourseText('Der König auf der falschen Seite Wenn der verteidigende König zu spät kommt.')[0])
      .toEqual({ kind: 'h', text: 'Der König auf der falschen Seite' });
    expect(splitCourseText('Euwe, 1934 Diese Stellung ist wichtig.')[0]).toEqual({ kind: 'h', text: 'Euwe, 1934' });
  });

  it('gewöhnliche Sätze am Anfang bleiben ganz', () => {
    for (const t of ['Weiß am Zug. Ist die Stellung remis?', 'Das Ergebnis ist jedoch genau anders herum, wenn wir tauschen.',
      'Wie der Leser vermutlich schon bemerkt hat, haben wir Zeit.', 'Schwarz gewinnt, egal, wer am Zug ist.']) {
      expect(splitCourseText(t)).toEqual([{ kind: 'p', text: t }]);
    }
  });

  it('Engine-Namen in Binnenmajuskel bleiben stehen (v1-rk-course-comment-ueberschrift-angeklebt)', () => {
    const t = 'Wie AlphaZero und LeelaZero zeigten, ist das Opfer korrekt.';
    expect(splitCourseText(t)).toEqual([{ kind: 'p', text: t }]);
  });
  it('angeklebte Partieangabe mit Jahreszahl wird abgesetzt (d3-rk-kommentar-text-ohne-leerzeichen, Buch 38 Dev)', () => {
    expect(splitCourseText('Daniel Alsina Leal - Sarunas Sulskis, Hastings 2012In this game, White is more cautious.'))
      .toEqual([
        { kind: 'h', text: 'Daniel Alsina Leal - Sarunas Sulskis, Hastings 2012' },
        { kind: 'p', text: 'In this game, White is more cautious.' },
      ]);
    // längere Zahlen und Züge bleiben stehen
    const t = 'Nach 12345Ab und e4 bleibt alles. Seit 1999 Weiß am Zug.';
    expect(splitCourseText(t)).toEqual([{ kind: 'p', text: t }]);
  });
  it('UI-Sweep 2026-11-10 (d10-rk-kommentar-feldname-angeklebt): Überschrift, die auf ein Feld endet, wird abgesetzt', () => {
    expect(splitCourseText('Das Matt auf d7Wenn sich der König innerhalb der Gewinnzone befindet, müssen wir aufpassen.'))
      .toEqual([
        { kind: 'h', text: 'Das Matt auf d7' },
        { kind: 'p', text: 'Wenn sich der König innerhalb der Gewinnzone befindet, müssen wir aufpassen.' },
      ]);
    // Züge mit Figur oder Nummer davor bleiben stehen
    const t = 'Nach Sd7Weiß und 1.d4Schwarz bleibt alles, wie es ist.';
    expect(splitCourseText(t)).toEqual([{ kind: 'p', text: t }]);
  });
});

describe('splitSolution', () => {
  it('trennt Aufgabe und angehängte Lösung (Kurs 452), auch übersetzt', () => {
    expect(splitSolution('White to move Simple chess Solution 226 Double attack 1.Rxe2'))
      .toEqual({ task: 'White to move Simple chess', solution: 'Solution 226 Double attack 1.Rxe2' });
    expect(splitSolution('Weiß am Zug Lösung 12 1.e4').task).toBe('Weiß am Zug');
  });

  it('ohne Nummer bleibt alles Aufgabe; leer bleibt leer', () => {
    expect(splitSolution('Find the best solution for White')).toEqual({ task: 'Find the best solution for White', solution: '' });
    expect(splitSolution(null)).toEqual({ task: '', solution: '' });
    expect(stripSolution('Solution 5 1.e4')).toBe('');
  });
});

