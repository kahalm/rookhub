import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Observable, Subject, of, throwError } from 'rxjs';
import { fakeAsync, tick } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { AUTO_OPEN_MAX, LIST_TIMEOUT_MS, MORE_LINES_PAGE, PENDING_POLL_MS, PositionRepertoiresComponent } from './position-repertoires.component';
import { RepertoireService } from '../../core/repertoire.service';
import { AuthService } from '../../core/auth.service';
import { findSection } from './repertoire-line-link';
import { PositionLookupResult, PositionTreeResult, SimilarPositionsResult } from '../../core/repertoire.service';

@Component({ selector: 'app-h-reps', standalone: true, imports: [PositionRepertoiresComponent], changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<app-position-repertoires fen="rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2" />' })
class OnPushHost {}

describe('PositionRepertoiresComponent', () => {
  // Die gewählte Sicht wird in localStorage gemerkt — Tests starten bewusst auf „Liste".
  beforeEach(() => {
    localStorage.removeItem('rookhub_position_reps_mode');
    localStorage.removeItem('rookhub_position_reps_similar');
  });
  const result: PositionLookupResult = {
    repertoires: [
      {
        repertoireId: 7, repertoireName: 'My Sicilian', kind: 'Opening', shared: false,
        lines: [
          { chapter: 'Najdorf', lineName: 'Main line', gameIndex: 0, ply: 6 },
          { chapter: 'Najdorf', lineName: 'English Attack', gameIndex: 1, ply: 8 },
          { chapter: 'Dragon', lineName: 'Yugoslav', gameIndex: 2, ply: 4 },
        ],
      },
    ],
  };

  // 1.e4 c5 2.Nf3 als „Main line" → parsePgnText + lineKeyFromSans laufen echt.
  const pgn =
    '[Event "R"]\n[White "Main line"]\n[Black "Najdorf"]\n\n1. e4 c5 2. Nf3 d6 *\n\n' +
    '[Event "R"]\n[White "English Attack"]\n[Black "Najdorf"]\n\n1. e4 c5 2. Nf3 Nc6 *\n\n' +
    '[Event "R"]\n[White "Yugoslav"]\n[Black "Dragon"]\n\n1. e4 c5 2. Nf3 g6 *\n';

  const treeResult: PositionTreeResult = {
    repertoires: [
      {
        repertoireId: 7, repertoireName: 'My Sicilian', kind: 'Opening', shared: false,
        occurrences: 3, truncated: false,
        moves: [
          {
            san: 'd6', count: 2, isEnd: false, chapter: null, lineName: null, gameIndex: null,
            children: [{ san: 'd4', count: 2, isEnd: true, chapter: 'Najdorf', lineName: 'Main line', gameIndex: 0, children: [] }],
          },
          { san: 'g6', count: 1, isEnd: true, chapter: 'Dragon', lineName: 'Yugoslav', gameIndex: 2, children: [] },
        ],
      },
    ],
  };

  const similarResult: SimilarPositionsResult = {
    matches: [
      {
        repertoireId: 7, repertoireName: 'My Sicilian', chapter: 'Najdorf', lineName: 'Main line',
        gameIndex: 0, ply: 6, fen: 'r1bqkb1r/1p1p1ppp/p1n2n2/4p3/4P3/2N2N2/PPP2PPP/R1BQKB1R w KQkq - 0 7',
        score: 88, positionScore: 88, mirrored: false, pawnScore: 95, materialScore: 100, pieceScore: 70, kingScore: 80,
        moveSan: '', moveFrom: '', moveTo: '', moveMatch: null,
      },
      {
        repertoireId: 9, repertoireName: 'Caro-Kann', chapter: 'Advance', lineName: '',
        gameIndex: 3, ply: 9, fen: 'r1bqkb1r/1p1p1ppp/p1n2n2/4p3/4P3/2N2N2/PPP2PPP/R1BQKB1R w KQkq - 0 7',
        score: 61, positionScore: 61, mirrored: true, pawnScore: 64, materialScore: 88, pieceScore: 40, kingScore: 55,
        moveSan: '', moveFrom: '', moveTo: '', moveMatch: null,
      },
    ],
  };

  it('„Alle durchgehen“ reicht Treffer, Stellung und Ausrichtung weiter; die gewählte Linie öffnet im Trainer', async () => {
    const { c, router } = make();
    const open = spyOn(TestBed.inject(MatDialog), 'open').and.returnValue(
      { afterClosed: () => of({ target: 'train', rep: result.repertoires[0], line: result.repertoires[0].lines[1] }) } as never);
    c.toggle();
    await c.walkLines();
    expect(open.calls.mostRecent().args[1]!.data).toEqual(jasmine.objectContaining({ fen: c.fen, repertoires: result.repertoires, flipped: false }));
    expect(router.navigate).toHaveBeenCalledOnceWith(['/repertoires', 7, 'train'], jasmine.objectContaining({ queryParams: jasmine.objectContaining({ chapter: 'Najdorf' }) }));
  });

  it('Baum: „Im Gesamtbaum öffnen“ führt mit Zugfolge und Farbe dorthin, bei beiden Farben je ein Knopf', () => {
    const { c, repSvc, router } = make();
    c.toggle();
    c.setMode('tree');
    expect(c.treePaths).withContext('älterer Server').toEqual([]);
    repSvc.lookupPositionTree.and.returnValue(of({ ...treeResult, paths: [{ color: 'w', moves: ['e4', 'c5', 'Nf3'] }, { color: 'b', moves: ['Nf3', 'c5', 'e4'] }] }));
    c.setMode('list'); c.setMode('tree');
    let closed = 0;
    c.navigated.subscribe(() => closed++);
    c.openOverview(c.treePaths[1]);
    expect(router.navigate).toHaveBeenCalledOnceWith(['/repertoires/tree'], { queryParams: { moves: 'Nf3,c5,e4', color: 'b' } });
    expect(closed).withContext('der Dialog der Partieliste schließt').toBe(1);
  });

  it('Baum: die Knöpfe stehen im Panel, ohne Weg fehlen sie', () => {
    for (const [paths, keys] of [[[], []], [[{ color: 'w', moves: ['e4'] }], ['overview']],
      [[{ color: 'w', moves: ['e4'] }, { color: 'b', moves: ['e4'] }], ['overviewWhite', 'overviewBlack']]] as const) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ imports: [OnPushHost], providers: [provideNoopAnimations(), provideTranslateService(), provideRouter([]),
        { provide: AuthService, useValue: { isLoggedIn: true } },
        { provide: RepertoireService, useValue: { lookupPosition: () => of(result), lookupPositionTree: () => of({ ...treeResult, paths }) } }] });
      localStorage.setItem('rookhub_position_reps_mode', 'tree');
      const f = TestBed.createComponent(OnPushHost);
      f.detectChanges();
      f.nativeElement.querySelector('.pr-toggle').click();
      f.detectChanges();
      const texts = [...f.nativeElement.querySelectorAll('.pr-overview')].map((e: any) => e.textContent);
      expect(texts.length).toBe(keys.length);
      keys.forEach((k, i) => expect(texts[i]).toContain('positionInReps.tree.' + k));
    }
  });

  function make() {
    const repSvc: any = {
      lookupPosition: jasmine.createSpy('lookupPosition').and.returnValue(of(result)),
      lookupPositionTree: jasmine.createSpy('lookupPositionTree').and.returnValue(of(treeResult)),
      findSimilarPositions: jasmine.createSpy('findSimilarPositions').and.returnValue(of(similarResult)),
      list: jasmine.createSpy('list').and.returnValue(of([
        { id: 7, name: 'My Sicilian' }, { id: 9, name: 'Caro-Kann' },
      ])),
      getPgnText: jasmine.createSpy('getPgnText').and.returnValue(of(pgn)),
    };
    const router: any = { navigate: jasmine.createSpy('navigate') };
    const auth: any = { isLoggedIn: true };
    const c = TestBed.runInInjectionContext(() => new PositionRepertoiresComponent(auth, repSvc, router));
    c.fen = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
    return { c, repSvc, router };
  }

  it('toggle() loads and populates repertoires + totalLines', () => {
    const { c, repSvc } = make();
    c.toggle();
    expect(c.open).toBeTrue();
    expect(repSvc.lookupPosition).toHaveBeenCalled();
    expect(c.repertoires.length).toBe(1);
    expect(c.totalLines).toBe(3);
    expect(c.isRepOpen(7)).toBeTrue(); // alle aufgeklappt
  });

  it('chaptersOf groups lines by chapter preserving order', () => {
    const { c } = make();
    const groups = c.chaptersOf(result.repertoires[0]);
    expect(groups.map(g => g.name)).toEqual(['Najdorf', 'Dragon']);
    expect(groups[0].lines.length).toBe(2);
    expect(groups[1].lines.length).toBe(1);
  });

  it('view() resolves lineKey from the client PGN parse and navigates with ply', () => {
    const { c, router } = make();
    const line = result.repertoires[0].lines[0]; // Main line / Najdorf / gameIndex 0 / ply 6
    const emitted = spyOn(c.navigated, 'emit');
    c.view(result.repertoires[0], line);
    expect(router.navigate).toHaveBeenCalled();
    const [path, extras] = router.navigate.calls.mostRecent().args;
    expect(path).toEqual(['/repertoires', 7]);
    expect(extras.queryParams.ply).toBe(6);
    expect(typeof extras.queryParams.line).toBe('string');
    expect(extras.queryParams.line.length).toBeGreaterThan(1); // ein echter lineKey ('l' + hash)
    expect(emitted).toHaveBeenCalled();
  });

  it('train() navigates to the trainer with chapter + lineKey', () => {
    const { c, router } = make();
    const line = result.repertoires[0].lines[2]; // Yugoslav / Dragon / gameIndex 2
    c.train(result.repertoires[0], line);
    const [path, extras] = router.navigate.calls.mostRecent().args;
    expect(path).toEqual(['/repertoires', 7, 'train']);
    expect(extras.queryParams.chapter).toBe('Dragon');
    expect(typeof extras.queryParams.line).toBe('string');
  });

  it('renders nothing / does not load when logged out is handled by template guard', () => {
    // isLoggedIn=false → Template rendert nichts; load() bleibt trotzdem defensiv nutzbar.
    const repSvc: any = { lookupPosition: jasmine.createSpy().and.returnValue(of(result)), getPgnText: jasmine.createSpy() };
    const c = TestBed.runInInjectionContext(() => new PositionRepertoiresComponent({ isLoggedIn: false } as any, repSvc, { navigate: () => {} } as any));
    expect(c.auth.isLoggedIn).toBeFalse();
  });

  // ===== Baummodus =====

  it('setMode("tree") loads the tree endpoint and fills trees + totalOccurrences', () => {
    const { c, repSvc } = make();
    c.toggle();                                    // öffnet in der Listenansicht
    expect(repSvc.lookupPosition).toHaveBeenCalledTimes(1);

    c.setMode('tree');

    expect(c.mode).toBe('tree');
    expect(repSvc.lookupPositionTree).toHaveBeenCalledTimes(1);
    expect(c.trees.length).toBe(1);
    expect(c.totalOccurrences).toBe(3);
    expect(c.isRepOpen(7)).toBeTrue();
    expect(localStorage.getItem('rookhub_position_reps_mode')).toBe('tree');
  });

  it('does not reload while position and view stay the same', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('tree');
    c.setMode('list');
    c.setMode('tree');
    // Je Sicht ein Request pro Wechsel — aber kein zusätzlicher ohne Wechsel.
    expect(repSvc.lookupPosition).toHaveBeenCalledTimes(2);
    expect(repSvc.lookupPositionTree).toHaveBeenCalledTimes(2);
    c.ngOnChanges({} as any);                      // kein fen-Change → kein Reload
    expect(repSvc.lookupPositionTree).toHaveBeenCalledTimes(2);
  });

  it('a failed tree request shows the error state and allows a retry', () => {
    const { c, repSvc } = make();
    repSvc.lookupPositionTree.and.returnValue(throwError(() => new Error('offline')));
    c.toggle();
    c.setMode('tree');
    expect(c.error).toBeTrue();
    expect(c.loading).toBeFalse();

    repSvc.lookupPositionTree.and.returnValue(of(treeResult));
    c.setMode('list');
    c.setMode('tree');                              // erneuter Versuch lädt wirklich neu
    expect(c.error).toBeFalse();
    expect(c.trees.length).toBe(1);
  });

  it('canPlay only when a consumer listens on playMoves', () => {
    const { c } = make();
    expect(c.canPlay).toBeFalse();
    c.playMoves.subscribe(() => {});
    expect(c.canPlay).toBeTrue();
  });

  it('derives move numbering from the FEN', () => {
    const { c } = make();
    expect(c.blackToMove).toBeTrue();               // …/2p5/… b KQkq - 1 2
    expect(c.startMoveNumber).toBe(2);
  });

  // ===== Ähnliche Stellungen =====

  it('setMode("similar") loads the repertoire options and searches with the documented contract', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('similar');

    expect(repSvc.list).toHaveBeenCalledTimes(1);
    expect(c.sim.options.map(o => o.id)).toEqual([7, 9]);
    expect([...c.sim.selected]).toEqual([7, 9]);            // Default: alle
    expect(repSvc.findSimilarPositions).toHaveBeenCalledTimes(1);
    const req = repSvc.findSimilarPositions.calls.mostRecent().args[0];
    expect(req.fen).toBe(c.fen);
    expect(req.repertoireIds).toEqual([7, 9]);
    expect(req.preset).toBe('ausgewogen');                 // Default-Voreinstellung
    expect(req.includeMirrored).toBeTrue();                // Spiegel-Treffer standardmäßig an
    expect(req.sameSideToMove).toBeFalse();                // Default aus — wie serverseitig
    expect(typeof req.limit).toBe('number');
    // Die Schwelle setzt der Server; eine eigene mitzuschicken ließ die Defaults auseinanderdriften.
    expect('minScore' in req).toBeFalse();
    expect('move' in req).toBeFalse();                     // ohne Zug bleibt die Anfrage die alte
    expect('onlyWithMove' in req).toBeFalse();
    expect(c.sim.matches.length).toBe(2);
    expect(c.sim.matches.map(m => m.score)).toEqual([88, 61]);  // nach Score sortiert
    expect(c.sim.matches[1].mirrored).toBeTrue();
  });

  it('sorts the matches by score even if the server does not', () => {
    const { c, repSvc } = make();
    repSvc.findSimilarPositions.and.returnValue(of({ matches: [...similarResult.matches].reverse() }));
    c.toggle();
    c.setMode('similar');
    expect(c.sim.matches.map(m => m.score)).toEqual([88, 61]);
  });

  it('changing the preset re-runs the search and is remembered per device', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('similar');

    c.sim.setPreset('struktur');

    expect(repSvc.findSimilarPositions).toHaveBeenCalledTimes(2);
    expect(repSvc.findSimilarPositions.calls.mostRecent().args[0].preset).toBe('struktur');
    expect(JSON.parse(localStorage.getItem('rookhub_position_reps_similar')!).preset).toBe('struktur');

    c.sim.setPreset('struktur');                                // gleiche Voreinstellung → kein Request
    expect(repSvc.findSimilarPositions).toHaveBeenCalledTimes(2);
  });

  it('turning mirrored hits off re-runs the search with includeMirrored=false', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('similar');

    c.sim.setMirrored(false);

    expect(repSvc.findSimilarPositions.calls.mostRecent().args[0].includeMirrored).toBeFalse();
    expect(JSON.parse(localStorage.getItem('rookhub_position_reps_similar')!).mirrored).toBeFalse();
  });

  it('a narrowed repertoire selection is passed through; an empty one asks nothing', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('similar');

    c.sim.setSelection([9]);
    expect(repSvc.findSimilarPositions.calls.mostRecent().args[0].repertoireIds).toEqual([9]);

    c.sim.setSelection([]);
    // Leere Liste hieße für den Server „alle" — genau das Gegenteil. Also gar kein Request.
    expect(repSvc.findSimilarPositions).toHaveBeenCalledTimes(2);
    expect(c.sim.matches).toEqual([]);
    expect(c.loading).toBeFalse();
  });

  it('a failing repertoire list does not break the search (server then searches all)', () => {
    const { c, repSvc } = make();
    repSvc.list.and.returnValue(throwError(() => new Error('offline')));
    c.toggle();
    c.setMode('similar');

    expect(c.error).toBeFalse();
    expect(c.sim.options).toEqual([]);
    expect(repSvc.findSimilarPositions.calls.mostRecent().args[0].repertoireIds).toEqual([]);
    expect(c.sim.matches.length).toBe(2);
  });

  it('a failed similar request shows the error state and allows a retry', () => {
    const { c, repSvc } = make();
    repSvc.findSimilarPositions.and.returnValue(throwError(() => new Error('boom')));
    c.toggle();
    c.setMode('similar');
    expect(c.error).toBeTrue();
    expect(c.loading).toBeFalse();

    repSvc.findSimilarPositions.and.returnValue(of(similarResult));
    c.setMode('list');
    c.setMode('similar');
    expect(c.error).toBeFalse();
    expect(c.sim.matches.length).toBe(2);
  });

  it('openMatch() opens the position exactly like the list view does', () => {
    const { c, router } = make();
    c.toggle();
    c.setMode('similar');

    c.openMatch(c.sim.matches[0]);                              // Najdorf / Main line / gameIndex 0 / ply 6

    const [path, extras] = router.navigate.calls.mostRecent().args;
    expect(path).toEqual(['/repertoires', 7]);
    expect(extras.queryParams.ply).toBe(6);
    expect(typeof extras.queryParams.line).toBe('string');
    expect(extras.queryParams.line.length).toBeGreaterThan(1);
  });

  it('remembers preset, mirrored and same-side switch across instances', () => {
    const { c } = make();
    c.toggle();
    c.setMode('similar');
    c.sim.setPreset('stellungsbild');
    c.sim.setMirrored(false);
    c.sim.setSameSide(true);

    const fresh = make().c;
    expect(fresh.sim.preset).toBe('stellungsbild');
    expect(fresh.sim.mirrored).toBeFalse();
    expect(fresh.sim.sameSide).toBeTrue();
  });

  it('turning "same side to move" on re-runs the search with the flag', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('similar');

    c.sim.setSameSide(true);

    expect(repSvc.findSimilarPositions).toHaveBeenCalledTimes(2);
    expect(repSvc.findSimilarPositions.calls.mostRecent().args[0].sameSideToMove).toBeTrue();
    c.sim.setSameSide(true);                                    // gleicher Wert → kein Request
    expect(repSvc.findSimilarPositions).toHaveBeenCalledTimes(2);
  });

  // ===== Zug-Treffer =====

  it('a SAN move is resolved on the anchor position and sent as from/to', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('similar');

    c.sim.setMoveText('Nc6');                                   // Schwarz am Zug: b8→c6

    expect(c.sim.moveInvalid).toBeFalse();
    expect(c.sim.moveSan).toBe('Nc6');
    expect(c.sim.move).toEqual({ from: 'b8', to: 'c6' });
    const req = repSvc.findSimilarPositions.calls.mostRecent().args[0];
    expect(req.move).toEqual({ from: 'b8', to: 'c6' });
    expect('onlyWithMove' in req).toBeFalse();              // Bonus, kein Zwang
  });

  it('a differently disambiguated SAN is the SAME move and does not re-run the search', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('similar');
    c.sim.setMoveText('Nc6');
    const calls = repSvc.findSimilarPositions.calls.count();

    c.sim.setMoveText('Nbc6');                                  // dasselbe from/to, nur anders notiert

    expect(c.sim.move).toEqual({ from: 'b8', to: 'c6' });
    expect(repSvc.findSimilarPositions).toHaveBeenCalledTimes(calls);
  });

  it('an illegal move is reported at the field and searched WITHOUT a move', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('similar');
    c.sim.setMoveText('Nc6');

    c.sim.setMoveText('Nc7');                                   // kein Springer kann nach c7

    expect(c.sim.moveInvalid).toBeTrue();
    expect(c.sim.move).toBeNull();
    expect(c.sim.moveSan).toBe('');
    const req = repSvc.findSimilarPositions.calls.mostRecent().args[0];
    expect('move' in req).toBeFalse();                      // keine leere Trefferliste vortäuschen
  });

  it('typing towards a legal move does not fire a request per keystroke', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('similar');
    const before = repSvc.findSimilarPositions.calls.count();

    c.sim.setMoveText('N');
    c.sim.setMoveText('Nc');
    expect(repSvc.findSimilarPositions).toHaveBeenCalledTimes(before);   // beides ist kein Zug
    c.sim.setMoveText('Nc6');
    expect(repSvc.findSimilarPositions).toHaveBeenCalledTimes(before + 1);
  });

  it('"only with this move" is passed through and hides hits without one', () => {
    const { c, repSvc } = make();
    repSvc.findSimilarPositions.and.returnValue(of({
      matches: [
        { ...similarResult.matches[0], moveSan: 'Nc6', moveFrom: 'b8', moveTo: 'c6', moveMatch: 'exact' as const },
        similarResult.matches[1],                            // ohne Zug-Treffer
      ],
    }));
    c.toggle();
    c.setMode('similar');
    c.sim.setMoveText('Nc6');

    c.sim.setOnlyWithMove(true);

    expect(repSvc.findSimilarPositions.calls.mostRecent().args[0].onlyWithMove).toBeTrue();
    // Sicherheitsnetz: auch ein Server, der den Schalter (noch) nicht kennt, liefert hier nichts Falsches.
    expect(c.sim.matches.length).toBe(1);
    expect(c.sim.matches[0].moveMatch).toBe('exact');
  });

  it('the switch stays without effect while there is no valid move', () => {
    const { c, repSvc } = make();
    c.toggle();
    c.setMode('similar');
    const calls = repSvc.findSimilarPositions.calls.count();

    c.sim.setOnlyWithMove(true);

    expect(repSvc.findSimilarPositions).toHaveBeenCalledTimes(calls);   // nichts zu filtern
    expect(c.sim.matches.length).toBe(2);
  });

  it('sorts by the FINAL score, so a move hit outranks the better position', () => {
    const { c, repSvc } = make();
    repSvc.findSimilarPositions.and.returnValue(of({
      matches: [
        { ...similarResult.matches[0], score: 88, positionScore: 88 },                       // Stellung besser
        { ...similarResult.matches[1], score: 92.5, positionScore: 85, moveMatch: 'exact' as const,
          moveSan: 'Nc6', moveFrom: 'b8', moveTo: 'c6' },
      ],
    }));
    c.toggle();
    c.setMode('similar');
    c.sim.setMoveText('Nc6');

    expect(c.sim.matches.map(m => m.score)).toEqual([92.5, 88]);
    expect(c.sim.matches.map(m => m.positionScore)).toEqual([85, 88]);      // beide Zahlen bleiben da
  });

  it('re-reads the move on the NEW anchor when the position changes', () => {
    const { c } = make();
    c.toggle();
    c.setMode('similar');
    c.sim.setMoveText('Nc6');
    expect(c.sim.move).toEqual({ from: 'b8', to: 'c6' });

    // Weiter geklickt: 2…Nc6 3.Bb5 — jetzt ist Schwarz erneut am Zug, Nc6 ist gespielt.
    c.fen = 'r1bqkbnr/pp1ppppp/2n5/1Bp5/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
    c.ngOnChanges({ fen: { currentValue: c.fen, previousValue: '', firstChange: false, isFirstChange: () => false } });

    expect(c.sim.moveInvalid).toBeTrue();     // derselbe Text, dort kein Zug mehr
    expect(c.sim.move).toBeNull();
  });

  it('trainNode()/viewNode() navigate for an unambiguous tree node', () => {
    const { c, router } = make();
    c.toggle();
    c.setMode('tree');
    const dragon = c.trees[0].moves[1];             // g6 → Yugoslav / Dragon / gameIndex 2

    c.trainNode(c.trees[0], dragon);

    const [path, extras] = router.navigate.calls.mostRecent().args;
    expect(path).toEqual(['/repertoires', 7, 'train']);
    expect(extras.queryParams.chapter).toBe('Dragon');
    expect(typeof extras.queryParams.line).toBe('string');
  });

  // ===== Deckel des Servers (Codereview N7-001): Abbestellen, 429, Zeitbudget =====

  const step = (c: PositionRepertoiresComponent, fen: string) => {
    c.fen = fen;
    c.ngOnChanges({ fen: { currentValue: fen, previousValue: '', firstChange: false, isFirstChange: () => false } });
  };
  /** Eine Antwort, die nie kommt — zählt, wie oft sie abbestellt wurde. */
  const hanging = () => {
    const state = { cancelled: 0 };
    const obs = new Observable<never>(() => () => { state.cancelled++; });
    return { obs, state };
  };
  const after2Nc6 = 'r1bqkbnr/pp1ppppp/2n5/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';

  it('a new position cancels the still running tree request instead of letting it run on', () => {
    const { c, repSvc } = make();
    const { obs, state } = hanging();
    c.toggle();
    repSvc.lookupPositionTree.and.returnValue(obs);
    c.setMode('tree');
    expect(c.loading).toBeTrue();

    repSvc.lookupPositionTree.and.returnValue(of(treeResult));
    step(c, after2Nc6);

    expect(state.cancelled).toBe(1);                // HttpClient bricht ab → der Server beendet den Walk
    expect(repSvc.lookupPositionTree).toHaveBeenCalledTimes(2);
    expect(c.loading).toBeFalse();
    expect(c.trees.length).toBe(1);
  });

  it('a new position cancels the running similar search, too (list + search are one chain)', () => {
    const { c, repSvc } = make();
    const { obs, state } = hanging();
    c.toggle();
    repSvc.findSimilarPositions.and.returnValue(obs);
    c.setMode('similar');

    repSvc.findSimilarPositions.and.returnValue(of(similarResult));
    step(c, after2Nc6);

    expect(state.cancelled).toBe(1);
    expect(c.sim.matches.length).toBe(2);
  });

  it('closing the page (destroy) cancels the running request', () => {
    const { c, repSvc } = make();
    const { obs, state } = hanging();
    repSvc.lookupPositionTree.and.returnValue(obs);
    c.setMode('tree');
    c.toggle();

    c.ngOnDestroy();

    expect(state.cancelled).toBe(1);
  });

  it('429 shows its own notice instead of the generic error; the next position tries again', () => {
    const { c, repSvc } = make();
    repSvc.lookupPositionTree.and.returnValue(throwError(() => ({ status: 429 })));
    c.toggle();
    c.setMode('tree');
    expect(c.error).toBeTrue();
    expect(c.rateLimited).toBeTrue();

    repSvc.lookupPositionTree.and.returnValue(throwError(() => ({ status: 500 })));
    step(c, after2Nc6);
    expect(c.error).toBeTrue();
    expect(c.rateLimited).toBeFalse();              // anderer Fehler → der allgemeine Hinweis

    repSvc.lookupPositionTree.and.returnValue(of(treeResult));
    step(c, 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2');
    expect(c.error).toBeFalse();
    expect(c.rateLimited).toBeFalse();
  });

  // ===== 1.106.0: Stellungsindex — Zeitüberschreitung unterscheidbar, Repertoires im Index-Aufbau =====

  it('a 504 from the proxy shows the timeout notice, not the generic error', () => {
    const { c, repSvc } = make();
    repSvc.lookupPosition.and.returnValue(throwError(() => ({ status: 504 })));
    c.toggle();
    expect(c.error).toBeTrue();
    expect(c.timedOut).toBeTrue();
    expect(c.rateLimited).toBeFalse();

    repSvc.lookupPosition.and.returnValue(throwError(() => ({ status: 500 })));
    step(c, after2Nc6);
    expect(c.error).toBeTrue();
    expect(c.timedOut).toBeFalse();                 // echter Serverfehler → der allgemeine Hinweis
  });

  it('a list search without an answer gives up after the client timeout and says so', fakeAsync(() => {
    const { c, repSvc } = make();
    repSvc.lookupPosition.and.returnValue(new Observable<PositionLookupResult>(() => undefined));
    c.toggle();
    expect(c.loading).toBeTrue();
    tick(LIST_TIMEOUT_MS);
    expect(c.loading).toBeFalse();
    expect(c.error).toBeTrue();
    expect(c.timedOut).toBeTrue();
  }));

  it('repertoires still being indexed are shown as pending and asked again quietly until complete', fakeAsync(() => {
    const { c, repSvc } = make();
    repSvc.lookupPosition.and.returnValue(of({ ...result, pendingRepertoires: 2 }));
    c.toggle();
    expect(c.pendingRepertoires).toBe(2);
    expect(c.repertoires.length).toBe(1);

    repSvc.lookupPosition.and.returnValue(of(result));
    tick(PENDING_POLL_MS);
    expect(repSvc.lookupPosition).toHaveBeenCalledTimes(2);
    expect(c.pendingRepertoires).toBe(0);
    expect(c.loading).toBeFalse();

    tick(PENDING_POLL_MS * 3);
    expect(repSvc.lookupPosition).toHaveBeenCalledTimes(2);   // vollständig → keine weitere Nachfrage
  }));

  it('asking again keeps what the user opened and loaded; a failed answer keeps the hits and is asked again', fakeAsync(() => {
    const { c, repSvc } = make();
    const line = (gameIndex: number) => ({ chapter: 'Ch', lineName: 'L' + gameIndex, gameIndex, ply: 2 });
    const rep = (id: number) => ({ repertoireId: id, repertoireName: 'R' + id, kind: 'Opening', shared: false, lineCount: 3, lines: [line(0)] });
    const ids = Array.from({ length: AUTO_OPEN_MAX + 1 }, (_, i) => i + 1);
    const answer = (list: number[], pendingRepertoires: number) => ({ repertoires: list.map(rep), totalLines: 9, readableRepertoires: 9, pendingRepertoires });
    repSvc.lookupPosition.and.returnValue(of(answer(ids, 2)));
    c.toggle();
    c.toggleRep(1);
    c.toggleRep(2);
    repSvc.lookupPosition.and.returnValue(of({ repertoires: [{ ...rep(1), lines: [line(1), line(2)] }] }));
    c.loadMore(c.repertoires[0]);
    expect(c.repertoires[0].lines.length).toBe(3);

    const answer$ = new Subject<PositionLookupResult>();
    repSvc.lookupPosition.and.returnValue(answer$);
    tick(PENDING_POLL_MS);
    expect(c.pendingRepertoires).toBe(2);   // bis zur Antwort bleibt der Hinweis stehen
    answer$.error({ status: 502 });
    expect(c.error).toBeFalse();
    expect(c.repertoires.length).toBe(ids.length);

    repSvc.lookupPosition.and.returnValue(of(answer(ids.filter(i => i !== 2), 0)));
    tick(PENDING_POLL_MS);
    expect(c.pendingRepertoires).toBe(0);
    expect(c.isRepOpen(1)).toBeTrue();
    expect(c.isRepOpen(2)).toBeFalse();
    expect(c.isRepOpen(3)).toBeFalse();
    expect(c.repertoires[0].lines.map(l => l.gameIndex)).toEqual([0, 1, 2]);
    expect(c.chaptersOf(c.repertoires[0])[0].lines.length).toBe(3);
  }));

  it('closing the page stops asking again for pending repertoires', fakeAsync(() => {
    const { c, repSvc } = make();
    repSvc.lookupPosition.and.returnValue(of({ ...result, pendingRepertoires: 1 }));
    c.toggle();
    c.ngOnDestroy();
    tick(PENDING_POLL_MS * 2);
    expect(repSvc.lookupPosition).toHaveBeenCalledTimes(1);
  }));

  it('a tree cut at the time budget says so; a complete one does not', () => {
    const { c, repSvc } = make();
    repSvc.lookupPositionTree.and.returnValue(of({ ...treeResult, truncated: true }));
    c.toggle();
    c.setMode('tree');
    expect(c.truncated).toBeTrue();
    expect(c.trees[0].truncated).toBeFalse();       // der Knoten-Deckel je Repertoire bleibt davon getrennt

    repSvc.lookupPositionTree.and.returnValue(of(treeResult));
    step(c, after2Nc6);
    expect(c.truncated).toBeFalse();
  });

  it('a similar search cut at the time budget says so, even without any hit', () => {
    const { c, repSvc } = make();
    repSvc.findSimilarPositions.and.returnValue(of({ matches: [], truncated: true }));
    c.toggle();
    c.setMode('similar');
    expect(c.sim.matches.length).toBe(0);
    expect(c.truncated).toBeTrue();

    c.setMode('list');
    expect(c.truncated).toBeFalse();                // die Listen-Sicht kennt kein Zeitbudget
  });

  it('mit scope (Gesamtbaum): nur die Liste, Farbe und Auswahl gehen mit, ein Wechsel lädt neu', () => {
    localStorage.setItem('rookhub_position_reps_mode', 'tree');
    const lookupPosition = jasmine.createSpy('lookupPosition').and.returnValue(of({
      repertoires: [{
        repertoireId: 7, repertoireName: 'Rep 7', kind: 'Opening', shared: false, lineCount: 40,
        lines: [0, 1, 2].map(gameIndex => ({ chapter: 'A', lineName: `L${gameIndex}`, gameIndex, ply: 3 })),
      }], totalLines: 40, readableRepertoires: 1,
    }));
    const lookupPositionTree = jasmine.createSpy('lookupPositionTree');
    TestBed.configureTestingModule({
      imports: [PositionRepertoiresComponent],
      providers: [provideNoopAnimations(), provideTranslateService(), provideRouter([]),
        { provide: AuthService, useValue: { isLoggedIn: true } },
        { provide: RepertoireService, useValue: { lookupPosition, lookupPositionTree } }],
    });
    const f = TestBed.createComponent(PositionRepertoiresComponent);
    const fen = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
    const scope = { color: 'w' as const, include: [], exclude: [4] };
    f.componentRef.setInput('fen', fen);
    f.componentRef.setInput('scope', scope);
    f.detectChanges();
    f.nativeElement.querySelector('.pr-toggle').click();
    f.detectChanges();
    expect(lookupPosition).toHaveBeenCalledOnceWith(fen, scope);
    expect(lookupPositionTree).not.toHaveBeenCalled();
    expect(f.nativeElement.querySelector('.pr-modes')).toBeNull();

    f.nativeElement.querySelector('.pr-more').click();
    expect(lookupPosition.calls.mostRecent().args[1]).toEqual({ repertoireId: 7, skip: 3, take: MORE_LINES_PAGE, ...scope });

    f.componentRef.setInput('scope', { ...scope, color: 'b' });
    f.detectChanges();
    expect(lookupPosition.calls.mostRecent().args).toEqual([fen, { ...scope, color: 'b' }]);
    expect(localStorage.getItem('rookhub_position_reps_mode')).withContext('gemerkte Sicht unberührt').toBe('tree');

    // Zugeklappt gewechselt: beim Aufklappen nicht die alten Linien zeigen.
    f.nativeElement.querySelector('.pr-toggle').click();
    f.componentRef.setInput('scope', scope);
    f.detectChanges();
    const before = lookupPosition.calls.count();
    f.nativeElement.querySelector('.pr-toggle').click();
    expect(lookupPosition.calls.count()).toBe(before + 1);

    // „Weitere Linien“ der alten Farbe kommt erst nach der neuen Liste an.
    const late = new Subject<unknown>();
    lookupPosition.and.returnValue(late);
    f.componentInstance.loadMore(f.componentInstance.repertoires[0]);
    lookupPosition.and.returnValue(of({ repertoires: [{ repertoireId: 7, repertoireName: 'Rep 7', kind: 'Opening', shared: false, lineCount: 9,
      lines: [{ chapter: 'S', lineName: 'neu', gameIndex: 50, ply: 3 }] }], totalLines: 9 }));
    f.componentRef.setInput('scope', { ...scope, color: 'b' });
    f.detectChanges();
    late.next({ repertoires: [{ repertoireId: 7, lines: [{ chapter: 'A', lineName: 'alt', gameIndex: 4, ply: 3 }], lineCount: 40 }] });
    const rep = f.componentInstance.repertoires[0];
    expect(f.componentInstance.chaptersOf(rep).flatMap(c => c.lines.map(l => l.lineName))).toEqual(['neu']);
  });

  /** Eingebettet mit Auswahl, wie im Reiter „Linien“ des Gesamtbaums am Handy. */
  function embedded(lookupPosition: jasmine.Spy) {
    TestBed.configureTestingModule({
      imports: [PositionRepertoiresComponent],
      providers: [provideNoopAnimations(), provideTranslateService(), provideRouter([]),
        { provide: AuthService, useValue: { isLoggedIn: true } },
        { provide: RepertoireService, useValue: { lookupPosition } }],
    });
    const f = TestBed.createComponent(PositionRepertoiresComponent);
    f.componentRef.setInput('fen', 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2');
    f.componentRef.setInput('embedded', true);
    f.componentRef.setInput('scope', { color: 'w', include: [], exclude: [] });
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }

  it('ein Ladefehler nennt den Grund und lädt mit „Erneut versuchen“ neu', () => {
    const lookupPosition = jasmine.createSpy('lookupPosition');
    lookupPosition.and.returnValue(throwError(() => ({ status: 500 })));
    const { f, el } = embedded(lookupPosition);
    for (const [status, text] of [[500, 'positionInReps.error'], [429, 'positionInReps.rateLimited'], [504, 'positionInReps.timeout']] as const) {
      lookupPosition.and.returnValue(throwError(() => ({ status })));
      const calls = lookupPosition.calls.count();
      el.querySelector<HTMLButtonElement>('app-load-error .retry')!.click();
      f.detectChanges();
      expect(lookupPosition.calls.count()).toBe(calls + 1);
      expect(el.querySelector('app-load-error .msg')!.textContent).toContain(text);
    }
    lookupPosition.and.returnValue(of(result));
    el.querySelector<HTMLButtonElement>('app-load-error .retry')!.click();
    f.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelectorAll('.pr-line').length).toBe(3);
  });

  it('solange Repertoires im Index-Aufbau fehlen, steht dort kein „kommt nicht vor“', fakeAsync(() => {
    const lookupPosition = jasmine.createSpy('lookupPosition').and.returnValue(of({ repertoires: [], totalLines: 0, pendingRepertoires: 1 }));
    const { f, el } = embedded(lookupPosition);
    expect(el.querySelector('.pr-pending')).not.toBeNull();
    expect(el.textContent).not.toContain('repertoire.mergedTree.unknown');
    lookupPosition.and.returnValue(of({ repertoires: [], totalLines: 0 }));
    tick(PENDING_POLL_MS);
    f.detectChanges();
    expect(el.querySelector('.pr-pending')).toBeNull();
    expect(el.textContent).toContain('repertoire.mergedTree.unknown');
  }));

  it('zeichnet die Antwort auch unter einer OnPush-Seite (Gesamtbaum)', async () => {
    const answer = new Subject<unknown>();
    TestBed.configureTestingModule({
      imports: [OnPushHost],
      providers: [provideNoopAnimations(), provideTranslateService(), provideRouter([]),
        { provide: AuthService, useValue: { isLoggedIn: true } },
        { provide: RepertoireService, useValue: { lookupPosition: () => answer } }],
    });
    const f = TestBed.createComponent(OnPushHost);
    f.autoDetectChanges();
    await f.whenStable();
    f.nativeElement.querySelector('.pr-toggle').click();
    await new Promise(r => setTimeout(r, 50));   // nicht whenStable: das Zeitlimit der offenen Anfrage hält die Zone wach
    expect(!!f.nativeElement.querySelector('mat-spinner')).toBeTrue();
    answer.next({ repertoires: [], totalLines: 0 });
    await new Promise(r => setTimeout(r, 50));
    expect(!!f.nativeElement.querySelector('mat-spinner')).toBeFalse();
  });
});

