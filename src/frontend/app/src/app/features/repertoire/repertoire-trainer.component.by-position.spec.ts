import { Observable, of, throwError } from 'rxjs';
import { RepertoireTrainerComponent } from './repertoire-trainer.component';
import { lineKeyFromSans } from './repertoire-line-key.util';
import { ASK_SCOPE_KEY, saveAskScope } from './repertoire-line-order';
import type { LineStateDto, PositionStateDto } from './repertoire-training.service';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq';
const AFTER_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq';
const AFTER_C5 = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq';
const PGN = ['[Event "R"]\n[White "A"]\n[Black "K"]\n\n1. e4 e5 2. Nf3 *', '[Event "R"]\n[White "B"]\n[Black "K"]\n\n1. e4 c5 2. Nc3 *'].join('\n\n');
const KEY_A = lineKeyFromSans(['e4', 'e5', 'Nf3']), KEY_B = lineKeyFromSans(['e4', 'c5', 'Nc3']);

const hours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const state = (lineKey: string, due: string): LineStateDto => ({ lineKey, level: 3, reps: 3, lapses: 0, dueAt: due, lastReviewedAt: null, inPool: true, paused: false });
const pos = (fen: string, move: string, due: string): PositionStateDto => ({ fen, move, level: 3, dueAt: due });

function make(positions: Observable<PositionStateDto[]>, elsewhere: Observable<{ name: string | null }> = of({ name: null })) {
  localStorage.setItem('rookhub_rep_train_chaptercolor_1', JSON.stringify({ K: 'w' }));
  const route = { snapshot: { paramMap: { get: () => '1' }, queryParamMap: { get: () => null } } };
  const states = [state(KEY_A, hours(-1)), state(KEY_B, hours(-1))];
  const training = {
    getPgn: () => of(PGN),
    getLineStates: () => of(states),
    getConfig: () => of({ effective: null, user: null, repertoire: null, source: 'default', lineOrder: 'repertoire' }),
    getPositionStates: () => positions,
    getMoveElsewhere: jasmine.createSpy('getMoveElsewhere').and.returnValue(elsewhere),
    countByPosition: jasmine.createSpy('countByPosition').and.returnValue(of({})),
    reviewLine: jasmine.createSpy('reviewLine').and.callFake((_: number, req: { lineKey: string }) => of(state(req.lineKey, hours(24)))),
  };
  const c = new RepertoireTrainerComponent(
    route as never, training as never, { boardTheme: 'brown', pieceSet: 'cburnett' } as never,
    { instant: (k: string) => k } as never, { markForCheck: () => {} } as never,
    { init: () => Promise.resolve(), getEval: () => Promise.resolve('') } as never,
    { open: () => ({ afterClosed: () => of(undefined) }) } as never, { enqueue: jasmine.createSpy('enqueue') } as never,
    { run: () => of() } as never, { warn: () => ({}) } as never, { ask: () => of(true) } as never, null as never,
  );
  c.ngOnInit();
  return { c, training };
}
const names = (c: RepertoireTrainerComponent) => c.queue.map(l => l.headers['White']).join('');
const play = (c: RepertoireTrainerComponent, from: string, to: string) => c.onMove({ orig: from, dest: to } as never);

