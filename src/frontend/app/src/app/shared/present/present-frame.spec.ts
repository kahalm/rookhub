import { PRESENT_SHOW_DEFAULT, PresentView, buildFrame, movesText, shapeArrows } from './present-frame';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const ALL = { title: true, arrows: true, moves: true, comment: true, engine: true, lines: true };
const toMove = (white: boolean) => white ? 'Weiß' : 'Schwarz';
const VIEW: PresentView = {
  fen: AFTER, title: 'Muster – Beispiel', move: '1.e4', lastMove: ['e2', 'e4'], arrows: [{ from: 'd2', to: 'd4', color: 'green' }],
  engineArrows: [{ from: 'e7', to: 'e5', color: 'blue' }], moves: '1. e4', comment: '[%cal Gd2d4] Gut.', evaluation: '+0.30',
  lines: [{ evalText: '+0.30', san: '1...e5 2. Nf3' }, { evalText: '+0.41', san: '1...c5' }], depth: 21,
};

describe('buildFrame', () => {
  it('Vorgabe: Brett, Titel, letzter Zug und Pfeile, sonst nichts', () => {
    expect(buildFrame(VIEW, PRESENT_SHOW_DEFAULT, null, toMove)).toEqual({
      fen: AFTER, flipped: false, title: 'Muster – Beispiel', caption: '1.e4', lastMove: 'e2e4', arrows: [{ from: 'd2', to: 'd4', color: 'green' }],
    });
  });

  it('zugeschaltet kommen Züge, Kommentar ohne Marker und Engine dazu', () => {
    const f = buildFrame(VIEW, ALL, null, toMove)!;
    expect([f.notation, f.comment, f.eval, f.arrows?.length]).toEqual(['1. e4', 'Gut.', '+0.30', 2]);
    expect([f.lines, f.depth]).toEqual([[{ eval: '+0.30', san: '1...e5 2. Nf3' }, { eval: '+0.41', san: '1...c5' }], 21]);
  });

  it('Bewertung und Linien der Engine lassen sich einzeln zeigen', () => {
    const only = (show: Partial<typeof ALL>) => buildFrame(VIEW, { ...PRESENT_SHOW_DEFAULT, ...show }, null, toMove)!;
    expect([only({ engine: true }).eval, only({ engine: true }).lines]).toEqual(['+0.30', undefined]);
    expect([only({ lines: true }).eval, only({ lines: true }).lines?.length]).toEqual([undefined, 2]);
    expect(buildFrame({ ...VIEW, lines: [] }, ALL, null, toMove)!.depth).withContext('ohne Linien keine Tiefe').toBeUndefined();
  });

  it('Aufgabe: bis zum Auflösen nur ihre Stellung, egal was eingeschaltet ist', () => {
    const task = { ...VIEW, task: { key: 'a', fen: START, lastMove: ['a7', 'a6'] } };
    expect(buildFrame(task, ALL, null, toMove)).toEqual({ fen: START, flipped: false, lastMove: 'a7a6', caption: 'Weiß' });
    expect(buildFrame(task, ALL, 'b', toMove)!.fen).withContext('eine andere war aufgelöst').toBe(START);
    expect(buildFrame(task, ALL, 'a', toMove)!.fen).toBe(AFTER);
  });

  it('Aufgabe ohne Stellung (Vorspiel): kein Bild, das Publikum behält das letzte', () => {
    expect(buildFrame({ ...VIEW, task: { key: 'a', fen: null } }, ALL, null, toMove)).toBeNull();
  });

  it('hält sich an die Grenzen der API', () => {
    const f = buildFrame({ ...VIEW, title: 'x'.repeat(300), moves: 'y'.repeat(9000), lines: Array(8).fill({ evalText: '+0.1', san: 'z'.repeat(400) }), arrows: [{ from: 'z9', to: 'e4' }, ...Array(50).fill({ from: 'a1', to: 'a2' })] }, ALL, null, toMove)!;
    expect([f.title!.length, f.notation!.length, f.arrows!.length]).toEqual([200, 8000, 40]);
    expect([f.lines!.length, f.lines![0].san.length]).toEqual([5, 300]);
    expect(f.arrows!.some(a => a.from === 'z9')).toBeFalse();
  });
});

it('shapeArrows: ein Kreis bleibt ein Kreis', () =>
  expect(shapeArrows([{ orig: 'e4', brush: 'red' }, { orig: 'a1', dest: 'a8', brush: 'blue' }])).toEqual([{ from: 'e4', to: 'e4', color: 'red' }, { from: 'a1', to: 'a8', color: 'blue' }]));

it('movesText beginnt bei Zugnummer und Farbe der Ausgangsstellung', () => {
  expect(movesText(START, ['e4', 'e5', 'Nf3'])).toBe('1. e4 e5 2. Nf3');
  expect(movesText('4k3/8/8/8/8/8/8/4K3 b - - 0 12', ['Kd7', 'Kd2'])).toBe('12... Kd7 13. Kd2');
});
