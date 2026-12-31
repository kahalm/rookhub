import { fakeAsync, tick } from '@angular/core/testing';
import { Chess } from 'chess.js';
import { NEVER, Subject, of, throwError } from 'rxjs';
import { AnalysisTreeDto } from '../analysis/analysis-tree';
import { ExternalEngineService } from '../analysis/external-engine.service';
import { LineStudyService } from '../analysis/line-study.service';
import { PgnVariationItem } from '../../shared/pgn-viewer/pgn-variations';
import { GameEngineController } from './game-engine-controller';
import { GameStudyController } from './game-study-controller';
import { LiveEngineSession } from './live-engine-session';

const PGN = '1. e4 {Aus dem PGN} e5 2. Nf3 Nc6 *';
const text = (lines: PgnVariationItem[][] | undefined): string[] => (lines ?? []).map(l => l.map(i =>
  i.kind === 'move' ? i.label + (i.evalText ? `=${i.evalText}` : '') : i.kind === 'comment' ? `{${i.text}}` : `(${text(i.lines).join(' | ')})`).join(' '));

describe('GameStudyController', () => {
  let index: number, fens: string[], saved: { tree: AnalysisTreeDto; createOnly?: boolean }[], analyzed: string[];
  let engine: GameEngineController, study: GameStudyController, api: LineStudyService;
  let stored: AnalysisTreeDto;

  const evalsOf = { revealed: false, analyzed: 0, total: 0, nodes: [] as { index: number; cp: number; depth: number }[] };
  const dto = (tree: AnalysisTreeDto) => ({ id: 3, gameKey: 'k', startFen: fens[0], title: null, tree, current: -1, revealed: false, analyzed: 0, total: 0 });

  function fakeEngine() {
    return { analysis$: NEVER, setMultiPv: () => undefined, setDepth: () => undefined, analyze: (fen: string) => { analyzed.push(fen); },
      stop: () => undefined, destroy: () => undefined, setRemoteEngine: () => undefined } as never;
  }
  /** Zug so, wie das Brett ihn meldet. */
  const drag = (san: string) => {
    const c = new Chess(engine.positionFen()), m = c.move(san);
    study.play({ from: m.from, to: m.to, san: m.san, fen: c.fen(), promotion: m.promotion as never });
  };
  const at = (i: number) => { index = i; engine.sync(); };
  const undo = () => engine.live()!.undo(fens[index + 1]);

  beforeEach(() => {
    const c = new Chess();
    fens = [c.fen()];
    for (const san of ['e4', 'e5', 'Nf3', 'Nc6']) { c.move(san); fens.push(c.fen()); }
    index = 1; saved = []; analyzed = []; stored = {};
    api = {
      saving: () => false,
      get: () => of(dto(stored)),
      save: (r: { tree: AnalysisTreeDto }) => { saved.push(r); return of(dto(r.tree)); },
      reveal: () => of({ ...dto(stored), revealed: true }),
      evals: () => of(evalsOf),
    } as unknown as LineStudyService;
    engine = new GameEngineController({
      createSession: () => new LiveEngineSession(fakeEngine), currentFen: () => fens[index + 1], currentMoveIndex: () => index,
      training: () => null, loggedIn: () => false, keepLine: () => true,
    }, {} as ExternalEngineService);
    study = new GameStudyController({ index: () => index, goTo: i => { index = i; }, gameComments: () => ({ 0: 'Aus dem PGN' }),
      saveFailed: () => undefined }, engine, api);
  });
  afterEach(() => { study.destroy(); engine.destroy(); });

  it('eigener Zug: Variante in der Zugliste, gespeichert, keine Engine', fakeAsync(() => {
    study.open(PGN, false);
    expect(study.view()).toBeNull();
    drag('Bc4');
    drag('Nf6');
    expect(study.state()).toBe('saving');
    tick(GameStudyController.SaveDelayMs);
    expect(study.state()).toBe('saved');
    expect(saved.length).toBe(1);
    expect(saved[0].createOnly).toBeTrue();
    expect(text(study.view()!.variations[2])).toEqual(['2.Bc4 Nf6']);
    expect(study.shown()!.san).toBe('Nf6');
    expect(engine.liveOn()).toBeFalse();
    expect(analyzed).toEqual([]);
  }));

  it('der nächste Partiezug blättert nur, ein schon vorhandener Zug speichert nichts', fakeAsync(() => {
    study.open(PGN, false);
    drag('Nf3');
    expect(index).toBe(2);
    expect(engine.live()).toBeNull();
    at(1);
    drag('Bc4');
    tick(1000);
    at(2); at(1);
    drag('Bc4');
    tick(1000);
    expect(saved.length).toBe(1);
  }));

  it('mit laufender Engine rechnet sie weiter; ausgeschaltet bleibt die Variante stehen', fakeAsync(() => {
    study.open(PGN, false);
    engine.toggleLive();
    drag('Bc4');
    expect(engine.liveOn()).toBeTrue();
    expect(analyzed.length).toBe(2);
    engine.toggleLive();
    expect(engine.liveOn()).toBeFalse();
    expect(study.shown()!.san).toBe('Bc4');
    tick(1000);
  }));

  it('Zug in einer angeklickten Engine-Linie übernimmt ihre Züge davor, auch bei einer Linie ab der Stellung vor dem Zug', fakeAsync(() => {
    study.open(PGN, false);
    const c = new Chess(fens[1]);
    const line = ['c5', 'Nf3'].map(san => { const m = c.move(san); return { san, uci: m.from + m.to, fen: c.fen(), from: m.from, to: m.to }; });
    engine.showEngineLine(fens[1], line, 1, 1);
    expect(study.node()).toBeNull();
    drag('Nc3');
    expect(index).toBe(0);
    expect(text(study.view()!.variations[1])).toEqual(['1...c5 2.Nc3']);
    tick(1000);
  }));

  it('Partiezüge: Symbol und Kommentar ja, löschen und hochstufen nein', fakeAsync(() => {
    study.open(PGN, false);
    study.setGlyph('!');
    study.setComment(study.node()!, ' Mein Kommentar ');
    expect(study.view()!.notes).toEqual({ 1: '!' });
    expect(study.view()!.comments).toEqual({ 0: 'Aus dem PGN', 1: 'Mein Kommentar' });
    expect(study.remove()).toBeNull();
    expect(study.canPromote()).toBeFalse();
    tick(1000);
    expect(saved[0].tree.n!.length).toBe(4);
  }));

  it('löschen führt zum Zug davor und lässt sich zurücknehmen', fakeAsync(() => {
    study.open(PGN, false);
    drag('Bc4'); drag('Nf6'); drag('d3');
    undo();
    const undoRemove = study.remove()!;
    expect(text(study.view()!.variations[2])).toEqual(['2.Bc4']);
    expect(study.shown()!.san).toBe('Bc4');
    undoRemove();
    expect(text(study.view()!.variations[2])).toEqual(['2.Bc4 Nf6 3.d3']);
    expect(study.shown()!.san).toBe('Nf6');
    study.remove(); study.remove();
    expect(study.view()).toBeNull();
    expect(engine.live()).toBeNull();
    expect(index).toBe(1);
    tick(1000);
  }));

  it('nach dem Verlassen tut „Rückgängig“ nichts mehr und startet keine neue Sitzung', fakeAsync(() => {
    study.open(PGN, false);
    drag('Bc4');
    const undo = study.remove()!;
    study.destroy(); engine.destroy();
    const before = saved.length;
    undo();
    tick(GameStudyController.SaveDelayMs);
    expect(saved.length).toBe(before);
    expect(engine.live()).toBeNull();
  }));

  it('Kommentar, begonnen bevor der gespeicherte Baum da war, landet am selben Zug darin', fakeAsync(() => {
    const late = new Subject<unknown>();
    (api as { get: unknown }).get = () => late;
    study.open(PGN, true);
    const node = study.node()!;
    stored = saved[0]?.tree ?? stored;
    drag('Bc4');
    late.error({ status: 404 });
    tick(GameStudyController.SaveDelayMs);
    expect(study.resolve(node)!.san).toBe(node.san);
    study.setComment(node, 'spät');
    expect(study.node()!.parent!.comment).toBe('spät');
    tick(GameStudyController.SaveDelayMs);
  }));

  it('hochstufen: erst innerhalb der Variante, dann vor die übrigen Varianten, nie vor den Partiezug', fakeAsync(() => {
    study.open(PGN, false);
    drag('d4'); at(2); at(1);
    drag('Bc4'); drag('Nf6'); undo(); drag('Bc5');
    expect(text(study.view()!.variations[2])).toEqual(['2.d4', '2.Bc4 Nf6 (2...Bc5)']);
    study.promote();
    expect(text(study.view()!.variations[2])).toEqual(['2.d4', '2.Bc4 Bc5 (2...Nf6)']);
    study.promote();
    expect(text(study.view()!.variations[2])).toEqual(['2.Bc4 Bc5 (2...Nf6)', '2.d4']);
    expect(study.canPromote()).toBeFalse();
    expect(study.shown()!.san).toBe('Bc5');
    tick(1000);
    expect(saved.at(-1)!.tree.n!.filter(d => d.p === 1).map(d => d.u)).toEqual(['g1f3', 'f1c4', 'd2d4']);
  }));

  it('Ladefehler: gespielt wird weiter, nach dem Neuversuch steht beides im Baum und die Variante bleibt auf dem Brett', fakeAsync(() => {
    const get = api.get;
    api.get = () => throwError(() => ({ status: 500 }));
    study.open(PGN, true);
    expect(study.state()).toBe('loadFailed');
    drag('Bc4');
    tick(5000);
    expect(saved.length).toBe(0);
    stored = { n: [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }, { p: 1, u: 'g1f3' }, { p: 2, u: 'b8c6' }, { p: 1, u: 'd2d4' }] };
    api.get = get;
    study.retry();
    expect(text(study.view()!.variations[2])).toEqual(['2.d4', '2.Bc4']);
    expect(study.shown()!.san).toBe('Bc4');
    expect(study.state()).toBe('saved');
  }));

  it('Bewertungen der eigenen Züge nur, solange sie eingeschaltet sind; die Variante auf dem Brett bleibt markiert', fakeAsync(() => {
    study.open(PGN, false);
    drag('Bc4');
    tick(1000);
    api.evals = () => of({ revealed: true, analyzed: 5, total: 5, nodes: [{ index: 4, cp: 30, depth: 20 }] });
    study.setEvals(true);
    expect(text(study.view()!.variations[2])).toEqual(['2.Bc4=+0.30']);
    expect(study.shown()!.san).toBe('Bc4');
    study.setEvals(false);
    expect(text(study.view()!.variations[2])).toEqual(['2.Bc4']);
  }));
});
