import { parsePgnText } from '../../shared/pgn-viewer/pgn-parser';
import { TrainerKeyActions, handleTrainerKey, trainerShortcuts } from './repertoire-trainer-keys';
import { TrainerReading } from './repertoire-trainer-reading';
import { TrainerFrame } from './repertoire-trainer-frame';
import { LineComments } from './reading-comment.util';
import { TrainerPeek } from './repertoire-trainer-peek';
import { TrainerSteps } from './repertoire-trainer-steps';
import { LineReadings } from './repertoire-trainer-text';
import { TrainerVariants } from './repertoire-trainer-variants';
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
    s.learnSettings.read = false;   // zeitgesteuertes Vorführen
    const peek = new TrainerPeek(() => s);
    const comments = new LineComments();
    page = {
      canPause: true, pauseLine: () => calls.push('pause'), canToggleComments: true, toggleShowComments: () => calls.push('kommentare'),
      reading: new TrainerReading(() => s, new LineReadings(() => undefined)), toggleReading: () => page.reading.toggle(),
      reviewEngineAvailable: true, toggleReviewEngine: () => calls.push('engine'), analysisLink: '/analysis', treeLink: null,
      peek, endPeek: () => peek.close(), steps: new TrainerSteps(() => s, peek, () => peek.close(), at => peek.show(s.currentLine!, at, null)),
      variants: new TrainerVariants(peek, {
        line: () => s.currentLine, ply: () => s.movesInLine.length - 1, parts: ply => comments.parts(s.currentLine, ply),
        show: (ply, parts, part) => peek.showCommentMove(s.currentLine!, ply, parts, part, null), endPeek: () => peek.close(),
      }),
      lookupFree: false, frame: new TrainerFrame(() => false), canSplit: true, toggleSecondBoard: () => calls.push('zwei'), taker: { can: () => true, take: () => undefined, taken: () => null, draft: () => null, canNote: () => true, note: line => calls.push(`kommentar ${line}`) },
    };
  });

  function press(key: string, init: KeyboardEventInit = {}): boolean {
    const e = new KeyboardEvent('keydown', { key, cancelable: true, ...init });
    handleTrainerKey(e, s, page);
    return e.defaultPrevented;
  }
  const move = (orig: string, dest: string) => s.onMove({ orig: orig as never, dest: dest as never });

  it('die Übersicht nennt genau, was gerade geht', () => {
    const offered = (...ids: string[]) => ids.filter(id => (trainerShortcuts(s, page) as string[]).includes(id));
    s.start(parsePgnText(PGN));
    expect(offered('mouseslip', 'solution', 'hint', 'advance', 'engine', 'tree', 'skip')).toEqual(['hint', 'skip']);
    move('d2', 'd4');
    expect(offered('mouseslip', 'solution', 'advance')).withContext('Leertaste = nochmal').toEqual(['mouseslip', 'solution', 'advance']);
    press('l');
    expect(offered('mouseslip', 'solution', 'advance')).toEqual(['advance']);
    page.peek.show(s.currentLine!, 0, null);
    if (page.peek.isOpen) expect(offered('out', 'advance', 'hint', 'engine')).toEqual(['out', 'advance']);
  });

  it('Z = zweites Brett; die Reiter erst, wenn sie nichts mehr verraten', () => {
    s.start(parsePgnText(PGN));
    press('z');
    expect([calls, press('3'), page.frame.lookup]).toEqual([['zwei'], false, false]);
    page.lookupFree = true;
    expect([press('3'), page.frame.lookup]).toEqual([true, true]);
    press('1');
    expect(page.frame.lookup).toBeFalse();
    localStorage.removeItem('rookhub_trainer_tab');
  });

  it('N = Kommentar; auf dem zweiten Brett selbst gezogen gehört er dorthin', () => {
    s.start(parsePgnText(PGN));
    move('e2', 'e4');
    timers.splice(0).forEach(t => t());
    press('n');
    const fen = page.variants.view.idle!;
    page.variants.play('Nc3', fen.includes(' w ') ? fen : s.currentLine!.fens[2]);
    page.variants.play('Nf6', page.variants.view.position!.fen);
    expect(page.variants.view.own?.map(p => p.move)).toEqual(['2.Nc3', 'Nf6']);
    press('n');
    expect(calls).toEqual(['kommentar true', 'kommentar false']);
    page.variants.step('previous');
    expect(page.variants.view.move).toBe('2.Nc3');
    page.variants.step('out');
    expect(page.variants.view.own).toBeNull();
  });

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
    expect([page.peek.ply, page.peek.label]).withContext('der gesuchte Zug bleibt verdeckt').toEqual([2, '1…e5']);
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

  it('„Diese Linie lernen“ nach einer fertigen Linie: die fertige kommt nicht noch einmal', () => {
    s.start(parsePgnText(['a', 'b', 'c'].map(x => PGN.replace('"x"', `"${x}"`)).join('\n')));
    move('e2', 'e4'); timers.shift()!(); timers.shift()!(); move('g1', 'f3'); timers.shift()!();
    expect(s.phase).toBe('LINE_DONE');
    s.jumpTo(s.queue[2]);
    expect([s.queue.map(l => l.headers['White']), s.qIndex]).toEqual([['a', 'c', 'b'], 1]);
  });

  it('Lernen: ← = Zug zurück; bei fertiger Linie blättert sie', () => {
    s.mode = 'learn';
    s.learnSettings = { ...s.learnSettings, passes: 1 };
    s.start(parsePgnText(PGN));
    expect([press('ArrowLeft'), press('ArrowRight')]).withContext('am Anfang').toEqual([false, false]);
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

  it('Lernen: → = „Weiter“ wie die Leertaste, beim Kommentar, nach „Zug zurück“ und am Ende des Ansehens; ziehen muss man selbst', () => {
    s.mode = 'learn';
    s.start(parsePgnText(PGN.replace('1. e4 e5', '1. e4 {Zentrum.} e5 {Hält dagegen.}')));
    expect([press('ArrowRight'), s.phase, press('ArrowRight')]).toEqual([true, 'PLAYING', false]);
    move('e2', 'e4'); timers.shift()!();
    expect(s.phase).toBe('COMMENT');
    expect([press('ArrowRight'), s.phase]).toEqual([true, 'LEARN_SHOW']);
    press('ArrowLeft'); press('ArrowLeft');
    expect([s.phase, s.currentPly]).toEqual(['LEARN_SHOW', 0]);
    expect([press('ArrowRight'), s.phase]).toEqual([true, 'PLAYING']);
    move('e2', 'e4'); timers.shift()!();
    page.peek.show(s.currentLine!, 1, null);
    press('ArrowRight');
    expect([page.peek.isOpen, page.peek.ply]).toEqual([true, 2]);
    press('ArrowRight');
    expect([page.peek.isOpen, s.phase]).withContext('wieder beim Lernen').toEqual([false, 'COMMENT']);
    s.mode = 'quiz'; s.phase = 'COMMENT';
    expect(press('ArrowRight')).withContext('nur beim Lernen').toBeFalse();
  });

  it('Leiste unter dem Brett: gesperrt, was nichts bewirkt; Anfang zeigt den Beginn der Linie, Ende führt zurück zum Lernen', () => {
    const can = () => [page.steps.canBack, page.steps.canForward];
    s.mode = 'learn';
    s.start(parsePgnText(PGN.replace('1. e4 e5', '1. e4 e5 {Hält dagegen.}')));
    expect(can()).withContext('wird vorgezeigt').toEqual([false, false]);
    timers.shift()!(); move('e2', 'e4'); timers.shift()!();
    expect(can()).withContext('Halt am Kommentar').toEqual([true, true]);
    page.steps.first();
    expect([page.peek.ply, ...can()]).toEqual([0, false, true]);
    page.steps.last();
    expect([page.peek.isOpen, s.phase]).toEqual([false, 'COMMENT']);
    s.mode = 'quiz'; s.phase = 'PLAYING';
    expect([...can(), page.steps.back(), page.steps.forward()]).withContext('beim Abfragen').toEqual([false, false, false, false]);
  });

  it('Züge im Kommentar: die Pfeile blättern durch sie, vor dem ersten geht es zurück zum Lernen', () => {
    s.mode = 'learn';
    const [line] = parsePgnText(PGN.replace('1. e4 e5', '1. e4 {Nach 1...c5 2.Nf3 d6 wird es sizilianisch.} e5'));
    s.start([line]);
    const parts = new LineComments().parts(line, 0), moves = parts.filter(p => p.move);
    expect(moves.map(p => p.move)).toEqual(['1...c5', '2.Nf3', 'd6']);
    page.peek.showCommentMove(line, 0, parts, moves[0], null);
    expect([page.peek.inPlace, page.peek.commentMove, page.peek.fen]).toEqual([true, moves[0], moves[0].fen!]);
    press('ArrowRight'); press('ArrowRight'); press('ArrowRight');
    expect([page.peek.commentMove, page.peek.lastMove]).toEqual([moves[2], ['d7', 'd6']]);
    press('ArrowLeft'); press('ArrowLeft');
    expect(page.peek.commentMove).toBe(moves[0]);
    press('ArrowLeft');
    expect([page.peek.isOpen, s.phase, s.learnWaits]).toEqual([false, 'LEARN_SHOW', true]);
  });

  it('↓ geht in die Varianten des Kommentars, ←/→ bleiben in einer, ↑ und die Leiste führen zurück', () => {
    s.mode = 'learn';
    s.start(parsePgnText(PGN.replace('1. e4 e5', '1. e4 {Nach 1...c5 2.Nf3 d6 sizilianisch, nach 1...e6 2.d4 französisch.} e5')));
    const at = () => page.peek.commentMove?.move;
    expect(press('ArrowUp')).withContext('in keiner Variante').toBeFalse();
    expect([page.variants.view.count, page.variants.view.position, page.variants.view.idle]).toEqual([2, null, s.currentLine!.fens[1]]);
    expect([press('ArrowDown'), at()]).toEqual([true, '1...c5']);
    press('ArrowRight'); press('ArrowRight'); press('ArrowRight');
    expect([at(), page.variants.view.atEnd, page.variants.view.n]).withContext('Ende der ersten').toEqual(['d6', true, 1]);
    press('ArrowDown');
    expect([at(), page.variants.view.n]).toEqual(['1...e6', 2]);
    expect(page.variants.view).withContext('dieselbe Lage, dasselbe Objekt').toBe(page.variants.view);
    expect([press('ArrowDown'), at()]).withContext('keine weitere').toEqual([false, '1...e6']);
    page.variants.step('last');
    expect(at()).toBe('2.d4');
    press('ArrowUp');
    expect(at()).toBe('1...c5');
    press('ArrowUp');
    expect([page.peek.isOpen, s.phase, s.learnWaits]).toEqual([false, 'LEARN_SHOW', true]);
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
