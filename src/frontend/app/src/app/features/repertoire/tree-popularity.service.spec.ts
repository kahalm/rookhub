import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { START_FEN } from '../../shared/pgn-viewer/pgn-parser';
import { PrepApiService } from '../prep/prep-api.service';
import { RepertoireExplorerService } from './repertoire-explorer.service';
import { TreePopularityService } from './tree-popularity.service';

const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const STATS = (total: number, status = 'ok') => ({ status, total, moves: [] });

describe('TreePopularityService', () => {
  let tree$: jasmine.Spy;
  let recentPosition: jasmine.Spy;
  function make(position: jasmine.Spy, settings: object = { source: 'local', database: 'masters', ratings: [], speeds: [] }) {
    const effectiveSettings = jasmine.createSpy('effectiveSettings').and.callFake(() => of(settings));
    tree$ = jasmine.createSpy('tree$');
    recentPosition = jasmine.createSpy('recentPosition').and.callFake(() => of(STATS(200)));
    TestBed.configureTestingModule({
      providers: [TreePopularityService, { provide: PrepApiService, useValue: { tree$ } }, { provide: RepertoireExplorerService, useValue: { effectiveSettings, position, recentPosition } }],
    });
    return { svc: TestBed.inject(TreePopularityService), effectiveSettings };
  }

  it('fragt je Stellung und Auswahl nur einmal', () => {
    const position = jasmine.createSpy('position').and.callFake((fen: string) => of(STATS(fen === START_FEN ? 100 : 7)));
    const { svc, effectiveSettings } = make(position);
    svc.load(START_FEN);
    svc.load(AFTER_E4);
    svc.load(START_FEN);
    expect(position).toHaveBeenCalledTimes(2);
    expect(svc.position()!.total).toBe(100);

    effectiveSettings.and.returnValue(of({ source: 'online', database: 'lichess', ratings: [1800], speeds: ['blitz'] }));
    svc.load(START_FEN);
    expect(position).withContext('andere Auswahl').toHaveBeenCalledTimes(3);
  });

  it('verwirft die späte Antwort einer schon verlassenen Stellung', () => {
    const slow = new Subject<any>();
    const { svc } = make(jasmine.createSpy('position').and.returnValues(slow, of(STATS(7))));
    svc.load(START_FEN);
    expect(svc.loading()).toBeTrue();
    svc.load(AFTER_E4);
    slow.next(STATS(999));
    expect(svc.position()!.total).toBe(7);
    expect(svc.loading()).toBeFalse();
  });

  it('macht aus Absage und Netzfehler einen Hinweis und merkt sich beides nicht', () => {
    const position = jasmine.createSpy('position').and.returnValues(
      of(STATS(0, 'rateLimited')), throwError(() => new Error('weg')), of(STATS(5)));
    const { svc } = make(position);
    svc.load(START_FEN);
    expect(svc.note()).toBe('repertoire.tree.popRateLimited');
    svc.load(START_FEN);
    expect(svc.note()).toBe('repertoire.tree.popFailed');
    expect(svc.position()).toBeNull();
    svc.load(START_FEN);
    expect(svc.note()).toBeNull();
    expect(svc.position()!.total).toBe(5);
  });

  describe('Trend', () => {
    const position = () => jasmine.createSpy('position').and.callFake((fen: string) => of(STATS(fen === START_FEN ? 1000 : 700)));

    it('fragt erst, wenn die Stellung kurz steht, und je Stellung einmal', fakeAsync(() => {
      const { svc } = make(position());
      svc.setTrend(true);
      svc.load(START_FEN);
      tick(599);
      expect(recentPosition).not.toHaveBeenCalled();
      tick(1);
      expect(recentPosition).toHaveBeenCalledTimes(1);
      expect(svc.recent()).toEqual({ of: svc.position()!, position: STATS(200) as any });
      svc.load(START_FEN);
      tick(1000);
      expect(recentPosition).withContext('gemerkt').toHaveBeenCalledTimes(1);
    }));

    it('fragt nicht für eine schnell verlassene Stellung und verwirft deren späte Antwort', fakeAsync(() => {
      const { svc } = make(position());
      svc.setTrend(true);
      svc.load(START_FEN);
      tick(300);
      svc.load(AFTER_E4);
      tick(600);
      expect(recentPosition.calls.allArgs().map(a => a[0])).toEqual([AFTER_E4]);

      const slow = new Subject<any>();
      recentPosition.and.returnValue(slow);
      svc.load(START_FEN);
      tick(600);
      const shown = svc.recent();
      svc.load(AFTER_E4);
      slow.next(STATS(999));
      expect(slow.observed).toBeFalse();
      expect(svc.recent()!.position).toEqual(shown!.position);
      expect(svc.recent()!.of).toBe(svc.position()!);
    }));

    it('ausgeschaltet, bei wenig Partien und mit Spieler keine Anfrage', fakeAsync(() => {
      const few = jasmine.createSpy('position').and.returnValues(of(STATS(1000)), of(STATS(99)));
      const { svc } = make(few);
      svc.load(START_FEN);
      tick(1000);
      svc.setTrend(true);
      svc.setTrend(false);
      tick(1000);
      svc.setTrend(true);
      svc.load(AFTER_E4);
      tick(1000);
      tree$.and.returnValue(of({ fide: '', name: '', color: 's', line: 'e4', total: 600, ended: 1, moves: [] }));
      svc.load(AFTER_E4, { player: { id: 7, name: 'Muster, Kim', allYears: false, role: 'opponent' }, mine: 'w', sans: ['e4'] });
      tick(1000);
      expect(recentPosition).not.toHaveBeenCalled();
    }));

    it('Bremse und Fehler: kein Trend, kein Hinweis, die Statistik bleibt, später neuer Versuch', fakeAsync(() => {
      const { svc } = make(position());
      svc.setTrend(true);
      for (const answer of [of(STATS(0, 'rateLimited')), of(STATS(0, 'tokenMissing')), throwError(() => new Error('weg'))]) {
        recentPosition.and.returnValue(answer);
        svc.load(START_FEN);
        tick(600);
        expect([svc.recent(), svc.note(), svc.position()!.total]).toEqual([null, null, 1000]);
      }
      recentPosition.and.returnValue(of(STATS(200)));
      svc.load(START_FEN);
      tick(600);
      expect(svc.recent()).not.toBeNull();
    }));
  });

  describe('Partien eines Spielers', () => {
    const from = (over: object = {}, mine: 'w' | 'b' = 'w') =>
      ({ player: { id: 7, name: 'Muster, Kim', allYears: false, role: 'opponent' as const, ...over }, mine, sans: ['e4'] });
    const TREE = (color: 'w' | 's', over: object = {}) =>
      ({ fide: '', name: '', color, line: 'e4', total: 6, ended: 1, moves: [{ san: 'c5', n: 5, score: 60, last: '2024', w: 2, d: 1, l: 1 }], ...over });

    it('fragt nach der anderen Farbe und dreht seine Siege auf Weiß und Schwarz', () => {
      const position = jasmine.createSpy('position');
      const { svc } = make(position);
      tree$.and.callFake((_id: number, _o: unknown, color: 'w' | 's') => of(TREE(color)));
      svc.load(AFTER_E4, from());
      expect(tree$).toHaveBeenCalledOnceWith(7, { all: false, twin: false, years: 10 }, 's', ['e4'],
        { source: 'both', speeds: [], years: 10, withUnsure: false });
      expect(svc.position()!.total).toBe(6);
      expect(svc.position()!.moves[0]).toEqual(jasmine.objectContaining({ san: 'c5', games: 5, white: 1, draws: 1, black: 2, lastYear: '2024' }));

      svc.load(AFTER_E4, from({}, 'b'));
      expect(tree$.calls.mostRecent().args[2]).toBe('w');
      expect(svc.position()!.moves[0]).toEqual(jasmine.objectContaining({ white: 2, draws: 1, black: 1 }));

      svc.load(AFTER_E4, from({ allYears: true }));
      expect(tree$.calls.mostRecent().args[4].years).toBeNull();
      svc.load(AFTER_E4, from());
      expect(tree$).withContext('schon geholt').toHaveBeenCalledTimes(3);
      expect(position).not.toHaveBeenCalled();
    });

    it('zeigt beim Umschalten nie die Zahlen des vorigen Spielers und verwirft dessen späte Antwort', () => {
      const slow = new Subject<any>(), next = new Subject<any>();
      const { svc } = make(jasmine.createSpy('position').and.returnValue(of(STATS(100))));
      tree$.and.returnValues(slow, next);
      svc.load(AFTER_E4);
      svc.load(AFTER_E4, from());
      expect(svc.position()).toBeNull();
      svc.load(AFTER_E4, from({ id: 8 }));
      slow.next(TREE('s'));
      expect(svc.position()).toBeNull();
      next.next(TREE('s', { total: 9 }));
      expect(svc.position()!.total).toBe(9);
      svc.load(AFTER_E4);
      expect(svc.position()!.total).toBe(100);
    });

    it('andere Rolle: fragt mit der anderen Farbe, zeigt bis dahin nichts und verwirft die Antwort zur alten Rolle', () => {
      const slow = new Subject<any>(), model = new Subject<any>();
      const { svc } = make(jasmine.createSpy('position'));
      tree$.and.returnValues(of(TREE('s')), slow, model);
      svc.load(AFTER_E4, from());
      expect(svc.position()!.moves[0]).toEqual(jasmine.objectContaining({ white: 1, black: 2 }));
      svc.load(AFTER_E4, from({ role: 'model' }));
      expect(svc.position()).toBeNull();
      expect(tree$.calls.mostRecent().args[2]).toBe('w');
      svc.load(AFTER_E4, from({ role: 'model', allYears: true }));
      slow.next(TREE('w'));
      expect(svc.position()).toBeNull();
      model.next(TREE('w', { total: 9 }));
      expect(svc.position()!.total).toBe(9);
      expect(svc.position()!.moves[0]).toEqual(jasmine.objectContaining({ white: 2, black: 1 }));
      svc.load(AFTER_E4, from());
      expect(svc.position()!.total).withContext('gemerkt, aber getrennt').toBe(6);
      expect(tree$).toHaveBeenCalledTimes(3);
    });

    it('meldet die Kürzung, auch aus dem Speicher, und nie beim nächsten Spieler', () => {
      const { svc } = make(jasmine.createSpy('position').and.returnValue(of(STATS(100))));
      const next = new Subject<any>();
      tree$.and.returnValues(of(TREE('s', { limited: true, loaded: 3000, games: 8530, since: '2015.10.11' })), next);
      const limit = { loaded: 3000, total: 8530, since: '2015.10.11' };
      svc.load(AFTER_E4, from());
      expect(svc.limit()).toEqual(limit);
      svc.load(AFTER_E4, from({ id: 8 }));
      expect(svc.limit()).toBeNull();
      next.next(TREE('s', { limited: false }));
      expect(svc.limit()).toBeNull();
      svc.load(AFTER_E4, from());
      expect(svc.limit()).toEqual(limit);
      svc.load(AFTER_E4);
      expect(svc.limit()).withContext('ohne Spieler').toBeNull();
    });

    it('sagt, wenn die Stellung zu tief liegt oder es den Spieler nicht mehr gibt', () => {
      const { svc } = make(jasmine.createSpy('position'));
      tree$.and.returnValues(of(TREE('s', { total: 0, moves: [], tooDeep: true })), throwError(() => ({ status: 404 })), throwError(() => ({ status: 500 })));
      svc.load(AFTER_E4, from());
      expect(svc.tooDeep()).toBeTrue();
      svc.load(START_FEN, from());
      expect(svc.tooDeep()).toBeFalse();
      expect(svc.note()).toBe('repertoire.mergedTree.player.gone');
      svc.load(START_FEN, from());
      expect(svc.note()).toBe('repertoire.tree.popFailed');
    });
  });
});
