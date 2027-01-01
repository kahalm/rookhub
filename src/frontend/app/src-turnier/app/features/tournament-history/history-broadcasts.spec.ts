import { broadcastLivePath, broadcastScore, mergeBroadcasts, nameTokens } from './history-broadcasts';
import { PlayerBroadcast, PlayerHistoryEntry } from './tournament-history.model';

function entry(over: Partial<PlayerHistoryEntry> = {}): PlayerHistoryEntry {
  return {
    chessResultsId: '1549254', name: 'London Chess Classic 2026 Swiss', endDate: '2026-12-06', rank: null, playerCount: null,
    rounds: 9, points: 3, performanceRating: null, ratingChange: null, ratingBefore: null, hasResult: true, cardFetched: true,
    speed: 'standard', gamesPlayed: 4, ...over,
  };
}

function bc(over: Partial<PlayerBroadcast> = {}): PlayerBroadcast {
  return {
    tourId: 'qfkdt8mn', tourName: 'FIDE World Chess Championship 2026', roundId: 'b0ACq4LF', roundName: 'Game 6',
    startDate: '2026-11-24', endDate: '2026-12-11', live: true, roundOngoing: true, points: 3, gamesPlayed: 5, rank: 1,
    playerCount: 2, rating: 2782, chessResultsIds: [], url: 'https://lichess.org/broadcast/-/qfkdt8mn', ...over,
  };
}

describe('Lichess-Übertragungen im Turnierverlauf (1.068.0)', () => {
  it('WM nur bei Lichess → eigene Zeile', () => {
    const r = mergeBroadcasts([entry()], [bc()]);
    expect(r.extra.map(b => b.tourId)).toEqual(['qfkdt8mn']);
    expect(r.linked).toEqual({});
  });

  it('chess-results-Nummer im Steckbrief → Live-Link an der chess-results-Zeile, keine Doppelzeile', () => {
    const b = bc({ tourId: '2E2GEqyC', tourName: 'Swiss', chessResultsIds: ['1549254'] });
    const r = mergeBroadcasts([entry()], [b]);
    expect(r.linked['1549254']).toBe(b);
    expect(r.extra).toEqual([]);
  });

  it('ohne Nummer: gleicher Zeitraum + ähnlicher Name gelten als dasselbe Turnier', () => {
    const b = bc({ tourId: '2E2GEqyC', tourName: 'London Chess Classic 2026: Swiss', startDate: '2026-11-28', endDate: '2026-12-06' });
    expect(mergeBroadcasts([entry()], [b]).linked['1549254']).toBe(b);
    // anderer Zeitraum → nicht dasselbe
    expect(mergeBroadcasts([entry({ endDate: '2025-12-06' })], [b]).extra.length).toBe(1);
    // nur die Jahreszahl gemeinsam → nicht dasselbe
    expect(mergeBroadcasts([entry({ name: 'Tiroler Meisterschaft 2026' })], [b]).extra.length).toBe(1);
  });

  it('die Nummer geht vor dem Namen, gleich in welcher Reihenfolge die Übertragungen kommen', () => {
    const london = { startDate: '2026-11-28', endDate: '2026-12-06' };
    const byName = bc({ tourId: 'name', tourName: 'London Chess Classic 2026: Swiss', ...london });
    const byId = bc({ tourId: 'nummer', tourName: 'London Swiss', chessResultsIds: ['1549254'], ...london });
    for (const list of [[byName, byId], [byId, byName]]) {
      const r = mergeBroadcasts([entry()], list);
      expect(r.linked['1549254']).toBe(byId);
      expect(r.extra).toEqual([byName]);
    }
  });

  it('nennt die Übertragung eine andere Nummer, entscheidet der Name nicht', () => {
    const b = bc({ tourName: 'London Chess Classic 2026: Swiss', startDate: '2026-11-28', endDate: '2026-12-06', chessResultsIds: ['999'] });
    const r = mergeBroadcasts([entry()], [b]);
    expect(r.linked).toEqual({});
    expect(r.extra).toEqual([b]);
  });

  it('nicht eindeutig (zwei passende Einträge bzw. zwei passende Übertragungen): keine Zuordnung', () => {
    const b = bc({ tourName: 'London Chess Classic 2026', startDate: '2026-11-28', endDate: '2026-12-06' });
    const blitz = entry({ chessResultsId: '2', name: 'London Chess Classic 2026 Blitz', speed: 'blitz' });
    expect(mergeBroadcasts([entry(), blitz], [b]).extra).toEqual([b]);
    const second = { ...b, tourId: 'zwei' };
    const r = mergeBroadcasts([entry()], [b, second]);
    expect(r.linked).toEqual({});
    expect(r.extra.length).toBe(2);
  });

  it('laufende zuerst, dann neueste', () => {
    const r = mergeBroadcasts([], [bc({ tourId: 'a', live: false, startDate: '2026-01-01' }), bc({ tourId: 'b', live: false, startDate: '2026-06-01' }), bc({ tourId: 'c' })]);
    expect(r.extra.map(b => b.tourId)).toEqual(['c', 'b', 'a']);
  });

  it('Live-Pfad, Punkte aus Partien, Namenswörter', () => {
    expect(broadcastLivePath(bc())).toBe('/live/lichess/b0ACq4LF');
    expect(broadcastLivePath(bc({ roundId: null }))).toBeNull();
    expect(broadcastLivePath(bc({ roundId: '../x' }))).toBeNull();
    expect(broadcastScore(bc())).toBe('3/5');
    expect(broadcastScore(bc({ gamesPlayed: null, points: 2.5 }))).toBe('2.5');
    expect(broadcastScore(bc({ gamesPlayed: 5, points: 2.5 }), 'de')).toBe('2,5/5');
    expect(broadcastScore(bc({ points: null }))).toBeNull();
    expect(nameTokens('Schach Open Graz 2026')).toEqual(['graz', '2026']);
    expect(nameTokens('Österreichische Meisterschaft')).toEqual(['osterreichische', 'meisterschaft']);
  });
});
