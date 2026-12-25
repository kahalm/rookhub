import { signal } from '@angular/core';
import { Subject, of } from 'rxjs';
import { addMove, createTree, lines, serializeTree } from '../courses/calc/calc-tree.util';
import { EbookBoardCalc } from './ebook-board-calc';
import { EbookCalcSyncService } from './ebook-calc-sync.service';

describe('EbookBoardCalc', () => {
  const FEN = '8/8/8/8/8/8/8/K6k w - - 0 1';
  const move = (uci: string) => ({ san: uci, uci, fen: `nach ${uci}` });
  const json = (...lines: string[]) => {
    const t = createTree(FEN);
    for (const l of lines) l.split(' ').reduce((at, uci) => addMove(t, at, move(uci)).id, t.rootId);
    return serializeTree(t);
  };

  function make(full = false) {
    const unsynced = signal<ReadonlySet<number>>(new Set());
    const fetched = new Subject<string | null>();
    const sync = jasmine.createSpyObj<EbookCalcSyncService>('sync', ['local', 'earlier', 'fetch', 'save', 'retry'], { unsynced });
    sync.local.and.returnValue(json('a1b1'));
    sync.earlier.and.returnValue([]);
    sync.fetch.and.returnValue(fetched);
    sync.save.and.returnValue(!full);
    const host = { changed: jasmine.createSpy('changed'), saveFailed: jasmine.createSpy('saveFailed') };
    const calc = new EbookBoardCalc({ sync, where: () => ({ ebookId: 3, id: 11, fen: FEN }), ...host });
    return { calc, sync, unsynced, fetched, ...host };
  }

  it('zeigt den lokalen Stand sofort; ein anderer Stand lässt den Cursor auf derselben Zugfolge', () => {
    const { calc, fetched, changed } = make();
    calc.load();
    expect(calc.lineCount).toBe(1);
    calc.move(move('a1a2'));
    fetched.next(json('a1b1', 'a1b2', 'a1a2 h1h2'));
    expect(calc.lineCount).toBe(3);
    expect(calc.movesTo(calc.cursor())).toEqual(['a1a2']);
    expect(changed).toHaveBeenCalled();
  });

  it('Stand eines anderen Diagramms oder einer anderen Stellung wird nicht gezeigt', () => {
    const { calc, sync } = make();
    sync.fetch.and.returnValue(of(null));
    calc.load();
    calc.replace(12, json('a1a2 h1h2', 'a1b2'));
    calc.replace(11, json('a1a2 h1h2', 'a1b2').replace(FEN, '8/8/8/8/8/8/K7/7k w - - 0 1'));
    expect(calc.lineCount).toBe(1);
  });

  it('berichtigte Stellung: leeres Brett, die Varianten zur früheren Stellung stehen daneben', () => {
    const { calc, sync } = make();
    const old = json('a1b1 h1h2').split(FEN).join('8/8/8/8/8/8/K7/7k w - - 0 1');
    sync.local.and.returnValue(old);
    sync.fetch.and.returnValue(of(null));
    calc.load();
    expect(calc.lineCount).toBe(0);
    expect(calc.earlier().map(t => lines(t).map(l => l.moves.map(m => m.uci)))).toEqual([[['a1b1', 'h1h2']]]);
    // Nach dem ersten Zug hält der Dienst sie neben dem neuen Baum; dieselbe zweimal genannt zählt einmal.
    sync.save.and.callFake((_e, _d, tree) => { sync.local.and.returnValue(tree); sync.earlier.and.returnValue([old, old]); return true; });
    calc.move(move('a1a2'));
    expect(calc.lineCount).toBe(1);
    expect(calc.earlier().length).toBe(1);
  });

  it('andere Zugzähler sind dieselbe Stellung', () => {
    const { calc, sync } = make();
    sync.local.and.returnValue(json('a1b1').split(FEN).join('8/8/8/8/8/8/8/K6k w - - 3 34'));
    sync.fetch.and.returnValue(of(null));
    calc.load();
    expect(calc.lineCount).toBe(1);
    expect(calc.tree!.startFen).toBe(FEN);
    expect(calc.earlier()).toEqual([]);
  });

  it('Hinweis und „Erneut versuchen“ gelten dem gezeigten Diagramm; voller Speicher wird gemeldet', () => {
    const { calc, sync, unsynced, saveFailed } = make(true);
    calc.load();
    unsynced.set(new Set([12]));
    expect(calc.unsynced()).toBeFalse();
    unsynced.set(new Set([11]));
    expect(calc.unsynced()).toBeTrue();
    calc.retry();
    expect(sync.retry).toHaveBeenCalledWith(3, 11);
    calc.move(move('a1a2'));
    expect(saveFailed).toHaveBeenCalled();
  });
});
