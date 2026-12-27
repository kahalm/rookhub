import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { PrepApiService } from '../../prep/prep-api.service';
import type { TreeGame, TreeGames } from '../../prep/prep.models';
import type { PlayerSource } from '../tree-popularity.service';
import { TreePlayerGamesService } from './tree-player-games.service';

const game = (key: string, over: Partial<TreeGame> = {}): TreeGame => ({ key, date: '2025.03.01', event: 'Testliga', vs: 'Beispiel, Robin', vs_elo: '2100',
  color: 's', score: 1, opening: null, result: '0-1', online: false, partial: false, ply: 1, pgn: '1. e4 *', ...over });
const page = (keys: string[], total: number, over: Partial<TreeGames> = {}): TreeGames => ({ total, skip: 0, games: keys.map(k => game(k)), ...over });
const from = (sans: string[], over = {}): PlayerSource =>
  ({ player: { id: 7, name: 'Muster, Kim', allYears: false, role: 'opponent', ...over }, mine: 'w', sans });

describe('TreePlayerGamesService', () => {
  let api: jasmine.Spy, svc: TreePlayerGamesService, navigate: jasmine.Spy, back: jasmine.Spy, state: unknown;
  beforeEach(() => {
    api = jasmine.createSpy('treeGames$').and.returnValue(of(page(['a', 'b'], 3)));
    navigate = jasmine.createSpy('navigate');
    back = jasmine.createSpy('back');
    state = null;
    TestBed.configureTestingModule({ providers: [
      TreePlayerGamesService,
      { provide: PrepApiService, useValue: { treeGames$: api } },
      { provide: Router, useValue: { navigate } }, { provide: ActivatedRoute, useValue: {} },
      { provide: Location, useValue: { getState: () => state, back } },
    ] });
    svc = TestBed.inject(TreePlayerGamesService);
  });
  const keys = () => svc.games().map(g => g.key);

  it('fragt mit seiner Farbe, der Zugfolge und dem Zeitraum, je Auswahl einmal', () => {
    svc.load(from(['e4']));
    svc.load(from(['e4']));
    expect(api).toHaveBeenCalledTimes(1);
    const [id, options, color, line, filter, skip, take] = api.calls.mostRecent().args;
    expect([id, options.years, color, line, filter.source, skip, take]).toEqual([7, 10, 's', ['e4'], 'both', 0, 20]);
    svc.load(from(['e4'], { role: 'model' }));
    expect(api.calls.mostRecent().args[2]).toBe('w');
    svc.load(from(['e4'], { role: 'model', allYears: true }));
    expect(api).toHaveBeenCalledTimes(3);
  });

  it('verwirft die späte Antwort einer verlassenen Stellung', () => {
    const slow = new Subject<TreeGames>();
    api.and.returnValues(slow, of(page(['neu'], 1)));
    svc.load(from(['e4']));
    expect(svc.loading()).toBeTrue();
    svc.load(from(['e4', 'e5']));
    slow.next(page(['alt'], 9));
    expect(keys()).toEqual(['neu']);
    expect(svc.total()).toBe(1);
  });

  it('hängt die nächste Seite ohne Dopplung an und bricht sie bei neuer Stellung ab', () => {
    svc.load(from(['e4']));
    expect(svc.remaining()).toBe(1);
    api.and.returnValue(of(page(['b', 'c'], 3)));
    svc.more();
    expect(api.calls.mostRecent().args[5]).toBe(2);
    expect(keys()).toEqual(['a', 'b', 'c']);
    expect(svc.remaining()).toBe(0);
    svc.more();
    expect(api).withContext('nichts mehr zu holen').toHaveBeenCalledTimes(2);

    api.and.returnValue(of(page(['x'], 5)));
    svc.load(from(['d4']));
    const late = new Subject<TreeGames>();
    api.and.returnValue(late);
    svc.more();
    api.and.returnValue(of(page(['y'], 1)));
    svc.load(from(['c4']));
    late.next(page(['z'], 5));
    expect(keys()).toEqual(['y']);
    expect(svc.loadingMore()).toBeFalse();
  });

  it('kennt die Kürzung seiner Partien und vergisst sie mit der Stellung', () => {
    api.and.returnValue(of(page(['a'], 1, { limited: true, since: '2015.10.11' })));
    svc.load(from(['e4']));
    expect([svc.limited(), svc.since()]).toEqual([true, '2015.10.11']);
    api.and.returnValue(of(page(['a'], 1, { limited: false, since: null })));
    svc.load(from(['d4']));
    expect([svc.limited(), svc.since()]).toEqual([false, null]);
  });

  it('blättert Partien eines verborgenen Kontos ohne Dopplung, öffnen lassen sie sich auch per Schlüssel nicht', () => {
    const hidden = (key: string) => game(key, { date: '2024', vs: '', event: '', vs_elo: '', online: true, pgn: null });
    api.and.returnValue(of({ total: 3, skip: 0, games: [hidden('h1'), hidden('h2')] }));
    svc.load(from(['e4']));
    api.and.returnValue(of({ total: 3, skip: 2, games: [hidden('h2'), hidden('h3')] }));
    svc.more();
    expect(keys()).toEqual(['h1', 'h2', 'h3']);
    svc.onParams(convertToParamMap({ games: '1', game: 'h2' }));
    expect(svc.game()).toBeNull();
    svc.findGame();
    expect(navigate.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ queryParams: { game: null } }));
  });

  it('scheitert eine weitere Seite, bleibt die Liste; eine leere beendet sie', () => {
    svc.load(from(['e4']));
    api.and.returnValue(throwError(() => new Error('weg')));
    svc.more();
    expect(svc.moreFailed()).toBeTrue();
    expect(keys()).toEqual(['a', 'b']);
    api.and.returnValue(of(page([], 3)));
    svc.more();
    expect(svc.moreFailed()).toBeFalse();
    expect(svc.remaining()).toBe(0);
  });

  it('scheitert die erste Seite, fragt „Erneut versuchen“ dieselbe Stellung', () => {
    api.and.returnValue(throwError(() => new Error('weg')));
    svc.load(from(['e4']));
    expect(svc.error()).not.toBeNull();
    expect(svc.loaded()).toBeFalse();
    api.and.returnValue(of(page(['a'], 1)));
    svc.retry();
    expect(svc.error()).toBeNull();
    expect(api.calls.mostRecent().args[3]).toEqual(['e4']);
    expect(keys()).toEqual(['a']);
  });

  it('offen ist nur eine Partie der Liste, die man nachspielen kann', () => {
    api.and.returnValue(of({ total: 2, skip: 0, games: [game('a'), game('teil', { partial: true, pgn: null })] }));
    svc.load(from(['e4']));
    const params = (p: Record<string, string>) => svc.onParams(convertToParamMap(p));
    params({ games: '1', game: 'a' });
    expect(svc.game()?.key).toBe('a');
    params({ games: '1', game: 'teil' });
    expect(svc.game()).toBeNull();
    params({ game: 'a' });
    expect(svc.game()).toBeNull();
  });

  it('blättert zu der Partie aus der Adresse, gibt es sie nicht, bleibt die Liste', () => {
    const open = (key: string) => svc.onParams(convertToParamMap({ games: '1', game: key }));
    svc.load(from(['e4']));
    open('a');
    expect(svc.gameMissing()).toBeFalse();
    open('c');
    expect(svc.gameMissing()).toBeTrue();
    api.and.returnValue(of(page(['c'], 3)));
    svc.findGame();
    expect(svc.game()?.key).toBe('c');
    expect(navigate).not.toHaveBeenCalled();
    open('weg');
    svc.findGame();
    expect(navigate.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ queryParams: { game: null } }));

    svc.load(from(['d4']));
    api.and.returnValue(throwError(() => new Error('weg')));
    svc.findGame();
    navigate.calls.reset();
    svc.findGame();
    expect(navigate).withContext('Fehler beim Blättern').toHaveBeenCalledTimes(1);
  });

  it('schließt über den Verlauf nur, was diese Seite selbst geöffnet hat', () => {
    svc.openGame('a');
    expect(navigate.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ queryParams: { game: 'a' }, state: { treeGames: 'game' } }));
    state = { treeGames: 'game' };
    svc.closeGame();
    expect(back).toHaveBeenCalledTimes(1);
    state = { treeGames: 'list' };
    svc.closeGame();
    expect(back).toHaveBeenCalledTimes(1);
    expect(navigate.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ queryParams: { game: null }, replaceUrl: true }));
    state = null;
    svc.closeList();
    expect(navigate.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ queryParams: { games: null, game: null }, replaceUrl: true }));
  });
});
