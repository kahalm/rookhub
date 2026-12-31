import { ParsedGame, parsePgnText } from '../../shared/pgn-viewer/pgn-parser';
import {
  DEFAULT_LEARN_SETTINGS, LEARN_SETTINGS_KEY, LearnSettings, changesLearning, learnPortions, readLearnSettings, saveLearnSettings,
} from './repertoire-learn-settings';
import { LearnedMoves } from './repertoire-learned-moves';
import { TrainerReading } from './repertoire-trainer-reading';
import { TrainerSession } from './repertoire-trainer-session';
import { LineReadings } from './repertoire-trainer-text';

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
    expect(readLearnSettings()).toEqual({ size: 1, even: true, passes: 3, whole: true, onlyNew: false, read: true, secondBoard: 1100 });
    localStorage.setItem(LEARN_SETTINGS_KEY, '{"size":99,"passes":0,"even":"ja"}');
    expect(readLearnSettings()).toEqual({ size: 20, even: true, passes: 1, whole: true, onlyNew: false, read: true, secondBoard: 1100 });
    saveLearnSettings({ size: 7, even: false, passes: 2, whole: false, onlyNew: false, read: false, secondBoard: 1100 });
    expect(readLearnSettings()).toEqual({ size: 7, even: false, passes: 2, whole: false, onlyNew: false, read: false, secondBoard: 1100 });
  });

  /** Spielt eine Linie durch: Zeit läuft in kleinen Schritten, jeder verlangte Zug wird richtig gespielt. */
  function learn(pgn: string, settings: Partial<LearnSettings>, color: 'w' | 'b' = 'w', learnFrom?: (l: ParsedGame) => number) {
    let timers: { fn: () => void }[] = [];
    const learned: string[] = [];
    const s = new TrainerSession({
      changed: () => {}, learnFrom, colorOf: () => color, lineLearned: k => learned.push(k), lineReviewed: () => {}, wrongMove: () => {}, retryAfterWrong: () => {},
    }, {
      setTimeout: fn => { const t = { fn }; timers.push(t); return t; },
      clearTimeout: t => { timers = timers.filter(x => x !== t); },
    });
    s.mode = 'learn';
    s.learnSettings = { ...DEFAULT_LEARN_SETTINGS, read: false, ...settings };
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
    s.learnSettings = { size: 7, even: true, passes: 1, whole: true, onlyNew: false, read: false, secondBoard: 1100 };
    s.start(parsePgnText(PGN));
    while (s.phase !== 'PLAYING' || !s.dests.size) { if (!s.tap()) timers.shift()!(); }
    expect([s.currentPly, s.portionStage]).toEqual([0, 'play']);
    s.onMove({ orig: 'a2', dest: 'a3' });
    expect(s.phase).toBe('LEARN_SHOW');
    timers.shift()!();
    expect([s.phase, s.currentPly, s.portionStage]).toEqual(['PLAYING', 0, 'play']);
  });

  it('zweites Brett: ab einer Fensterbreite, 0 = aus, Unbekanntes = Vorgabe; es ändert am Lernen nichts', () => {
    const read = (secondBoard: unknown) => { localStorage.setItem(LEARN_SETTINGS_KEY, JSON.stringify({ secondBoard })); return readLearnSettings().secondBoard; };
    expect([0, 1, 600, 1100, 1600, 777, 'an'].map(read)).toEqual([0, 1, 600, 1100, 1600, 1100, 1100]);
    expect(changesLearning(DEFAULT_LEARN_SETTINGS, { ...DEFAULT_LEARN_SETTINGS, secondBoard: 0 })).toBeFalse();
    expect(changesLearning(DEFAULT_LEARN_SETTINGS, { ...DEFAULT_LEARN_SETTINGS, passes: 1 })).toBeTrue();
  });

  it('neue Einstellung: laufende Linie beginnt von vorn, eine gelernte bleibt gelernt', () => {
    const done = learn(PGN, { size: 7, passes: 1 });
    done.s.useLearnSettings({ size: 2, even: true, passes: 1, whole: true, onlyNew: false, read: false, secondBoard: 1100 });
    expect(done.s.phase).toBe('LINE_DONE');
    const open = learn(PGN, {});            // steht nach dem ersten Durchgang
    open.s.useLearnSettings({ size: 2, even: true, passes: 1, whole: true, onlyNew: false, read: false, secondBoard: 1100 });
    expect([open.s.phase, open.s.currentPly, open.s.learnPass, open.s.portionEnds]).toEqual(['LEARN_SHOW', 0, 0, [3, 6]]);
  });

  describe('Portion lesen', () => {
    function reader(settings: Partial<LearnSettings>, pgn = PGN, color: 'w' | 'b' = 'w') {
      let timers: (() => void)[] = [];
      const s: TrainerSession = new TrainerSession({
        changed: () => reading?.sessionChanged(), colorOf: () => color, lineLearned: () => {}, lineReviewed: () => {}, wrongMove: () => {}, retryAfterWrong: () => {},
      }, { setTimeout: fn => { timers.push(fn); return fn; }, clearTimeout: t => { timers = timers.filter(x => x !== t); } });
      const reading = new TrainerReading(() => s, new LineReadings(() => undefined));
      s.mode = 'learn';
      s.learnSettings = { ...DEFAULT_LEARN_SETTINGS, size: 2, passes: 1, whole: false, ...settings };
      s.start(parsePgnText(pgn));
      const play = () => {
        while (s.phase === 'PLAYING' || s.phase === 'FEEDBACK' || s.phase === 'COMMENT') {
          if (s.phase === 'COMMENT') { s.tap(); continue; }
          if (!s.dests.size) { timers.shift()!(); continue; }
          const m = s.currentLine!.moves[s.currentPly];
          s.onMove({ orig: m.from as never, dest: m.to as never });
        }
      };
      return { s, reading, play, timers: () => timers.length };
    }
    const text = (r: TrainerReading) => r.cursor.lines()[0].moves.map(m => m.san);

    it('die Züge der Portion stehen da, bis man sie spielt; danach kommt die nächste', () => {
      const { s, reading, play, timers } = reader({});
      expect([s.phase, s.portionMoves, reading.portion, timers()]).toEqual(['READ', 2, true, 0]);
      expect(text(reading)).toEqual(['e4', 'e5', 'Nf3']);
      reading.cursor.next(); reading.cursor.next();
      reading.close();
      expect([s.phase, s.currentPly, s.portionStage, reading.isOpen]).withContext('gespielt wird ab dem Anfang der Portion').toEqual(['PLAYING', 0, 'play', false]);
      play();
      expect([s.phase, s.portion, s.portionMoves, reading.portion]).toEqual(['READ', 1, 1, true]);
      expect(text(reading)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
      expect(reading.cursor.mainIndex()).withContext('der Gegnerzug steht schon auf dem Brett').toBe(3);
      s.tap(); play();
      expect([s.phase, reading.learned]).toEqual(['LINE_DONE', true]);
      expect(text(reading).length).withContext('gelernt: die ganze Linie').toBe(6);
    });

    it('nach der gelernten Linie steht der Text der nächsten sofort da', () => {
      const { s, reading, play } = reader({ size: 7 }, '1. e4 e5 2. Nf3 *\n\n[Event "2"]\n\n1. d4 d5 2. c4 *');
      s.tap(); play();
      expect(reading.learned).toBeTrue();
      s.tap();
      expect([s.phase, s.qIndex, reading.portion]).toEqual(['READ', 1, true]);
      expect(text(reading)).toEqual(['d4', 'd5', 'c4']);
    });

    it('eine Alternative ansehen führt an dieselbe Stelle zurück, ohne das Spielen zu beginnen', () => {
      const { s, reading } = reader({});
      reading.cursor.next(); reading.cursor.next();
      const at = reading.cursor.mainIndex();
      reading.suspend();
      s.useLearnSettings(s.learnSettings);
      expect([s.phase, reading.isOpen]).toEqual(['READ', false]);
      reading.open();
      expect([reading.portion, reading.cursor.mainIndex()]).toEqual([true, at]);
    });

    it('Zug zurück führt vom Spielen wieder zum Lesen', () => {
      const { s, reading } = reader({});
      s.tap();
      expect(s.phase).toBe('PLAYING');
      for (let i = 0; i < 5 && s.phase !== 'READ'; i++) s.stepBack();
      expect([s.phase, reading.portion]).toEqual(['READ', true]);
    });

    it('aus dem Gedächtnis: der gesuchte Zug lässt sich zeigen', () => {
      const { s } = reader({});
      expect(s.canShowMove).toBeFalse();
      s.tap();
      expect(s.canShowMove).toBeTrue();
      s.showMove();
      expect([s.phase, s.currentPly]).toEqual(['LEARN_SHOW', 0]);
    });

    it('Zug für Zug wartet auch dann, bis man weiter will', () => {
      const { s, timers } = reader({ size: 1 });
      expect([s.phase, timers()]).toEqual(['LEARN_SHOW', 0]);
    });
  });

  describe('Zug zurück', () => {
    function start(settings: Partial<LearnSettings>, pgn = PGN) {
      let timers: { fn: () => void }[] = [];
      const s = new TrainerSession({
        changed: () => {}, colorOf: () => 'w', lineLearned: () => {}, lineReviewed: () => {}, wrongMove: () => {}, retryAfterWrong: () => {},
      }, { setTimeout: fn => { const t = { fn }; timers.push(t); return t; }, clearTimeout: t => { timers = timers.filter(x => x !== t); } });
      s.mode = 'learn';
      s.learnSettings = { ...DEFAULT_LEARN_SETTINGS, read: false, ...settings };
      s.start(parsePgnText(pgn));
      const at = () => [s.phase, s.currentPly, s.fen === s.currentLine!.fens[s.currentPly + (s.phase === 'LEARN_SHOW' ? 1 : 0)]];
      const play = () => { const m = s.currentLine!.moves[s.currentPly]; s.onMove({ orig: m.from as never, dest: m.to as never }); };
      return { s, at, play, tick: () => timers.shift()!.fn(), waiting: () => timers.length };
    }

    it('führt zum Kommentar der Antwort und davor zum eigenen Zug, der dann stehen bleibt', () => {
      const { s, at, play, tick, waiting } = start({});
      expect(s.canStepBack).withContext('am Anfang nichts davor').toBeFalse();
      tick(); play(); tick();
      expect(at()).toEqual(['COMMENT', 2, true]);
      s.tap();
      expect(at()).toEqual(['LEARN_SHOW', 2, true]);
      s.stepBack();
      expect([...at(), s.holdComment]).toEqual(['COMMENT', 2, true, 'Antwort.']);
      s.stepBack();
      expect([...at(), waiting(), s.learnWaits]).toEqual(['LEARN_SHOW', 0, true, 0, true]);
      expect(s.canStepBack).toBeFalse();
      s.tap(); play(); tick();
      expect(at()).withContext('geht normal weiter').toEqual(['COMMENT', 2, true]);
    });

    it('auch während die Antwort des Gegners noch aussteht', () => {
      const { s, at, play, tick, waiting } = start({}, '[Event "R"]\n[White "x"]\n[Black "A"]\n\n1. e4 e5 2. Nf3 *\n');
      tick(); play();
      expect(s.oppMoving).toBeTrue();
      s.stepBack();
      expect([...at(), s.oppMoving, waiting()]).toEqual(['LEARN_SHOW', 0, true, false, 0]);
    });

    it('aus dem Gedächtnis: der vorige Zug wird noch einmal gespielt, nicht gezeigt', () => {
      const { s, at, play, tick } = start({ size: 7, passes: 2 });
      while (!(s.fromMemory && s.dests.size)) { if (!s.tap()) tick(); }
      play(); tick(); tick();
      expect(at()).toEqual(['PLAYING', 2, true]);
      s.stepBack();
      expect([...at(), s.fromMemory, s.movesInLine.length]).toEqual(['PLAYING', 0, true, true, 0]);
      s.stepBack();
      expect([...at(), s.portionStage]).withContext('vom ersten Spielen zurück zum Ansehen').toEqual(['LEARN_SHOW', 4, true, 'show']);
      while (!(s.fromMemory && s.dests.size)) { if (!s.tap()) tick(); }
      expect(at()).toEqual(['PLAYING', 0, true]);
    });

    it('nicht beim Abfragen und nicht bei fertiger Linie', () => {
      expect(learn(PGN, { passes: 1 }).s.canStepBack).toBeFalse();
      const { s } = start({});
      s.mode = 'quiz';
      s.start(parsePgnText(PGN));
      expect(s.canStepBack).toBeFalse();
    });
  });

  it('was an einer Linie neu ist: ab welchem Zug, und was dort schon gelernt ist', () => {
    const line = (moves: string) => parsePgnText(`[Event "R"]\n[White "x"]\n[Black "A"]\n\n${moves} *\n`)[0];
    const known = new LearnedMoves();
    expect(known.novelty(line('1. e4 e5'), 'w')).withContext('noch nichts gelernt').toBeNull();
    known.add(line('1. e4 e5 2. Nf3 Nf6'), 'w');
    known.add(line('1. e4 e5 2. Nf3 Nc6 3. Bb5'), 'w');
    known.add(line('1. e4 e5 2. Nf3 Nc6 3. Bc4'), 'w');
    expect(known.novelty(line('1. e4 e5 2. Nf3 d6 3. d4'), 'w')).toEqual({ known: [true, true, true, false, false], from: 3, others: ['Nc6', 'Nf6'] });
    expect(known.novelty(line('1. e4 e5 2. Nf3 Nf6 3. d4'), 'w')).toEqual({ known: [true, true, true, true, false], from: 4, others: [] });
    expect(known.novelty(line('1. Nf3 e5 2. e4 Nc6'), 'w')).withContext('Zugumstellung').toEqual({ known: [false, false, false, true], from: 0, others: ['e4'] });
    expect(known.novelty(line('1. e4 e5'), 'w')).withContext('alles bekannt').toBeNull();
    expect(known.novelty(line('1. e4 e5'), 'b')).withContext('andere Farbe').toBeNull();
  });

  describe('nur neue Züge', () => {
    const line = (moves: string) => parsePgnText(`[Event "R"]\n[White "x"]\n[Black "A"]\n\n${moves} *\n`)[0];
    const known = new LearnedMoves();
    known.add(line('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6'), 'w');

    it('beginnt mit dem Gegnerzug vor dem ersten neuen eigenen Zug, auch nach Zugumstellung', () => {
      const from = (m: string) => known.startPly(line(m), 'w');
      expect(from('1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. O-O')).toBe(5);     // 3… Sf6 kommt, 4. O-O ist neu
      expect(from('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3')).toBe(3);      // anderer eigener Zug in bekannter Stellung
      expect(from('1. e4 Nc6 2. Nf3 e5 3. Bb5 Nf6 4. O-O')).toBe(1);     // 2. Sf3 ist in dieser Stellung neu
      expect(from('1. d4 d5')).toBe(0);
      expect(from('1. e4 e5 2. Nf3 Nc6 3. Bb5 d6')).toBe(3);             // alles bekannt → der letzte eigene Zug
      expect(new LearnedMoves().startPly(line('1. e4 e5'), 'b')).toBe(0);
    });

    const PGN2 = '[Event "R"]\n[White "x"]\n[Black "A"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. O-O Nxe4 5. d4 Nd6 6. Bxc6 *\n';
    const from = (l: ParsedGame) => known.startPly(l, 'w');

    it('Portionen, Wiederholungen und Schlussrunde bleiben im neuen Teil', () => {
      const { s, log, learned } = learn(PGN2, { size: 2, passes: 1, onlyNew: true }, 'w', from);
      expect(log).toEqual(['zeigt O-O', 'zeigt d4', 'O-O', 'd4', 'zeigt Bxc6', 'Bxc6', 'O-O', 'd4', 'Bxc6']);
      expect([learned.length, s.currentPly]).toEqual([1, 11]);
    });

    it('auch Zug für Zug; ohne den Schalter von Zug 1 an', () => {
      expect(learn(PGN2, { passes: 1, onlyNew: true }, 'w', from).log).toEqual(['zeigt O-O', 'O-O', 'zeigt d4', 'd4', 'zeigt Bxc6', 'Bxc6']);
      expect(learn(PGN2, { passes: 1 }, 'w', from).log[0]).toBe('zeigt e4');
    });
  });
});
