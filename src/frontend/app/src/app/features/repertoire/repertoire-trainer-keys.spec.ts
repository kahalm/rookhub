import { parsePgnText } from '../../shared/pgn-viewer/pgn-parser';
import { TrainerKeyActions, handleTrainerKey } from './repertoire-trainer-keys';
import { TrainerReading } from './repertoire-trainer-reading';
import { TrainerPeek } from './repertoire-trainer-peek';
import { TrainerSession } from './repertoire-trainer-session';

describe('Tasten im Repertoire-Trainer', () => {
  const PGN = '[Event "R"]\n[White "x"]\n[Black "A"]\n\n1. e4 e5 2. Nf3 *\n';
  let timers: (() => void)[];
  let calls: string[];
  let s: TrainerSession;
  let page: TrainerKeyActions;

  beforeEach(() => {
    timers = []; calls = [];
    s = new TrainerSession({
      changed: () => page?.reading.sessionChanged(), colorOf: () => 'w', lineLearned: () => {}, lineReviewed: () => {}, wrongMove: () => {}, retryAfterWrong: () => {},
    }, { setTimeout: fn => { timers.push(fn); return fn; }, clearTimeout: t => { timers = timers.filter(x => x !== t); } });
    page = {
      canPause: true, pauseLine: () => calls.push('pause'), canToggleComments: true, toggleShowComments: () => calls.push('kommentare'),
      reading: new TrainerReading(() => s, () => undefined), toggleReading: () => page.reading.toggle(),
      reviewEngineAvailable: true, toggleReviewEngine: () => calls.push('engine'), analysisLink: '/analysis',
      peek: new TrainerPeek(() => s), endPeek: () => page.peek.close(),
    };
  });

  function press(key: string, init: KeyboardEventInit = {}): boolean {
    const e = new KeyboardEvent('keydown', { key, cancelable: true, ...init });
    handleTrainerKey(e, s, page);
    return e.defaultPrevented;
  }
  const move = (orig: string, dest: string) => s.onMove({ orig: orig as never, dest: dest as never });

  it('nach einem Fehlzug: M = Mausrutscher, L = Lösung zeigen, Leertaste danach = Weiter', () => {
    s.start(parsePgnText(PGN));
    expect([press('m'), press('l')]).withContext('ohne Fehlzug wirkungslos').toEqual([false, false]);
    move('d2', 'd4');
    expect(press('m')).toBeTrue();
    expect([s.phase, s.wrong]).toEqual(['PLAYING', 0]);
    move('d2', 'd4');
    expect(press('L')).toBeTrue();
    expect([s.wrongRevealed, s.wrong]).toEqual([true, 1]);
    expect(press(' ')).toBeTrue();
    expect([s.phase, s.currentPly, s.oppMoving]).toEqual(['PLAYING', 1, true]);
  });

  it('Ansehen einer anderen Stellung: Pfeile blättern, nie weiter als bekannt; Leertaste geht zurück, und das Lernen läuft weiter', () => {
    const [line, other] = parsePgnText(PGN + '\n[Event "R"]\n[White "y"]\n[Black "A"]\n\n1. e4 c5 2. Nf3 *\n');
    s.start([line, other]);
    move('e2', 'e4');
    page.peek.show(line, 1, null);
    expect(page.peek.isOpen).withContext('„richtig“ steht noch kurz').toBeFalse();
    timers.shift()!(); timers.shift()!();
    expect(s.currentPly).toBe(2);
    page.peek.show(line, 1, null);
    press('ArrowRight'); press('ArrowRight');
    expect([page.peek.ply, page.peek.label]).withContext('der gesuchte Zug bleibt verdeckt').toEqual([2, '1… e5']);
    press('Home');
    expect(page.peek.fen).toBe(line.fens[0]);
    page.peek.show(other, 2, null);
    press('End');
    expect([page.peek.other, page.peek.ply, page.peek.moves.length]).toEqual([true, 3, 3]);
    expect(press(' ')).toBeTrue();
    expect([page.peek.isOpen, s.phase, s.currentPly]).toEqual([false, 'PLAYING', 2]);
  });

  it('Ansehen hält den laufenden Gegnerzug an und setzt ihn danach fort', () => {
    const [line] = parsePgnText(PGN);
    s.start([line]);
    move('e2', 'e4'); timers.shift()!();
    page.peek.show(line, 0, null);
    expect(timers.length).toBe(0);
    page.peek.close();
    expect(timers.length).toBe(1);
    timers.shift()!();
    expect(s.currentPly).toBe(2);
  });

  it('„Diese Linie lernen“ zieht sie vor, die laufende kommt danach', () => {
    const name = () => s.queue.map(l => l.headers['White']);
    s.start(parsePgnText(['a', 'b', 'c'].map(x => PGN.replace('"x"', `"${x}"`)).join('\n')));
    s.jumpTo(s.queue[2]);
    expect([name(), s.qIndex]).toEqual([['c', 'a', 'b'], 0]);
    s.skipLine();
    s.jumpTo(s.queue[0]);
    expect([name(), s.qIndex]).withContext('schon erledigte Linie noch einmal').toEqual([['c', 'a', 'b'], 0]);
  });

  it('Lernen: ← = Zug zurück; bei fertiger Linie blättert sie', () => {
    s.mode = 'learn';
    s.learnSettings = { ...s.learnSettings, passes: 1 };
    s.start(parsePgnText(PGN));
    expect(press('ArrowLeft')).withContext('am Anfang').toBeFalse();
    timers.shift()!(); move('e2', 'e4');
    expect(press('ArrowLeft')).toBeTrue();
    expect([s.phase, s.currentPly]).toEqual(['LEARN_SHOW', 0]);
    press(' '); move('e2', 'e4'); timers.shift()!(); timers.shift()!(); timers.shift()!(); move('g1', 'f3');
    expect(s.phase).toBe('LINE_DONE');
    press('r');   // die Leseansicht liegt darüber
    press('ArrowLeft');
    expect(s.reviewPly).toBe(2);
    press('Home');
    expect(s.reviewPly).toBe(0);
  });

  it('R = Leseansicht beim Lernen: das Lernen ruht und geht an derselben Stelle weiter', () => {
    s.mode = 'learn';
    s.start(parsePgnText(PGN));
    expect(press('r')).toBeTrue();
    expect([page.reading.isOpen, timers.length, page.reading.ply]).toEqual([true, 0, 1]);
    expect([press('ArrowLeft'), press('k')]).withContext('gehört der Leseansicht').toEqual([false, false]);
    press(' ');
    expect([page.reading.isOpen, s.phase, s.learnWaits]).toEqual([false, 'LEARN_SHOW', true]);
    press(' '); move('e2', 'e4');
    press('r'); press('r');
    expect([s.oppMoving, timers.length]).withContext('die Antwort kommt noch').toEqual([true, 1]);
    timers.shift()!();
    expect(s.currentPly).toBe(2);
  });

  it('nach der gelernten Linie geht die Leseansicht von selbst auf, mit der nächsten wieder zu', () => {
    s.mode = 'learn';
    s.learnSettings = { ...s.learnSettings, passes: 2 };
    s.start(parsePgnText(PGN + '\n' + PGN));
    const through = () => { while (s.phase !== 'LINE_DONE') { if (s.dests.size) { const m = s.currentLine!.moves[s.currentPly]; move(m.from, m.to); } else timers.shift()!(); } };
    through();
    expect(page.reading.isOpen).withContext('ein Durchgang fehlt noch').toBeFalse();
    press(' '); through();
    expect([page.reading.isOpen, page.reading.ply]).toEqual([true, 3]);
    page.reading.cursor.previous();
    press('r');
    expect([page.reading.isOpen, s.reviewPly]).toEqual([false, 2]);
    press('r'); press(' ');
    expect([page.reading.isOpen, s.qIndex, s.phase]).toEqual([false, 1, 'LEARN_SHOW']);
  });

  it('beim Abfragen gibt es die Leseansicht erst bei fertiger Linie, und sie geht nicht von selbst auf', () => {
    s.start(parsePgnText(PGN));
    expect(press('r')).toBeFalse();
    s.currentPly = 3; s.phase = 'LINE_DONE'; page.reading.sessionChanged();
    expect(page.reading.isOpen).toBeFalse();
    expect(press('r')).toBeTrue();
  });

  it('E = Engine und A = Analysebrett nur bei fertiger Linie; P und K immer, nie mit Strg', () => {
    const open = spyOn(window, 'open');
    s.start(parsePgnText(PGN));
    expect([press('e'), press('a'), press('p'), press('k')]).toEqual([false, false, true, true]);
    s.phase = 'LINE_DONE';
    expect([press('e'), press('a')]).toEqual([true, true]);
    expect(open).toHaveBeenCalledOnceWith('/analysis', '_blank', 'noopener');
    expect(press('p', { ctrlKey: true })).toBeFalse();
    expect(calls).toEqual(['pause', 'kommentare', 'engine']);
  });
});
