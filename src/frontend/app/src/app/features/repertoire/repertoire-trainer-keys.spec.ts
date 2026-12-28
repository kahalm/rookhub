import { parsePgnText } from '../../shared/pgn-viewer/pgn-parser';
import { TrainerKeyActions, handleTrainerKey } from './repertoire-trainer-keys';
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
      changed: () => {}, colorOf: () => 'w', lineLearned: () => {}, lineReviewed: () => {}, wrongMove: () => {}, retryAfterWrong: () => {},
    }, { setTimeout: fn => { timers.push(fn); return fn; }, clearTimeout: t => { timers = timers.filter(x => x !== t); } });
    page = {
      canPause: true, pauseLine: () => calls.push('pause'), canToggleComments: true, toggleShowComments: () => calls.push('kommentare'),
      reviewEngineAvailable: true, toggleReviewEngine: () => calls.push('engine'), analysisLink: '/analysis',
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
    press('ArrowLeft');
    expect(s.reviewPly).toBe(2);
    press('Home');
    expect(s.reviewPly).toBe(0);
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