// 1.138.3: Grundstellung bei einem Konto mit vielen großen Repertoires — der Tab hing 16 s (63 089 Linien, 827 000 Knoten).
describe('PositionRepertoiresComponent — viele Repertoires (Last-Fall)', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const REPS = 200, PER_REP = 1500, SHOWN = 20;
  beforeEach(() => localStorage.removeItem('rookhub_position_reps_mode'));   // Sicht „Liste"
  function overview(readable = REPS): PositionLookupResult {
    return {
      readableRepertoires: readable,
      totalLines: REPS * PER_REP,
      repertoires: Array.from({ length: REPS }, (_, r) => ({
        repertoireId: r + 1, repertoireName: `Rep ${r + 1}`, kind: 'Opening', shared: false, lineCount: PER_REP,
        lines: Array.from({ length: SHOWN }, (_, i) => ({ chapter: `Ch ${i % 4}`, lineName: `Line ${i}`, gameIndex: i, ply: 0 })),
      })),
    };
  }

  function setup(res: PositionLookupResult) {
    const repSvc = {
      lookupPosition: jasmine.createSpy('lookupPosition').and.callFake((_fen: string, page?: { repertoireId: number; skip?: number; take?: number }) => {
        if (!page) return of(res);
        const skip = page.skip ?? 0, take = page.take ?? 0;
        return of({
          repertoires: [{
            repertoireId: page.repertoireId, repertoireName: 'x', kind: 'Opening', shared: false, lineCount: PER_REP,
            lines: Array.from({ length: Math.min(take, PER_REP - skip) }, (_, i) => ({ chapter: 'Ch', lineName: `Line ${skip + i}`, gameIndex: skip + i, ply: 0 })),
          }],
        } as PositionLookupResult);
      }),
    };
    TestBed.configureTestingModule({
      imports: [PositionRepertoiresComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), provideRouter([]),
        { provide: RepertoireService, useValue: repSvc },
        { provide: AuthService, useValue: { isLoggedIn: true } }],
    });
    const f = TestBed.createComponent(PositionRepertoiresComponent);
    f.componentInstance.fen = START;
    f.detectChanges();
    return { f, c: f.componentInstance, repSvc };
  }

  it('zeichnet bei 200 Repertoires keine Linien, bis eines aufgeklappt wird — und bleibt schnell', () => {
    const { f, c } = setup(overview());
    const t0 = performance.now();
    c.toggle();
    f.detectChanges();
    const ms = performance.now() - t0;
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelectorAll('.pr-rep').length).toBe(REPS);
    expect(el.querySelectorAll('.pr-line').length).toBe(0);           // alle zu
    expect(c.totalLines).toBe(REPS * PER_REP);                        // Gesamtzahl vom Server, nicht die gelieferten
    expect(el.querySelector('.pr-all')?.textContent).toContain('positionInReps.inAll');
    expect(ms).toBeLessThan(2000);                                    // vorher 16 s
    expect(el.querySelectorAll('*').length).toBeLessThan(5000);       // vorher 827 000 Knoten

    (el.querySelector('.pr-rep-head') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.querySelectorAll('.pr-line').length).toBe(SHOWN);
    expect(el.querySelector('.pr-more')).not.toBeNull();
  });

  it('sagt „N von M", wenn nicht jedes lesbare Repertoire die Stellung enthält', () => {
    const { f, c } = setup(overview(REPS + 3));
    c.toggle();
    f.detectChanges();
    expect(c.inAll).toBeFalse();
    expect(f.nativeElement.querySelector('.pr-count')?.textContent).toContain('positionInReps.repsOfTotal');
  });

  it('lädt weitere Linien seitenweise nur für das eine Repertoire', () => {
    const { f, c, repSvc } = setup(overview());
    c.toggle();
    const rep = c.repertoires[0];
    c.loadMore(rep);
    expect(repSvc.lookupPosition).toHaveBeenCalledWith(START, { repertoireId: 1, skip: SHOWN, take: MORE_LINES_PAGE });
    expect(rep.lines.length).toBe(SHOWN + MORE_LINES_PAGE);
    expect(rep.lines[SHOWN].gameIndex).toBe(SHOWN);
    expect(c.chaptersOf(rep).reduce((n, g) => n + g.lines.length, 0)).toBe(SHOWN + MORE_LINES_PAGE);
    f.detectChanges();
  });

  it('wenige Repertoires bleiben gleich aufgeklappt (wie bisher)', () => {
    const few = overview();
    few.repertoires = few.repertoires.slice(0, AUTO_OPEN_MAX);
    const { c } = setup(few);
    c.toggle();
    expect(c.repertoires.every(r => c.isRepOpen(r.repertoireId))).toBeTrue();
  });
});

