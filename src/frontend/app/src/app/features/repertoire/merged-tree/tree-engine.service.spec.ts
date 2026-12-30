import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { START_FEN } from '../../../shared/pgn-viewer/pgn-parser';
import { ANALYSIS_PROVIDER_KEY } from '../../analysis/analysis-settings';
import { ExternalEngineService } from '../../analysis/external-engine.service';
import { LiveEngineSession } from '../../games/live-engine-session';
import { TREE_ENGINE_SESSION, TreeEngineService } from './tree-engine.service';

const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

describe('TreeEngineService', () => {
  let engine: jasmine.SpyObj<any>, created: number, hidden: boolean, svc: TreeEngineService;
  const analyzed = () => engine.analyze.calls.allArgs().map((a: unknown[]) => a[0]);

  beforeEach(() => {
    created = 0;
    hidden = false;
    spyOnProperty(document, 'hidden').and.callFake(() => hidden);
    engine = jasmine.createSpyObj('engine', ['setMultiPv', 'setDepth', 'analyze', 'stop', 'destroy', 'setRemoteEngine']);
    engine.analysis$ = of();
    TestBed.configureTestingModule({ providers: [TreeEngineService,
      { provide: TREE_ENGINE_SESSION, useValue: () => { created++; return new LiveEngineSession(() => engine); } },
      { provide: ExternalEngineService, useValue: { listEngines: () => of({ engines: [{ id: 'x', name: 'Eigene' }], backgroundEngineIds: [] }), analyse: () => null } }] });
    svc = TestBed.inject(TreeEngineService);
  });
  afterEach(() => localStorage.removeItem(ANALYSIS_PROVIDER_KEY));

  it('startet erst, wenn man sie sieht, folgt der Stellung und endet beim Ausschalten', () => {
    svc.show(START_FEN, false);
    expect(created).toBe(0);
    svc.show(START_FEN, true);
    svc.show(AFTER_E4, true);
    expect(created).toBe(1);
    expect(analyzed()).toEqual([START_FEN, AFTER_E4]);
    svc.release();
    expect(engine.destroy).toHaveBeenCalled();
    expect(svc.session()).toBeNull();
  });

  it('hält an, solange sie verdeckt ist, und rechnet danach nur die Stellung, die jetzt gilt', () => {
    svc.show(START_FEN, true);
    svc.show(START_FEN, false);
    svc.show(AFTER_E4, false);
    expect(analyzed()).toEqual([START_FEN]);
    svc.show(AFTER_E4, true);
    expect(analyzed()).toEqual([START_FEN, AFTER_E4]);
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(svc.session()!.paused()).toBeTrue();
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(svc.session()!.paused()).toBeFalse();
  });

  it('nimmt die am Analysebrett gewählte externe Engine', () => {
    localStorage.setItem(ANALYSIS_PROVIDER_KEY, 'x');
    svc.show(START_FEN, true);
    expect(svc.session()!.engineName()).toBe('Eigene');
  });
});
