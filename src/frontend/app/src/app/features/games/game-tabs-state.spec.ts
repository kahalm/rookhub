import { GameTabsState } from './game-tabs-state';

describe('GameTabsState', () => {
  beforeEach(() => localStorage.removeItem('rookhub_game_tab'));
  afterEach(() => localStorage.removeItem('rookhub_game_tab'));

  it('ab 190 px unter die Kommentarzeile, zurück erst unter 150 px', () => {
    const t = new GameTabsState();
    const seen = [189, 190, 160, 150, 149, 189].map(room => { t.place(room); return t.below(); });
    expect(seen).toEqual([false, true, true, true, false, false]);
  });

  it('anfangs „Züge“; unten der gemerkte Reiter, sonst „Nachschlagen“; zurück nach rechts zeigt wieder die Zugliste', () => {
    const t = new GameTabsState();
    expect([t.active(), t.movesShown()]).toEqual(['moves', true]);
    t.place(300);
    expect(t.tabs()).toEqual(['review', 'lookup']);
    expect(t.active()).toBe('lookup');
    t.select('review');
    t.place(0);
    expect([t.active(), t.movesShown()]).toEqual(['moves', true]);
    t.place(300);
    expect(t.active()).toBe('review');
    expect(new GameTabsState().active()).withContext('je Gerät gemerkt').toBe('review');
  });
});