describe('RepertoireTrainerComponent: Lernstand je Stellung (#7)', () => {
  beforeEach(() => jasmine.clock().install().mockDate(new Date('2026-10-25T10:00:00Z')));
  afterEach(() => {
    jasmine.clock().uninstall();
    localStorage.removeItem(ASK_SCOPE_KEY);
    localStorage.removeItem('rookhub_rep_train_chaptercolor_1');
  });

  it('fragt nur Linien mit einer fälligen Stellung und meldet dem Server, was jetzt nach Stellungen zählt', async () => {
    const { c, training } = make(of([pos(START, 'e2e4', hours(9)), pos(AFTER_E5, 'g1f3', hours(9)), pos(AFTER_C5, 'b1c3', hours(-1))]));
    await Promise.resolve(); await Promise.resolve();
    expect(names(c)).toBe('B');
    expect(training.countByPosition).toHaveBeenCalledOnceWith(1, [KEY_A, KEY_B]);
  });

  it('sind die Stände nicht zu haben, zählt der Stand der Linien', () => {
    const { c, training } = make(throwError(() => new Error('500')));
    expect(names(c)).toBe('AB');
    expect(training.countByPosition).not.toHaveBeenCalled();
  });

  it('eine Linie entfällt, wenn alles Fällige in der vorigen vorkam; der Server bekommt jede Stellung', () => {
    const { c, training } = make(of([pos(START, 'e2e4', hours(-1)), pos(AFTER_E5, 'g1f3', hours(9)), pos(AFTER_C5, 'b1c3', hours(9))]));
    expect(names(c)).toBe('AB');
    play(c, 'e2', 'e4');
    jasmine.clock().tick(5000);
    play(c, 'g1', 'f3');
    jasmine.clock().tick(20_000);
    const sent = training.reviewLine.calls.mostRecent().args[1];
    expect(sent.positions.map((p: { move: string; result: string }) => `${p.move} ${p.result}`)).toEqual(['e2e4 correct', 'g1f3 keep']);
    expect(training.reviewLine).toHaveBeenCalledTimes(1);
    c.continueLine();
    expect(names(c)).toBe('A');
    expect(c.phase).toBe('DONE');
  });

  it('„Nur die Stellung“ spielt den Weg vor und fragt den fälligen Zug', () => {
    saveAskScope('position');
    const { c, training } = make(of([pos(START, 'e2e4', hours(9)), pos(AFTER_E5, 'g1f3', hours(9)), pos(AFTER_C5, 'b1c3', hours(-1))]));
    expect(c.session.oppMoving).toBeTrue();   // auch der eigene erste Zug läuft von selbst
    jasmine.clock().tick(5000);
    expect([c.phase, c.session.currentPly]).toEqual(['PLAYING', 2]);
    play(c, 'b1', 'c3');
    jasmine.clock().tick(5000);
    expect(training.reviewLine.calls.mostRecent().args[1].positions.map((p: { result: string }) => p.result)).toEqual(['keep', 'correct']);
  });

  it('ein Zug aus einem anderen eigenen Repertoire ist kein Fehler, gefragt wird weiter', () => {
    const { c, training } = make(of([pos(START, 'e2e4', hours(-1)), pos(AFTER_E5, 'g1f3', hours(9)), pos(AFTER_C5, 'b1c3', hours(9))]), of({ name: 'Damenbauer' }));
    play(c, 'd2', 'd4');
    expect(training.getMoveElsewhere).toHaveBeenCalledTimes(1);
    expect([c.outcome, c.session.elsewhere, c.wrong]).toEqual(['tolerated', 'Damenbauer', 0]);
    expect(c.session.movesInLine).toEqual([]);   // die Zugliste verrät den gesuchten Zug nicht
    jasmine.clock().tick(10_000);
    expect(c.phase).toBe('PLAYING');
    play(c, 'e2', 'e4');
    jasmine.clock().tick(5000);
    play(c, 'g1', 'f3');
    jasmine.clock().tick(5000);
    expect(training.reviewLine.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ correct: true }));
  });

  it('ohne Antwort bleibt der Zug ein Fehler, und nur seine Stellung fällt zurück', () => {
    const { c, training } = make(of([pos(START, 'e2e4', hours(-1)), pos(AFTER_E5, 'g1f3', hours(-1)), pos(AFTER_C5, 'b1c3', hours(9))]), throwError(() => new Error('0')));
    play(c, 'd2', 'd4');
    expect(c.session.movesInLine).toEqual([]);
    c.showSolution();
    expect(c.session.movesInLine.length).toBe(1);
    c.continueAfterWrong();
    jasmine.clock().tick(5000);
    play(c, 'g1', 'f3');
    jasmine.clock().tick(5000);
    const sent = training.reviewLine.calls.mostRecent().args[1];
    expect([sent.correct, ...sent.positions.map((p: { result: string }) => p.result)]).toEqual([false, 'wrong', 'correct']);
  });
});
