import { BoardTabsState } from './board-tabs-state';

describe('BoardTabsState', () => {
  beforeEach(() => localStorage.removeItem('rookhub_game_tab'));
  afterEach(() => localStorage.removeItem('rookhub_game_tab'));

  it('anfangs „Züge“, der gewählte Reiter wird je Gerät gemerkt, Unbekanntes zählt nicht', () => {
    const t = new BoardTabsState(['moves', 'review', 'lookup'], 'rookhub_game_tab');
    expect([t.active(), t.movesShown()]).toEqual(['moves', true]);
    t.select('review');
    expect([t.active(), t.movesShown()]).toEqual(['review', false]);
    expect(new BoardTabsState(['moves', 'review', 'lookup'], 'rookhub_game_tab').active()).toBe('review');
    localStorage.setItem('rookhub_game_tab', 'comment');
    expect(new BoardTabsState(['moves', 'review', 'lookup'], 'rookhub_game_tab').active()).toBe('moves');
  });

  it('die Taste zählt nach dem Platz: 2 ist hier „Stellung“, dort „Auswertung“', () => {
    const board = new BoardTabsState(['moves', 'setup', 'lookup'], 'rookhub_game_tab'), game = new BoardTabsState(['moves', 'review'], 'rookhub_game_tab');
    expect([board.selectByKey('tabReview'), board.active()]).toEqual([true, 'setup']);
    expect([game.selectByKey('tabReview'), game.active()]).toEqual([true, 'review']);
    expect([game.selectByKey('tabLookup'), game.active()]).toEqual([false, 'review']);
  });

  it('gesperrt: „Züge“ statt der gemerkten Wahl, nicht wählbar; danach gilt sie wieder', () => {
    localStorage.setItem('rookhub_game_tab', 'lookup');
    const t = new BoardTabsState(['moves', 'lookup'], 'rookhub_game_tab');
    t.locked.set(['lookup']);
    expect([t.active(), t.selectByKey('tabLookup'), t.movesShown()]).toEqual(['moves', false, true]);
    t.select('lookup');
    t.locked.set([]);
    expect(t.active()).toBe('lookup');
  });
});
