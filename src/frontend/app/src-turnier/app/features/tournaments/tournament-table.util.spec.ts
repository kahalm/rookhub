import { chessTitle, localScore, sortTableData, toDisplayPairings, PLAYER_COLUMNS } from './tournament-table.util';

describe('tournament-table.util', () => {
  describe('chessTitle (t-title-col)', () => {
    it('laesst nur echte Titel durch', () => {
      for (const t of ['GM', 'IM', 'FM', 'CM', 'WGM', 'WIM', 'WFM', 'WCM']) expect(chessTitle(t)).toBe(t);
      expect(chessTitle(' gm ')).toBe('GM');
      for (const t of ['Z56', 'Z41', 'N', '', null, undefined]) expect(chessTitle(t)).toBeNull();
    });

    it('sortiert nach dem gezeigten Titel — Fremdwerte wie „ohne Titel"', () => {
      const rows = [{ title: 'Z56' }, { title: 'GM' }, { title: null }, { title: 'IM' }];
      expect(sortTableData(rows, { active: 'title', direction: 'desc' }).map(r => r.title).slice(0, 2)).toEqual(['IM', 'GM']);
    });
  });

  describe('sortTableData', () => {
    it('gibt die Daten unverändert zurück ohne aktive Sortierung', () => {
      const data = [{ snr: 2 }, { snr: 1 }];
      expect(sortTableData(data, { active: '', direction: '' })).toBe(data);
      expect(sortTableData(data, { active: 'snr', direction: '' })).toBe(data);
    });

    it('sortiert numerisch aufsteigend/absteigend', () => {
      const data = [{ snr: 3 }, { snr: 1 }, { snr: 2 }];
      expect(sortTableData(data, { active: 'snr', direction: 'asc' }).map(x => x.snr)).toEqual([1, 2, 3]);
      expect(sortTableData(data, { active: 'snr', direction: 'desc' }).map(x => x.snr)).toEqual([3, 2, 1]);
    });

    it('sortiert Strings via localeCompare', () => {
      const data = [{ name: 'Müller' }, { name: 'Bauer' }, { name: 'Zander' }];
      expect(sortTableData(data, { active: 'name', direction: 'asc' }).map(x => x.name)).toEqual(['Bauer', 'Müller', 'Zander']);
    });

    it('mappt die Sort-Keys team→teamName und board→boardNumber', () => {
      const players = [{ teamName: 'B', boardNumber: 2 }, { teamName: 'A', boardNumber: 1 }];
      expect(sortTableData(players, { active: 'team', direction: 'asc' })[0].teamName).toBe('A');
      expect(sortTableData(players, { active: 'board', direction: 'desc' })[0].boardNumber).toBe(2);
    });

    it('verändert das Eingabe-Array nicht (Kopie)', () => {
      const data = [{ snr: 2 }, { snr: 1 }];
      sortTableData(data, { active: 'snr', direction: 'asc' });
      expect(data.map(x => x.snr)).toEqual([2, 1]);
    });
  });

  describe('toDisplayPairings', () => {
    it('erkennt Team-Paarungen (homeTeam) und formatiert den Score', () => {
      const raw = [{ id: 1, roundNumber: 1, matchNumber: 1, homeTeam: 'A', awayTeam: 'B', homeScore: 3, awayScore: 1 }];
      const { pairings, hasTeamPairings } = toDisplayPairings(raw);
      expect(hasTeamPairings).toBeTrue();
      expect(pairings[0]).toEqual({ board: 1, white: 'A', black: 'B', result: '3 : 1' });
    });

    it('lässt den Team-Score leer wenn homeScore null ist', () => {
      const raw = [{ id: 2, roundNumber: 1, matchNumber: 2, homeTeam: 'A', awayTeam: 'B', homeScore: null, awayScore: null }];
      expect(toDisplayPairings(raw).pairings[0].result).toBe('');
    });

    it('erkennt Einzel-Paarungen (boardNumber)', () => {
      const raw = [{ id: 3, roundNumber: 1, boardNumber: 1, white: 'P1', black: 'P2', result: '1-0' }];
      const { pairings, hasTeamPairings } = toDisplayPairings(raw);
      expect(hasTeamPairings).toBeFalse();
      expect(pairings[0]).toEqual({ board: 1, white: 'P1', black: 'P2', result: '1-0' });
    });

    it('leere Antwort → keine Team-Paarungen, leere Liste', () => {
      expect(toDisplayPairings([])).toEqual({ pairings: [], hasTeamPairings: false });
    });
  });

  it('Spaltendefinitionen sind stabil', () => {
    expect(PLAYER_COLUMNS).toContain('fav');
    expect(PLAYER_COLUMNS[0]).toBe('fav');
  });

  it('sortiert die Vereinsspalte nach dem GEZEIGTEN Verein, auch dem uebernommenen', () => {
    const rows = [
      { name: 'B', teamName: null, club: 'ŠK Zagreb' },
      { name: 'A', teamName: 'ASK Salzburg', club: null },
      { name: 'C', teamName: null, club: null },
    ];
    const sorted = sortTableData(rows, { active: 'team', direction: 'asc' });
    expect(sorted.map(r => r.name)).toEqual(['C', 'A', 'B']);
  });

  // UI-Sweep 2026-11-10 (d10-t-ergebnis-dezimalpunkt): Mannschaftsergebnis im Zahlenformat der App-Sprache.
  describe('localScore (d10-t-ergebnis-dezimalpunkt)', () => {
    it('setzt in de, hr und hu das Komma als Dezimalzeichen', () => {
      expect(localScore('1.5 : 6.5', 'de')).toBe('1,5 : 6,5');
      expect(localScore('2.5', 'hr')).toBe('2,5');
      expect(localScore('10.5 : 5.5', 'hu')).toBe('10,5 : 5,5');
      expect(localScore(3.5, 'de')).toBe('3,5');
    });

    it('Einzelergebnis mit Halbgeviertstrich', () => {
      expect(['1-0', '0-1', '½-½'].map(r => localScore(r, 'de'))).toEqual(['1–0', '0–1', '½–½']);
      expect(localScore('*', 'de')).toBe('*');
    });

    it('laesst en und ganze Ergebnisse unveraendert', () => {
      expect(localScore('1.5 : 6.5', 'en')).toBe('1.5 : 6.5');
      expect(localScore('4 : 4', 'de')).toBe('4 : 4');
      expect(localScore('1 - 0', 'de')).toBe('1 - 0');
      expect(localScore(null, 'de')).toBe('');
    });
  });
});
