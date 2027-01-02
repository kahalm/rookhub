import { TestBed } from '@angular/core/testing';
import { Observable, Subject, of } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { ViewStateService } from '../../core/view-state.service';
import { BoardViewService } from './board-view.service';

describe('BoardViewService', () => {
  const LOCAL = 'rookhub_board_view';
  let server: unknown, get: () => Observable<unknown>, saved: unknown[], ok: boolean, isLoggedIn: boolean;

  function create(): BoardViewService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: AuthService, useValue: { isLoggedIn } }, { provide: ViewStateService, useValue: {
      get: (key: string) => { expect(key).toBe('board.view'); return get(); },
      save: (_: string, state: unknown) => { saved.push(state); if (ok) server = state; return of(ok); },
    } }] });
    return TestBed.inject(BoardViewService);
  }

  beforeEach(() => { localStorage.removeItem(LOCAL); server = null; saved = []; ok = true; isLoggedIn = true; get = () => of(server); });
  afterEach(() => localStorage.removeItem(LOCAL));

  it('speichert nur den eigenen Teil: Handy und fremde Bereiche am Konto bleiben', () => {
    const view = create();
    server = { ownGames: { phone: { split: true } }, spaeter: { pc: { x: 1 } } };
    view.set('ownGames', { evals: true });
    expect(saved).toEqual([{ ownGames: { phone: { split: true }, pc: { evals: true } }, spaeter: { pc: { x: 1 } } }]);
    expect(view.settings('ownGames')).toEqual({ evals: true });
  });

  it('der Serverstand gewinnt beim Laden, auch „nichts gespeichert“; ohne Antwort bleibt die lokale Kopie', () => {
    localStorage.setItem(LOCAL, JSON.stringify({ ownGames: { pc: { tab: 'review' } } }));
    get = () => of(undefined);
    let view = create();
    view.load().subscribe();
    expect(view.settings('ownGames')).toEqual({ tab: 'review' });
    get = () => of(null);
    view = create();
    view.load().subscribe();
    expect(view.settings('ownGames')).toEqual({});
  });

  it('was während des Ladens geändert wurde, wird nicht überschrieben', () => {
    const late = new Subject<unknown>();
    const view = create();
    get = () => late;
    view.load().subscribe();
    view.set('ownGames', { split: true });
    late.next({ ownGames: { pc: { split: false } } });
    expect(view.settings('ownGames')).toEqual({ split: true });
  });

  it('ist der Server nicht erreichbar, wird nichts überschrieben und das gemeldet', () => {
    get = () => of(undefined);
    const view = create();
    view.set('ownGames', { size: 500 });
    expect(saved).toEqual([]);
    expect(view.notSaved()).toBeTrue();
    get = () => of(null);
    view.set('ownGames', { size: undefined });
    expect([view.notSaved(), view.settings('ownGames')]).toEqual([false, {}]);
  });

  it('ohne Konto bleiben die Einstellungen auf dem Gerät, der Server wird nicht gefragt', () => {
    isLoggedIn = false;
    get = () => { throw new Error('Anfrage ohne Konto'); };
    const view = create();
    let done = false;
    view.load().subscribe(() => done = true);
    view.set('otherGames', { split: true });
    expect([done, saved.length, view.notSaved(), view.deviceOnly]).toEqual([true, 0, false, true]);
    expect(create().settings('otherGames')).toEqual({ split: true });
  });

  it('Unbrauchbares aus dem Speicher bleibt außen vor', () => {
    localStorage.setItem(LOCAL, JSON.stringify({ ownGames: { pc: { evals: 'ja', size: -3, split: true, tab: 7 } } }));
    expect(create().settings('ownGames')).toEqual({ split: true });
  });
});
