import { fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { Chess } from 'chess.js';
import type { MergedTreeMove, MergedTreeResult } from '../../../core/repertoire.service';
import { normalizeFen } from '../position-filter.util';
import { ADVANCE_MS, HINT_PLAYED_MS, OPP_MOVE_DELAY_MS } from '../repertoire-trainer-state';
import { MAX_PATH_PLIES, MergedTrainSession } from './merged-train-session';

const sansOf = (path: string) => path.split(' ').filter(Boolean);
const fenAfter = (path: string) => { const c = new Chess(); sansOf(path).forEach(s => c.move(s)); return c.fen(); };
const keyAfter = (path: string) => normalizeFen(fenAfter(path));

type Spec = string | { san: string; lineCount?: number; variationOnly?: boolean; transposition?: boolean; own?: boolean };

/** Antworten des Servers je Stellung; der Schlüssel der Tabelle ist EINE Zugfolge dorthin. */
function setup(table: Record<string, Spec[]>) {
  const answers = new Map<string, MergedTreeResult>();
  for (const [path, specs] of Object.entries(table)) {
    const moves = specs.map((spec): MergedTreeMove => {
      const s = typeof spec === 'string' ? { san: spec } : spec;
      const m = new Chess(fenAfter(path)).move(s.san);
      return {
        san: m.san, uci: m.from + m.to + (m.promotion ?? ''), lineCount: s.lineCount ?? 1,
        transposition: s.transposition ?? false, variationOnly: s.variationOnly ?? false, own: s.own ?? false, ownFile: false,
        repertoires: [],
      };
    });
    answers.set(keyAfter(path), { known: true, moves, repertoires: [] });
  }
  const calls: string[] = [];
  const failing = new Set<string>();
  let changes = 0;
  const s = new MergedTrainSession(fen => {
    const key = normalizeFen(fen);
    calls.push(key);
    if (failing.has(key)) return Promise.reject(new Error('offline'));
    return Promise.resolve(answers.get(key) ?? { known: true, moves: [], repertoires: [] });
  }, () => changes++);
  return { s, calls, failing, changes: () => changes };
}

/** Antworten ankommen lassen, Gegnerzug und Pausen abwarten. */
function settle(): void {
  for (let i = 0; i < 4; i++) { flushMicrotasks(); tick(ADVANCE_MS.tolerated); }
  flushMicrotasks();
}

function begin(s: MergedTrainSession, color: 'w' | 'b', path = ''): void {
  s.start(fenAfter(path), color);
  settle();
}

/** Zieht `san` in der angezeigten Stellung und wartet. */
function play(s: MergedTrainSession, san: string): void {
  const m = new Chess(s.fen).move(san);
  s.onMove(m.from, m.to, m.promotion);
  settle();
}

const at = (s: MergedTrainSession) => normalizeFen(s.fen);

describe('MergedTrainSession (Stellungen üben)', () => {
  it('nach einer Zugumstellung ist die Fortsetzung aus dem anderen Repertoire richtig', fakeAsync(() => {
    const { s } = setup({
      '': ['d4', 'c4'],
      'c4': ['e6'],
      'c4 e6': ['d4'],
      'c4 e6 d4': ['d5'],
      // gelernt als 1.d4 d5 2.c4 e6 3.Nc3
      'd4 d5 c4 e6': ['Nc3'],
    });
    begin(s, 'w');
    play(s, 'c4');
    play(s, 'd4');
    expect(s.phase).toBe('ASK');
    expect(at(s)).toBe(keyAfter('d4 d5 c4 e6'));
    const m = new Chess(s.fen).move('Nc3');
    s.onMove(m.from, m.to);
    expect(s.phase).toBe('GOOD');
    settle();
    expect(s.phase).toBe('END');
    expect(s.mistakes).toEqual([]);
  }));

  it('zwei richtige Züge aus zwei Repertoires gelten beide', fakeAsync(() => {
    for (const san of ['e4', 'd4']) {
      const { s } = setup({ '': ['e4', 'd4'] });
      begin(s, 'w');
      const m = new Chess(s.fen).move(san);
      s.onMove(m.from, m.to);
      expect(s.phase).toBe('GOOD');
      expect(at(s)).toBe(keyAfter(san));
      settle();
    }
  }));

  it('falscher Zug: Nochmal und Lösung zeigen nennen alle richtigen Züge und zählen den Fehler einmal', fakeAsync(() => {
    const { s } = setup({ '': ['e4', 'd4'], 'e4': ['e5'] });
    begin(s, 'w');
    play(s, 'a3');
    expect(s.phase).toBe('WRONG');
    expect(at(s)).toBe(keyAfter('a3'));
    expect(s.playable).toBeFalse();
    s.retry();
    expect(s.phase).toBe('ASK');
    expect(at(s)).toBe(keyAfter(''));
    play(s, 'h3');
    expect(s.tap()).toBeTrue();
    expect(s.phase).toBe('ASK');
    s.showSolution();
    expect(s.phase).toBe('WRONG');
    expect(s.solutions).toEqual(['e4', 'd4']);
    expect(at(s)).toBe(keyAfter('e4'));
    expect(s.questions).toBe(1);
    expect(s.mistakes.length).toBe(1);
    s.next();
    settle();
    expect(at(s)).toBe(keyAfter('e4 e5'));   // weiter auf der gezeigten Lösung
  }));

  it('nur in einer Variante: Hinweis ohne Fehler, der Zug geht zurück', fakeAsync(() => {
    const { s } = setup({ '': ['e4', { san: 'd4', variationOnly: true }] });
    begin(s, 'w');
    s.onMove('d2', 'd4');
    expect(s.phase).toBe('HINT');
    expect(at(s)).toBe(keyAfter('d4'));
    expect(s.playable).toBeFalse();
    tick(HINT_PLAYED_MS);
    expect(s.phase).toBe('HINT');
    expect(at(s)).toBe(keyAfter(''));
    expect(s.playable).toBeTrue();
    expect(s.mistakes).toEqual([]);
    play(s, 'e4');
    expect(s.phase).toBe('END');
    expect(s.questions).toBe(1);
  }));

  it('verdrängter Kurszug: Hinweis ohne Fehler, der Zug geht zurück, richtig ist nur der eigene', fakeAsync(() => {
    const { s, calls } = setup({ '': [{ san: 'e4', lineCount: 9 }, { san: 'd4', own: true }] });
    begin(s, 'w');
    expect(calls).withContext('nicht vorausgeladen').toContain(keyAfter('d4'));
    expect(calls).not.toContain(keyAfter('e4'));
    s.onMove('e2', 'e4');
    expect(s.phase).toBe('HINT');
    expect(s.hint).toBe('displaced');
    expect(s.ownMoves).toEqual(['d4']);
    tick(HINT_PLAYED_MS);
    expect(at(s)).toBe(keyAfter(''));
    expect(s.playable).toBeTrue();
    expect(s.mistakes).toEqual([]);
    s.showSolution();
    expect(s.solutions).toEqual(['d4']);
  }));

  it('Zug in einer Variante behält seinen eigenen Hinweis', fakeAsync(() => {
    const { s } = setup({ '': ['e4', { san: 'd4', variationOnly: true }] });
    begin(s, 'w');
    s.onMove('d2', 'd4');
    expect(s.hint).toBe('variationOnly');
    tick(HINT_PLAYED_MS);
  }));

  it('der eigene Zug steht nur in einer Variante: die Stellung wird trotzdem gestellt', fakeAsync(() => {
    const { s } = setup({ '': ['e4', { san: 'd4', own: true, variationOnly: true }] });
    begin(s, 'w');
    expect(s.phase).toBe('ASK');
    s.onMove('e2', 'e4');
    expect(s.hint).toBe('displaced');
    tick(HINT_PLAYED_MS);
    play(s, 'd4');
    expect(s.phase).toBe('END');
    expect(s.mistakes).toEqual([]);
  }));

  it('Gegnerzüge verdrängt ein eigener Zug nie', fakeAsync(() => {
    const { s } = setup({ '': ['e4'], 'e4': [{ san: 'c5', lineCount: 5 }, { san: 'e5', own: true }] });
    begin(s, 'w');
    play(s, 'e4');
    expect(at(s)).toBe(keyAfter('e4 c5'));
  }));

  it('nur Züge in Varianten an der eigenen Stellung: der Weg endet', fakeAsync(() => {
    const { s } = setup({ '': [{ san: 'd4', variationOnly: true }] });
    begin(s, 'w');
    expect(s.phase).toBe('END');
    expect(s.questions).toBe(0);
  }));

  it('Zug nur über Zugumstellung: richtig mit Hinweis, als Lösung aber nicht genannt', fakeAsync(() => {
    const table = { '': ['e4', { san: 'Nf3', transposition: true }] };
    const a = setup(table);
    begin(a.s, 'w');
    a.s.onMove('g1', 'f3');
    expect(a.s.phase).toBe('GOOD');
    expect(a.s.transposition).toBeTrue();
    settle();

    const b = setup(table);
    begin(b.s, 'w');
    b.s.showSolution();
    expect(b.s.solutions).toEqual(['e4']);

    const c = setup({ '': [{ san: 'Nf3', transposition: true }] });
    begin(c.s, 'w');
    c.s.showSolution();
    expect(c.s.solutions).toEqual(['Nf3']);   // gibt es keinen anderen, ist er die Lösung
  }));

  it('Gegnerzüge: meiste Linien zuerst, Varianten nie, nach dem Wegende zurück zur letzten Verzweigung', fakeAsync(() => {
    const { s } = setup({
      'e4': [{ san: 'c5', lineCount: 3 }, { san: 'e5', lineCount: 5 }, { san: 'a6', lineCount: 9, variationOnly: true }],
      'e4 e5': ['Nf3'],
      'e4 e5 Nf3': [{ san: 'Nc6', lineCount: 4 }, { san: 'd6', lineCount: 1 }],
      'e4 e5 Nf3 Nc6': ['Bb5'],
      'e4 e5 Nf3 d6': ['d4'],
      'e4 c5': ['Nf3'],
    });
    begin(s, 'w', 'e4');                                     // der Gegner ist beim Start am Zug
    expect(at(s)).toBe(keyAfter('e4 e5'));
    play(s, 'Nf3');
    expect(at(s)).toBe(keyAfter('e4 e5 Nf3 Nc6'));
    play(s, 'Bb5');
    expect(s.phase).toBe('END');
    s.next();
    settle();
    expect(at(s)).toBe(keyAfter('e4 e5 Nf3 d6'));            // die letzte Verzweigung, nicht der Anfang
    play(s, 'd4');
    s.tap();
    settle();
    expect(at(s)).toBe(keyAfter('e4 c5'));
    play(s, 'Nf3');
    s.next();
    expect(s.phase).toBe('DONE');
    expect(s.questions).toBe(4);
    expect(s.canPractise).toBeFalse();
  }));

  it('jede Stellung nur einmal: eine Zugumstellung wird nicht noch einmal gefragt', fakeAsync(() => {
    const { s } = setup({
      'd4': [{ san: 'd5', lineCount: 2 }, { san: 'e6', lineCount: 1 }],
      'd4 d5': ['c4'],
      'd4 d5 c4': ['e6'],
      'd4 d5 c4 e6': ['Nc3'],
      'd4 e6': ['c4'],
      'd4 e6 c4': ['d5'],
    });
    begin(s, 'w', 'd4');
    play(s, 'c4');
    play(s, 'Nc3');
    s.next();
    settle();
    expect(at(s)).toBe(keyAfter('d4 e6'));
    play(s, 'c4');
    // 2…d5 führt in die schon durchgespielte Stellung: kein unbekannter Gegnerzug mehr
    expect(s.phase).toBe('END');
    expect(s.questions).toBe(3);
    s.next();
    expect(s.phase).toBe('DONE');
  }));

  it('Zugwiederholung beendet den Weg', fakeAsync(() => {
    const { s } = setup({ '': ['Nf3'], 'Nf3': ['Nf6'], 'Nf3 Nf6': ['Ng1'], 'Nf3 Nf6 Ng1': ['Ng8'] });
    begin(s, 'w');
    play(s, 'Nf3');
    play(s, 'Ng1');
    expect(s.phase).toBe('END');
    expect(s.questions).toBe(2);
    s.next();
    expect(s.phase).toBe('DONE');
  }));

  it('nach 60 Halbzügen ist Schluss', fakeAsync(() => {
    let plies = 0;
    // Ein Baum ohne Ende und ohne Wiederholung: in jeder Stellung genau der erste Zug, der in eine neue führt.
    const seen = new Set<string>();
    const s = new MergedTrainSession(position => {
      const c = new Chess(position);
      seen.add(normalizeFen(position));
      const m = c.moves({ verbose: true }).find(v => !seen.has(normalizeFen(v.after)))!;
      return Promise.resolve({ known: true, repertoires: [], moves: [
        { san: m.san, uci: m.from + m.to + (m.promotion ?? ''), lineCount: 1, transposition: false, variationOnly: false, own: false, ownFile: false, repertoires: [] },
      ] });
    }, () => {});
    s.start(new Chess().fen(), 'w');
    settle();
    while (s.phase === 'ASK' && plies < 100) {
      s.showSolution();
      s.next();
      settle();
      plies++;
    }
    expect(s.phase).toBe('END');
    expect(plies).toBe(MAX_PATH_PLIES / 2);
  }));

  it('Matt beendet den Weg', fakeAsync(() => {
    const { s } = setup({ 'f3': ['e5'], 'f3 e5': ['g4'], 'f3 e5 g4': ['Qh4#'] });
    begin(s, 'b', 'f3');
    play(s, 'e5');
    play(s, 'Qh4#');
    expect(s.phase).toBe('END');
    s.next();
    expect(s.phase).toBe('DONE');
  }));

  it('Unterverwandlung ist ein eigener Zug', fakeAsync(() => {
    const before = 'd4 d5 c4 e5 dxe5 d4 e3 Bb4+ Bd2 dxe3 Bxb4 exf2+ Ke2';
    const { s } = setup({ [before]: ['fxg1=N+'] });
    begin(s, 'b', before);
    s.onMove('f2', 'g1', 'q');
    expect(s.phase).toBe('WRONG');
    s.retry();
    s.onMove('f2', 'g1', 'n');
    expect(s.phase).toBe('GOOD');
    expect(at(s)).toBe(keyAfter(`${before} fxg1=N+`));
    settle();
  }));

  it('Netzfehler: ERROR, Wiederholen setzt an derselben Stelle fort', fakeAsync(() => {
    const { s, failing } = setup({ '': ['e4'], 'e4': ['e5'], 'e4 e5': ['Nf3'] });
    failing.add(keyAfter('e4'));
    begin(s, 'w');
    play(s, 'e4');
    expect(s.phase).toBe('ERROR');
    expect(at(s)).toBe(keyAfter('e4'));
    failing.clear();
    s.retry();
    settle();
    expect(s.phase).toBe('ASK');
    expect(at(s)).toBe(keyAfter('e4 e5'));
    expect(s.questions).toBe(2);
  }));

  it('lädt zwei Halbzüge im Voraus und fragt jede Stellung nur einmal an', fakeAsync(() => {
    const { s, calls } = setup({ '': ['e4'], 'e4': ['e5'], 'e4 e5': ['Nf3'], 'e4 e5 Nf3': ['Nc6'] });
    s.start(fenAfter(''), 'w');
    flushMicrotasks();
    expect(calls).toEqual([keyAfter(''), keyAfter('e4'), keyAfter('e4 e5')]);
    play(s, 'e4');
    play(s, 'Nf3');
    expect(new Set(calls).size).toBe(calls.length);
  }));

  it('späte Antworten nach Neustart und dispose zählen nicht', fakeAsync(() => {
    const { s, changes } = setup({ '': ['e4'], 'd4': ['d5'] });
    s.start(fenAfter(''), 'w');
    s.start(fenAfter('d4'), 'w');                            // neuer Start, bevor die erste Antwort da ist
    settle();
    expect(at(s)).toBe(keyAfter('d4 d5'));
    expect(s.questions).toBe(0);

    s.start(fenAfter('c4'), 'b');                            // noch nicht geladen
    s.dispose();
    const before = changes();
    settle();
    expect(changes()).toBe(before);
    expect(s.phase).toBe('LOADING');
  }));

  it('„Nochmal üben“ fragt genau die falschen Stellungen erneut', fakeAsync(() => {
    const { s } = setup({ '': ['e4'], 'e4': ['e5'], 'e4 e5': ['Nf3'] });
    begin(s, 'w');
    play(s, 'd4');
    s.retry();
    play(s, 'e4');
    play(s, 'Nf3');
    s.next();
    expect(s.phase).toBe('DONE');
    expect(s.mistakes.map(m => [normalizeFen(m.fen), m.solutions])).toEqual([[keyAfter(''), ['e4']]]);
    expect(s.canPractise).toBeTrue();
    s.practise();
    settle();
    expect(s.phase).toBe('ASK');
    expect(at(s)).toBe(keyAfter(''));
    expect(s.questions).toBe(1);
    expect(s.mistakes).toEqual([]);
    play(s, 'e4');
    expect(s.phase).toBe('DONE');                            // kein Gegnerzug, keine Fortsetzung
    expect(s.canPractise).toBeFalse();
  }));

  it('startWith fragt nur die gegebenen Stellungen, je für die Seite am Zug, und überspringt eine ohne Zug', fakeAsync(() => {
    const { s } = setup({ 'e4': ['c5'], 'd4 d5': ['c4'] });
    s.startWith([fenAfter('e4'), fenAfter('a3'), fenAfter('d4 d5')]);
    settle();
    expect([s.phase, s.color, at(s)]).toEqual(['ASK', 'b', keyAfter('e4')]);
    play(s, 'c5');
    expect([s.phase, s.color, at(s)]).toEqual(['ASK', 'w', keyAfter('d4 d5')]);
    play(s, 'e4');
    s.showSolution();
    s.next();
    expect([s.phase, s.questions, s.mistakes.length]).toEqual(['DONE', 2, 1]);
  }));

  it('`task` zählt je neuer Aufgabe, nicht je Zug: neuer Weg und nächste Stellung bei „Nochmal üben“', fakeAsync(() => {
    const { s } = setup({ '': ['e4'], 'e4': [{ san: 'e5', lineCount: 2 }, { san: 'c5', lineCount: 1 }], 'e4 e5': ['Nf3'], 'e4 c5': ['Nc3'] });
    begin(s, 'w');
    const first = s.task;
    play(s, 'a3');
    s.retry();
    play(s, 'e4');
    play(s, 'a3');
    s.showSolution();
    s.next();
    settle();
    expect(s.phase).toBe('END');
    expect(s.task).withContext('derselbe Weg').toBe(first);
    s.next();
    settle();
    expect(at(s)).toBe(keyAfter('e4 c5'));
    expect(s.task).withContext('neuer Weg').toBe(first + 1);
    play(s, 'Nc3');
    s.next();
    expect(s.phase).toBe('DONE');
    s.practise();
    settle();
    expect(s.task).withContext('erste Stellung').toBe(first + 2);
    play(s, 'e4');
    expect(at(s)).toBe(keyAfter('e4 e5'));
    expect(s.task).withContext('zweite Stellung').toBe(first + 3);
  }));

  it('„Beenden“ geht sofort zum Ergebnis', fakeAsync(() => {
    const { s } = setup({ '': ['e4'] });
    begin(s, 'w');
    s.finish();
    expect(s.phase).toBe('DONE');
    expect(s.playable).toBeFalse();
    settle();
    expect(s.phase).toBe('DONE');
    s.dispose();
    tick(OPP_MOVE_DELAY_MS);
  }));

  it('am Deckel kommt derselbe Gegnerzug nicht wieder; ein früherer Zweig wird noch gespielt, dann ist Schluss', fakeAsync(() => {
    // Ein langer Weg ohne Stellungswiederholung: je Halbzug der erste Zug (alphabetisch), der Neues bringt.
    const chess = new Chess();
    const line: string[] = [];
    const seen = new Set([normalizeFen(chess.fen())]);
    while (line.length <= MAX_PATH_PLIES) {
      const san = chess.moves().sort().find(candidate => {
        const probe = new Chess(chess.fen());
        probe.move(candidate);
        return !probe.isGameOver() && !seen.has(normalizeFen(probe.fen()));
      })!;
      chess.move(san);
      seen.add(normalizeFen(chess.fen()));
      line.push(san);
    }
    const table: Record<string, Spec[]> = {};
    line.forEach((san, i) => (table[line.slice(0, i).join(' ')] = [{ san, lineCount: 2 }]));
    // Der Nebenzweig führt zu einer Stellung, die der lange Weg nie erreicht (sonst gälte sie schon als gespielt).
    const other = new Chess(fenAfter(line[0])).moves().sort().find(san => !seen.has(keyAfter(`${line[0]} ${san}`)))!;
    table[line[0]].push({ san: other, lineCount: 1 });

    const { s } = setup(table);
    begin(s, 'w');
    for (let i = 0; i < MAX_PATH_PLIES && s.phase === 'ASK'; i += 2) play(s, line[i]);
    expect(s.phase).toBe('END');

    s.next();
    settle();
    expect(at(s)).toBe(keyAfter(`${line[0]} ${other}`));
    expect(s.phase).toBe('END');
    s.next();
    settle();
    expect(s.phase).toBe('DONE');
  }));

  it('ohne Zug an der Startstellung ist die Sitzung leer, Tippen tut nichts; ein Wegende nach einer Frage ist es nicht', fakeAsync(() => {
    const none = setup({});
    begin(none.s, 'w');
    expect(none.s.phase).toBe('END');
    expect(none.s.empty).toBeTrue();
    expect(none.s.tap()).toBeFalse();
    expect(none.s.phase).toBe('END');
    const one = setup({ '': ['e4'] });
    begin(one.s, 'w');
    expect(one.s.empty).toBeFalse();
    play(one.s, 'e4');
    expect(one.s.phase).toBe('END');
    expect(one.s.empty).toBeFalse();
  }));
});
