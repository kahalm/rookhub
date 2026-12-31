import { GAMES_LIST_VIEW_KEY, gamesListQuery, rememberGamesListView } from './games-list-view';

describe('games-list-view', () => {
  beforeEach(() => sessionStorage.removeItem(GAMES_LIST_VIEW_KEY));
  afterEach(() => sessionStorage.removeItem(GAMES_LIST_VIEW_KEY));

  it('without a remembered view the way back is the plain list', () => expect(gamesListQuery()).toEqual({}));

  it('brings back tab and „only mine“; the defaults leave no parameter', () => {
    rememberGamesListView('online', true);
    expect(gamesListQuery()).toEqual({ kind: 'online', mine: 1 });
    rememberGamesListView('all', false);
    expect(gamesListQuery()).toEqual({});
  });

  it('ignores values it does not know', () => {
    sessionStorage.setItem(GAMES_LIST_VIEW_KEY, '{"kind":"bogus","mine":"x"}');
    expect(gamesListQuery()).toEqual({});
  });
});
