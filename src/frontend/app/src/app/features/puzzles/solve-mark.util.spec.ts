import { isSolveMark, solveMarkEnd } from './solve-mark.util';

describe('solveMarkEnd („✔“-Lösungsende)', () => {
  const LINE = 'c4c3 f7f6 e4f6 f8f6 e3h6 g7h6 c3f6 c8d7 f6f7 d8g8 g4g5';

  it('Aufgabe 289: ✔ nach 4.Qxf6 (Halbzug 6) → gelöst nach 7 Halbzügen', () => {
    const mc = {
      '-1': '289. Prusa - Emanuel Lasker, Prague (simul) 1924',
      '5': '3...Kf7 4.Ng5++- ✔',   // Nebenvariante am Gegnerzug
      '6': "✔ Black cannot challenge White's queen. There are many ways to win, among them the moves in the game:",
      '10': 'The game ended here.',
    };
    expect(solveMarkEnd(LINE, mc, -1)).toBe(7);
  });

  it('✔ erst am letzten Zug oder gar nicht: keine Marke (ganze Linie)', () => {
    expect(solveMarkEnd(LINE, { '10': '✔' }, -1)).toBeNull();
    expect(solveMarkEnd(LINE, { '2': 'Good move.' }, -1)).toBeNull();
    expect(solveMarkEnd(LINE, null, -1)).toBeNull();
  });

  it('nur Züge des Lösers zählen; mit Setup-Zug (startPly ≥ 0) ist der erste eigene Zug startPly+1', () => {
    expect(solveMarkEnd(LINE, { '3': '✔' }, -1)).toBeNull();        // Gegnerzug
    expect(solveMarkEnd(LINE, { '3': '✔' }, 0)).toBe(4);           // Setup moves[0], Löser 1,3,5 …
    expect(solveMarkEnd(LINE, { '0': '✔' }, 0)).toBeNull();        // der Setup-Zug selbst
  });

  it('Bewertungszeichen vor ✔ sind erlaubt, Text/Zugnotation davor ist eine Nebenvariante', () => {
    expect(isSolveMark('✔')).toBeTrue();
    expect(isSolveMark('+- ✔ Threatening mate')).toBeTrue();
    expect(isSolveMark('–+ ✔')).toBeTrue();
    expect(isSolveMark('Or 21.Qxd3 Qe1+ ✔ with mate')).toBeFalse();
    expect(isSolveMark('And 3 Rh8 mate ✔ is unavoidable.')).toBeFalse();
    expect(isSolveMark('No tick here')).toBeFalse();
  });
});
