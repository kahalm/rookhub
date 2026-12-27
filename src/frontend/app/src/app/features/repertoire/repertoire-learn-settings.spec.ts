import { parsePgnText } from '../../shared/pgn-viewer/pgn-parser';
import {
  DEFAULT_LEARN_SETTINGS, LEARN_SETTINGS_KEY, LearnSettings, learnPortions, readLearnSettings, saveLearnSettings,
} from './repertoire-learn-settings';
import { TrainerSession } from './repertoire-trainer-session';

describe('Lernen in Portionen (#88)', () => {
  beforeEach(() => localStorage.removeItem(LEARN_SETTINGS_KEY));
  afterEach(() => localStorage.removeItem(LEARN_SETTINGS_KEY));

  it('gleichmäßig: 7 am Stück, 8 als 4 + 4, 9 als 5 + 4, 14 als 7 + 7, 15 als 5 + 5 + 5', () => {
    const p = (n: number) => learnPortions(n, 7, true);
    expect([7, 8, 9, 14, 15].map(p)).toEqual([[7], [4, 4], [5, 4], [7, 7], [5, 5, 5]]);
    expect(p(0)).toEqual([]);
  });

  it('nicht gleichmäßig: Portionen werden aufgefüllt, der Rest kommt zuletzt', () => {
    expect([7, 9, 15].map(n => learnPortions(n, 7, false))).toEqual([[7], [7, 2], [7, 7, 1]]);
  });

  it('Vorgabe wie bisher; Unsinn im Speicher fällt auf die Vorgabe bzw. in die Grenzen', () => {
    expect(readLearnSettings()).toEqual({ size: 1, even: true, passes: 3, whole: true });
    localStorage.setItem(LEARN_SETTINGS_KEY, '{"size":99,"passes":0,"even":"ja"}');
    expect(readLearnSettings()).toEqual({ size: 20, even: true, passes: 1, whole: true });
    saveLearnSettings({ size: 7, even: false, passes: 2, whole: false });
    expect(readLearnSettings()).toEqual({ size: 7, even: false, passes: 2, whole: false });
  });

  /** Spielt eine Linie durch: Zeit läuft in kleinen Schritten, jeder verlangte Zug wird richtig gespielt. */
  function learn(pgn: string, settings: Partial<LearnSettings>, color: 'w' | 'b' = 'w') {
    let timers: { fn: () => void }[] = [];
    const learned: string[] = [];
    const s = new TrainerSession({
      changed: () => {}, colorOf: () => color, lineLearned: k => learned.push(k), lineReviewed: () => {}, wrongMove: () => {}, retryAfterWrong: () => {},
    }, {
      setTimeout: fn => { const t = { fn }; timers.push(t); return t; },
      clearTimeout: t => { timers = timers.filter(x => x !== t); },
    });
    s.mode = 'learn';
    s.learnSettings = { ...DEFAULT_LEARN_SETTINGS, ...settings };
    s.start(parsePgnText(pgn));
    const log: string[] = [];
    for (let i = 0; i < 400 && s.phase !== 'LINE_DONE'; i++) {
      const san = s.currentLine!.moves[s.currentPly]?.san;
      if (s.phase === 'COMMENT') { log.push('halt'); s.tap(); }
      else if (s.phase === 'LEARN_SHOW') { log.push(`zeigt ${san}`); if (!s.tap()) timers.shift()!.fn(); }
      else if (s.dests.size) {
        const m = s.currentLine!.moves[s.currentPly];
        log.push(san);
        expect(s.movesInLine.some(t => t.ply === s.currentPly)).withContext('gesuchter Zug verdeckt').toBe(!s.fromMemory);
        s.onMove({ orig: m.from as never, dest: m.to as never });
      } else timers.shift()!.fn();
    }
    return { s, log, learned };
  }
  const PGN = '[Event "R"]\n[White "x"]\n[Black "A"]\n\n1. e4 e5 {Antwort.} 2. Nf3 Nc6 3. Bb5 a6 *\n';

  it('Portion ansehen, dann so oft wie eingestellt selbst spielen, zum Schluss die ganze Linie', () => {
    const { s, log, learned } = learn(PGN, { size: 2, passes: 2 });
    expect(log).toEqual([
      'zeigt e4', 'halt', 'zeigt Nf3', 'e4', 'Nf3', 'e4', 'Nf3',
      'zeigt Bb5', 'Bb5', 'Bb5',
      'e4', 'Nf3', 'Bb5',
    ]);
    expect([learned.length, s.phase, s.pendingRepeat, s.currentPly]).toEqual([1, 'LINE_DONE', false, 6]);
    expect(s.learnStatus).withContext('fertig: keine Statuszeile').toBeNull();
  });

  it('passt alles in eine Portion, entfällt die Schlussrunde; ohne Haken ebenso', () => {
    expect(learn(PGN, { size: 7, passes: 1 }).log).toEqual(['zeigt e4', 'halt', 'zeigt Nf3', 'zeigt Bb5', 'e4', 'Nf3', 'Bb5']);
    expect(learn(PGN, { size: 2, passes: 1, whole: false }).log.slice(-2)).toEqual(['zeigt Bb5', 'Bb5']);
  });

  it('mit Schwarz zählen die schwarzen Züge', () => {
    const { log, learned } = learn(PGN, { size: 2, passes: 1, whole: false }, 'b');
    expect(log).toEqual(['zeigt e5', 'zeigt Nc6', 'e5', 'Nc6', 'zeigt a6', 'a6']);
    expect(learned.length).toBe(1);
  });

  it('Zug für Zug: Zahl der Durchgänge einstellbar', () => {
    const one = learn(PGN, { passes: 1 });
    expect([one.learned.length, one.s.pendingRepeat]).toEqual([1, false]);
    const three = learn(PGN, {});
    expect([three.learned.length, three.s.pendingRepeat, three.s.portionEnds]).toEqual([0, true, []]);
  });

  it('falscher Zug beim Erinnern zeigt den Zug und lässt ihn noch einmal spielen', () => {
    let timers: (() => void)[] = [];
    const s = new TrainerSession({
      changed: () => {}, colorOf: () => 'w', lineLearned: () => {}, lineReviewed: () => {}, wrongMove: () => {}, retryAfterWrong: () => {},
    }, { setTimeout: fn => { timers.push(fn); return fn; }, clearTimeout: t => { timers = timers.filter(x => x !== t); } });
    s.mode = 'learn';
    s.learnSettings = { size: 7, even: true, passes: 1, whole: true };
    s.start(parsePgnText(PGN));
    while (s.phase !== 'PLAYING' || !s.dests.size) { if (!s.tap()) timers.shift()!(); }
    expect([s.currentPly, s.portionStage]).toEqual([0, 'play']);
    s.onMove({ orig: 'a2', dest: 'a3' });
    expect(s.phase).toBe('LEARN_SHOW');
    timers.shift()!();
    expect([s.phase, s.currentPly, s.portionStage]).toEqual(['PLAYING', 0, 'play']);
  });

  it('neue Einstellung: laufende Linie beginnt von vorn, eine gelernte bleibt gelernt', () => {
    const done = learn(PGN, { size: 7, passes: 1 });
    done.s.useLearnSettings({ size: 2, even: true, passes: 1, whole: true });
    expect(done.s.phase).toBe('LINE_DONE');
    const open = learn(PGN, {});            // steht nach dem ersten Durchgang
    open.s.useLearnSettings({ size: 2, even: true, passes: 1, whole: true });
    expect([open.s.phase, open.s.currentPly, open.s.learnPass, open.s.portionEnds]).toEqual(['LEARN_SHOW', 0, 0, [3, 6]]);
  });
});