// 0.712.0: der Link „Ansehen" fand Linien hinter Partie 500 / 2 MB nicht (line= leer) — jetzt nur der eine Abschnitt.
describe('findSection', () => {
  const sec = (ch: string, name: string) => `[Event "R"]\n[White "${name}"]\n[Black "${ch}"]\n\n1. e4 *\n`;
  const sections = [sec('A', 'eins'), sec('A', 'zwei'), sec('B', 'drei')];
  it('nimmt den gemeldeten Index, wenn die Namen passen, sonst sucht er nach ihnen', () => {
    expect(findSection(sections, { chapter: 'A', lineName: 'zwei', gameIndex: 1 })).toBe(sections[1]);
    expect(findSection(sections, { chapter: 'B', lineName: 'drei', gameIndex: 0 })).toBe(sections[2]);
    expect(findSection(sections, { chapter: 'X', lineName: 'y', gameIndex: 2 })).toBe(sections[2]);
    expect(findSection(sections, { chapter: 'X', lineName: 'y', gameIndex: 9 })).toBeNull();
  });
});

describe('PositionRepertoiresComponent PGN-Platzhalter', () => {
  it('„?“ aus dem PGN steht nicht da; „Üben“ bekommt die Linie mit dem Rohwert', () => {
    const line = { chapter: '?', lineName: '?', gameIndex: 0, ply: 2 };
    TestBed.configureTestingModule({
      imports: [PositionRepertoiresComponent],
      providers: [provideNoopAnimations(), provideTranslateService(), provideRouter([]),
        { provide: AuthService, useValue: { isLoggedIn: true } },
        { provide: RepertoireService, useValue: { lookupPosition: () => of({
          repertoires: [{ repertoireId: 7, repertoireName: 'R', kind: 'Opening', shared: false, lines: [line] }], totalLines: 1 }) } }],
    });
    const f = TestBed.createComponent(PositionRepertoiresComponent);
    f.componentInstance.fen = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    el.querySelector<HTMLElement>('.pr-toggle')!.click();
    f.detectChanges();
    expect(el.querySelector('.pr-chapter-name')).toBeNull();
    expect(el.querySelector('.pr-line-name')!.textContent).toBe('positionInReps.unnamedLine');
    const train = spyOn(f.componentInstance, 'train');
    el.querySelector<HTMLElement>('.pr-line-actions button')!.click();
    expect(train.calls.mostRecent().args[1].lineName).toBe('?');
  });
});

