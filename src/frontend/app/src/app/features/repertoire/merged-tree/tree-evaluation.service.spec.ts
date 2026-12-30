import { TestBed } from '@angular/core/testing';
import { Observable, Subject, of, throwError } from 'rxjs';
import { PositionEvaluationService } from '../../../core/position-evaluation.service';
import { START_FEN } from '../../../shared/pgn-viewer/pgn-parser';
import { StockfishService } from '../../puzzles/stockfish.service';
import { EVALUATION_DELAY_MS, EVALUATION_DEPTHS, TreeEvaluationService } from './tree-evaluation.service';

const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const [D1, D2, D3] = EVALUATION_DEPTHS;

describe('TreeEvaluationService', () => {
  let lookup: jasmine.Spy<(fens: readonly string[]) => Observable<unknown>>, save: jasmine.Spy;
  /** Jede Suche wartet, bis der Test sie beantwortet. */
  let searches: { fen: string; depth: number; signal: AbortSignal; resolve: (v: unknown) => void; reject: (e: unknown) => void }[];
  let destroy: jasmine.Spy, svc: TreeEvaluationService, hidden: boolean;
  const tick = () => new Promise(r => setTimeout(r));
  /** Bis nachgeschlagen ist. */
  const asked = () => new Promise(r => setTimeout(r, EVALUATION_DELAY_MS + 50));
  const reply = async (cp: number, depth = searches.at(-1)!.depth) => { searches.at(-1)!.resolve({ cp, depth }); await tick(); };
  const at = (san: string) => svc.evaluations().get(san);

  beforeEach(() => {
    searches = [];
    hidden = false;
    spyOnProperty(document, 'hidden').and.callFake(() => hidden);
    lookup = jasmine.createSpy('lookup').and.callFake(() => of([]));
    save = jasmine.createSpy('save').and.returnValue(of(undefined));
    destroy = jasmine.createSpy('destroy');
    const evaluate = (fen: string, depth: number, _ms: number, signal: AbortSignal) => new Promise((resolve, reject) => {
      searches.push({ fen, depth, signal, resolve, reject });
      signal.addEventListener('abort', () => reject('aborted'));
    });
    TestBed.configureTestingModule({ providers: [TreeEvaluationService,
      { provide: PositionEvaluationService, useValue: { lookup, save } }, { provide: StockfishService, useValue: { evaluate, destroy } }] });
    svc = TestBed.inject(TreeEvaluationService);
  });

  it('nimmt, was der Server kennt, und rechnet nur den Rest: erst alle Züge flach, dann tiefer', async () => {
    lookup.and.callFake(fens => of([
      { fen: fens[0], cp: 31, depth: 22, source: 'analysis' }, { fen: fens[1], cp: 12, depth: D2, source: 'browser', engine: 'Stockfish 18' }]));
    svc.show(START_FEN, ['e4', 'd4', 'c4', 'Nf3']);
    await asked();
    expect(lookup.calls.mostRecent().args[0].length).toBe(4);
    expect(at('e4')!.cp).toBe(31);
    expect(at('c4')).toBeNull();
    const order: string[] = [];
    for (let i = 0; i < 7; i++) { order.push(searches.at(-1)!.fen.split(' ')[0].split('/').slice(4, 7).join('/') + ' ' + searches.at(-1)!.depth); await reply(i); }
    expect(order).toEqual([`2P5/8/PP1PPPPP ${D1}`, `8/5N2/PPPPPPPP ${D1}`, `2P5/8/PP1PPPPP ${D2}`, `8/5N2/PPPPPPPP ${D2}`,
      `3P4/8/PPP1PPPP ${D3}`, `2P5/8/PP1PPPPP ${D3}`, `8/5N2/PPPPPPPP ${D3}`]);
    expect(searches.length).toBe(7);
    expect(save).toHaveBeenCalledTimes(7);
    expect(save.calls.mostRecent().args[1]).toEqual({ cp: 6, depth: D3, source: 'browser', engine: 'Stockfish 18' });
  });

  it('mit und ohne En passant sind es zwei Stellungen', async () => {
    const between = (pawns: string) => `rnbqkbnr/ppp1pppp/8/8/2p5/${pawns}/RNBQKB1R w KQkq - 0 3`;
    lookup.and.callFake(fens => of([{ fen: fens[0], cp: fens[0].includes(' d3 ') ? -66 : 20, depth: 32, source: 'lichess' }]));
    svc.show(between('5N2/PP1PPPPP'), ['d4']);
    await asked();
    expect(at('d4')!.cp).toBe(-66);
    svc.show(between('3P1N2/PP2PPPP'), ['d4']);
    await asked();
    expect(at('d4')!.cp).toBe(20);
  });

  it('was aus dem Lichess-Download kommt, rechnet der Browser nicht nach', async () => {
    lookup.and.callFake(fens => of([{ fen: fens[0], cp: 31, depth: D1, source: 'lichess', engine: 'Stockfish' }]));
    svc.show(START_FEN, ['e4']);
    await asked();
    expect(at('e4')!.source).toBe('lichess');
    expect(searches.length).toBe(0);
  });

  it('eine neue Stellung bricht ab, die alte kommt aus dem Speicher; nur umsortiert läuft es weiter', async () => {
    svc.show(START_FEN, ['e4', 'd4']);
    await asked();
    await reply(20);
    svc.show(START_FEN, ['d4', 'e4']);
    expect(searches.length).toBe(2);
    expect(searches[1].signal.aborted).toBeFalse();
    svc.show(AFTER_E4, ['e5']);
    await tick();
    expect(searches[1].signal.aborted).toBeTrue();
    expect([...svc.evaluations().keys()]).toEqual(['e5']);
    svc.show(START_FEN, ['e4', 'd4']);
    expect(at('e4')!.cp).toBe(20);
    expect(at('d4')).toBeNull();
  });

  it('eine späte Antwort des Servers zur verlassenen Stellung zählt nicht', async () => {
    const slow = new Subject<unknown>();
    lookup.and.returnValue(slow);
    svc.show(START_FEN, ['e4']);
    await asked();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(searches.length).toBe(0);
    lookup.and.returnValue(of([]));
    svc.show(AFTER_E4, ['e5']);
    slow.next([]);
    await tick();
    expect(searches.length).toBe(0);
    await asked();
    expect(searches.length).toBe(1);
  });

  it('beim schnellen Blättern fragt nur die Stellung, bei der man stehen bleibt', async () => {
    svc.show(START_FEN, ['e4']);
    await tick();
    svc.show(AFTER_E4, ['e5']);
    await tick();
    expect(at('e5')).withContext('kommt noch').toBeNull();
    svc.show(START_FEN, ['d4', 'c4']);
    expect(lookup).not.toHaveBeenCalled();
    await asked();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.calls.mostRecent().args[0].length).toBe(2);
    expect(searches.length).toBe(1);
  });

  it('rechnet nur, solange die Seite sichtbar ist', async () => {
    hidden = true;
    svc.show(START_FEN, ['e4']);
    await asked();
    expect(searches.length).toBe(0);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await tick();
    expect(searches.length).toBe(1);
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await tick();
    expect(searches[0].signal.aborted).toBeTrue();
    expect(at('e4')).toBeNull();
  });

  it('ohne Server rechnet der Browser trotzdem; läuft der Kern nicht, bleibt das Feld leer', async () => {
    lookup.and.returnValue(throwError(() => ({ status: 429 })));
    save.and.returnValue(throwError(() => ({ status: 500 })));
    svc.show(START_FEN, ['e4', 'd4']);
    await asked();
    await reply(20);
    searches.at(-1)!.reject('crashed');
    await tick();
    expect(at('e4')!.cp).toBe(20);
    expect(svc.evaluations().has('d4')).toBeFalse();
    expect(searches.length).toBe(2);
  });

  it('reicht die Zeit nicht, gilt die erreichte Tiefe und dieser Durchgang kommt nicht wieder', async () => {
    svc.show(START_FEN, ['e4']);
    await asked();
    await reply(20, D1 - 3);
    expect(at('e4')!.depth).toBe(D1 - 3);
    expect(searches.at(-1)!.depth).toBe(D2);
    await reply(99, D1 - 4);
    expect(at('e4')!.cp).toBe(20);
  });

  it('angehalten zählt nur, was schon bekannt ist; danach geht es weiter', async () => {
    lookup.and.callFake(fens => of([{ fen: fens[0], cp: 31, depth: 70, source: 'lichess' }]));
    svc.show(START_FEN, ['e4', 'd4']);
    await asked();
    svc.setPaused(true);
    expect(searches[0].signal.aborted).toBeTrue();
    expect(destroy).toHaveBeenCalled();
    expect(at('e4')!.cp).toBe(31);
    expect(svc.evaluations().has('d4')).toBeFalse();
    svc.setPaused(false);
    await tick();
    expect(searches.length).toBe(2);
    expect(at('d4')).toBeNull();
  });

  it('Matt braucht keine Bewertung, Ausschalten gibt den Kern frei', async () => {
    svc.show('rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', ['Qh4#']);
    expect(lookup).not.toHaveBeenCalled();
    expect(svc.evaluations().size).toBe(0);
    svc.show(START_FEN, ['e4']);
    await asked();
    svc.release();
    expect(searches[0].signal.aborted).toBeTrue();
    expect(destroy).toHaveBeenCalled();
    expect(svc.evaluations().size).toBe(0);
  });
});
