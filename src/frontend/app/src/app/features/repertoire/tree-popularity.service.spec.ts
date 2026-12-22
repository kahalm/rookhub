import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { START_FEN } from '../../shared/pgn-viewer/pgn-parser';
import { RepertoireExplorerService } from './repertoire-explorer.service';
import { TreePopularityService } from './tree-popularity.service';

const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const STATS = (total: number, status = 'ok') => ({ status, total, moves: [] });

describe('TreePopularityService', () => {
  function make(position: jasmine.Spy, settings: object = { source: 'local', database: 'masters', ratings: [], speeds: [] }) {
    const effectiveSettings = jasmine.createSpy('effectiveSettings').and.callFake(() => of(settings));
    TestBed.configureTestingModule({
      providers: [TreePopularityService, { provide: RepertoireExplorerService, useValue: { effectiveSettings, position } }],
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
});
