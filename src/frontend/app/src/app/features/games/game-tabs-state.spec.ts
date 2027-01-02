import { GameTabsState } from './game-tabs-state';

describe('GameTabsState', () => {
  beforeEach(() => localStorage.removeItem('rookhub_game_tab'));
  afterEach(() => localStorage.removeItem('rookhub_game_tab'));

  it('anfangs „Züge“, der gewählte Reiter wird je Gerät gemerkt, Unbekanntes zählt nicht', () => {
    const t = new GameTabsState();
    expect([t.active(), t.movesShown()]).toEqual(['moves', true]);
    t.select('review');
    expect([t.active(), t.movesShown()]).toEqual(['review', false]);
    expect(new GameTabsState().active()).toBe('review');
    localStorage.setItem('rookhub_game_tab', 'comment');
    expect(new GameTabsState().active()).toBe('moves');
  });
});
