import {
  RATING_OPEN, explorerSummary, isContiguous, rangeOfRatings, ratingRangeText, ratingUpper, ratingsFromRange,
} from './explorer-rating-range';
import { EXPLORER_RATINGS, ExplorerSettings, ExplorerSources } from './repertoire-explorer.service';

const LOCAL: readonly number[] = [1600, 1800, 2000, 2200, 2500];
const WITH_LOCAL: ExplorerSources = {
  online: true, local: true, localRatings: [...LOCAL], localSpeeds: ['blitz', 'rapid', 'classical', 'correspondence'],
};
const BASE: ExplorerSettings = {
  source: 'online', database: 'lichess', ratings: [1800, 2000], speeds: ['blitz', 'rapid'], thresholdPercent: 1,
};

describe('explorer-rating-range', () => {
  it('Obergrenze einer Stufe ist die nächste Lichess-Stufe, über 2500 offen', () => {
    expect(ratingUpper(0)).toBe(1000);
    expect(ratingUpper(1800)).toBe(2000);
    expect(ratingUpper(2200)).toBe(2500);
    expect(ratingUpper(2500)).toBe(RATING_OPEN);
  });

  it('von–bis → Stufen (von ≤ Stufe < bis), lokal nur die angebotenen', () => {
    expect(ratingsFromRange(1800, 2200, EXPLORER_RATINGS)).toEqual([1800, 2000]);
    expect(ratingsFromRange(0, 1400, EXPLORER_RATINGS)).toEqual([0, 1000, 1200]);
    expect(ratingsFromRange(2200, RATING_OPEN, EXPLORER_RATINGS)).toEqual([2200, 2500]);
    expect(ratingsFromRange(1400, 2000, LOCAL)).toEqual([1600, 1800]);
  });

  it('Stufen → von–bis, Hin- und Rückweg stimmen', () => {
    expect(rangeOfRatings([1800, 2000], EXPLORER_RATINGS)).toEqual({ from: 1800, to: 2200 });
    expect(rangeOfRatings([2500], LOCAL)).toEqual({ from: 2500, to: RATING_OPEN });
    expect(rangeOfRatings([], LOCAL)).toEqual({ from: 1600, to: RATING_OPEN });
    // eine lokal nicht angebotene Stufe zählt nicht
    expect(rangeOfRatings([1200, 1800], LOCAL)).toEqual({ from: 1800, to: 2000 });
    for (const sel of [[0], [1000, 1200, 1400], [2000, 2200, 2500]]) {
      const { from, to } = rangeOfRatings(sel, EXPLORER_RATINGS);
      expect(ratingsFromRange(from, to, EXPLORER_RATINGS)).toEqual(sel);
    }
  });

  it('erkennt lückenhafte alte Auswahl', () => {
    expect(isContiguous([1800, 2000], EXPLORER_RATINGS)).toBeTrue();
    expect(isContiguous([1600, 2200], EXPLORER_RATINGS)).toBeFalse();
    expect(isContiguous([1600, 1800, 2000, 2200, 2500], LOCAL)).toBeTrue();
  });

  it('Kurztext des Bereichs', () => {
    expect(ratingRangeText([1800, 2000], EXPLORER_RATINGS)).toBe('1800–2200');
    expect(ratingRangeText([2200, 2500], EXPLORER_RATINGS)).toBe('2200+');
    expect(ratingRangeText([0, 1000], EXPLORER_RATINGS)).toBe('<1200');
    expect(ratingRangeText([...EXPLORER_RATINGS], EXPLORER_RATINGS)).toBeNull();
    expect(ratingRangeText([...LOCAL], LOCAL)).toBeNull();
    expect(ratingRangeText([1800, 2000, 2200, 2500], LOCAL)).toBe('1800+');
    expect(ratingRangeText([2200, 1600], EXPLORER_RATINGS)).toBe('1600, 2200');
  });

  it('Zusammenfassung Lichess: Datenbank · Elo · Tempi · Grenzwert, Quelle nur mit Wahl', () => {
    const parts = explorerSummary(BASE, null, 'de');
    expect(parts.map(p => p.map(i => i.key))).toEqual([
      ['repertoire.holes.dbLichess'],
      ['repertoire.holes.summary.elo'],
      ['repertoire.holes.speed.blitz', 'repertoire.holes.speed.rapid'],
      ['repertoire.holes.summary.threshold'],
    ]);
    expect(parts[1][0].params).toEqual({ range: '1800–2200' });
    expect(parts[3][0].params!['value']).toBe('1 %');

    const local = explorerSummary({ ...BASE, source: 'local', ratings: [...LOCAL], speeds: [...WITH_LOCAL.localSpeeds] }, WITH_LOCAL, 'en');
    expect(local[0][0].key).toBe('repertoire.holes.sourceLocal');
    expect(local[2][0].key).toBe('repertoire.holes.summary.eloAll');
    expect(local[3][0].key).toBe('repertoire.holes.summary.allSpeeds');
    expect(local[4][0].params!['value']).toBe('1%');
  });

  it('Zusammenfassung Meister: feste Elo-Grenze statt Elo/Tempo', () => {
    const parts = explorerSummary({ ...BASE, source: 'local', database: 'masters', thresholdPercent: 0.5 }, WITH_LOCAL, 'en');
    expect(parts.map(p => p[0].key)).toEqual([
      'repertoire.holes.sourceLocal', 'repertoire.holes.dbMasters', 'repertoire.holes.summary.mastersElo',
      'repertoire.holes.summary.threshold',
    ]);
    expect(parts[3][0].params!['value']).toBe('0.5%');
  });
});
