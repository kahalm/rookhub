import {
  takeFromPool, takeNearestFromPool, autoFasttrackThresholds, fasttrackSteps, buildBatchThemes,
  chainRatingAt, firstRunRatingAt, buildChainWindows, CHAIN_T1_INDEX, CHAIN_T2_INDEX, ENDLESS_CHAIN_BLOCK,
  FIRST_RUN_ANCHOR1_INDEX, FIRST_RUN_ANCHOR2_INDEX, FIRST_RUN_ANCHOR1_RATING, CHAIN_FLAT_STEP, chainPhaseAt,
  timedRatingAt, clampTimeLimit, clampTimeIncrement, timedAllowance, timedLabel, incrementCredit, normalizeIncrementMode, TIMED_RATING_STEP, TIMED_MIN_SECONDS, TIMED_MAX_SECONDS, TIMED_DEFAULT_SECONDS,
} from './endless-prefetch.util';
import { PuzzleDto } from './puzzle.service';

function p(id: number, rating: number): PuzzleDto {
  return { id, lichessId: 'x' + id, fen: '', moves: '', rating };
}

describe('takeFromPool', () => {
  it('removes and returns a puzzle within the window', () => {
    const pool = [p(1, 800), p(2, 850), p(3, 900)];
    const got = takeFromPool(pool, 840, 880);
    expect(got?.id).toBe(2);
    expect(pool.map(x => x.id)).toEqual([1, 3]);   // entfernt
  });

  it('returns null when nothing fits the window', () => {
    const pool = [p(1, 800)];
    expect(takeFromPool(pool, 1000, 1100)).toBeNull();
    expect(pool.length).toBe(1);
  });
});

describe('takeNearestFromPool', () => {
  it('removes and returns the puzzle whose rating is closest to the center', () => {
    const pool = [p(1, 800), p(2, 1500), p(3, 1180)];
    const got = takeNearestFromPool(pool, 1200);
    expect(got?.id).toBe(3);                       // 1180 ist am nächsten an 1200
    expect(pool.map(x => x.id)).toEqual([1, 2]);   // entfernt
  });

  it('returns null for an empty pool', () => {
    expect(takeNearestFromPool([], 1200)).toBeNull();
  });
});

describe('autoFasttrackThresholds', () => {
  it('uses startElo+400/+800 defaults without mistake history', () => {
    expect(autoFasttrackThresholds({ startElo: 700 }, [])).toEqual({ first: 1100, second: 1500 });
  });

  it('T1 = Ø erster Fehler, T2 = Ø Max-Rating der letzten 5 Runs', () => {
    const hist = [
      { mistakeAtRatings: [1300], maxRating: 1700 },
      { mistakeAtRatings: [1300], maxRating: 1700 },
    ];
    expect(autoFasttrackThresholds({ startElo: 700 }, hist)).toEqual({ first: 1300, second: 1700 });
  });

  it('never drops below the startElo+400/+800 floor', () => {
    const hist = [{ mistakeAtRatings: [800, 900] }];   // unter Defaults
    expect(autoFasttrackThresholds({ startElo: 700 }, hist)).toEqual({ first: 1100, second: 1500 });
  });
});

describe('fasttrackSteps', () => {
  it('derives per-phase steps from thresholds (min 10)', () => {
    expect(fasttrackSteps(700, 1100, 1500)).toEqual({ phase1Step: 80, phase2Step: 80 });
    expect(fasttrackSteps(700, 720, 740)).toEqual({ phase1Step: 10, phase2Step: 10 });   // geklemmt auf 10
  });
});

describe('chainRatingAt (Gauntlet-Kurve)', () => {
  const start = 700, t1 = 1100, t2 = 1800;

  it('trifft die Anker: Start bei 0, T1 bei ~5, T2 bei ~20', () => {
    expect(chainRatingAt(0, start, t1, t2)).toBe(start);
    expect(chainRatingAt(CHAIN_T1_INDEX, start, t1, t2)).toBe(t1);
    expect(chainRatingAt(CHAIN_T2_INDEX, start, t1, t2)).toBe(t2);
  });

  it('steigt monoton und konkav (schnell, dann abflachend)', () => {
    let prev = -1;
    const deltas: number[] = [];
    for (let n = 0; n <= CHAIN_T2_INDEX; n++) {
      const r = chainRatingAt(n, start, t1, t2);
      expect(r).toBeGreaterThanOrEqual(prev);
      if (n > 0) deltas.push(r - prev);
      prev = r;
    }
    // früher Schritt (Puzzle 1) deutlich größer als später (Richtung T2) → konkav
    expect(deltas[0]).toBeGreaterThan(deltas[deltas.length - 1]);
  });

  it('drückt nach T2 nur noch leicht höher', () => {
    expect(chainRatingAt(CHAIN_T2_INDEX + 2, start, t1, t2)).toBeGreaterThan(t2);
    expect(chainRatingAt(CHAIN_T2_INDEX + 2, start, t1, t2)).toBeLessThan(t2 + 100);
  });
});

describe('firstRunRatingAt (steile Erst-Lauf-Kurve)', () => {
  it('trifft die Anker exakt: 2000 nach 15, 3000 nach 30 Puzzles', () => {
    expect(firstRunRatingAt(0, 700)).toBe(700);
    expect(firstRunRatingAt(FIRST_RUN_ANCHOR1_INDEX, 700)).toBe(2000);
    expect(firstRunRatingAt(FIRST_RUN_ANCHOR2_INDEX, 700)).toBe(3000);
  });

  it('steigt monoton und drückt nach dem 2. Anker nur noch leicht höher', () => {
    let prev = -1;
    for (let n = 0; n <= FIRST_RUN_ANCHOR2_INDEX; n++) {
      const r = firstRunRatingAt(n, 700);
      expect(r).toBeGreaterThanOrEqual(prev);
      prev = r;
    }
    expect(firstRunRatingAt(FIRST_RUN_ANCHOR2_INDEX + 2, 700)).toBeGreaterThan(3000);
    expect(firstRunRatingAt(FIRST_RUN_ANCHOR2_INDEX + 2, 700)).toBeLessThan(3100);
  });

  it('chainRatingAt(firstRun=true) nutzt die Erst-Lauf-Kurve statt der adaptiven', () => {
    expect(chainRatingAt(FIRST_RUN_ANCHOR1_INDEX, 700, 1100, 1800, true)).toBe(2000);
    expect(chainRatingAt(FIRST_RUN_ANCHOR2_INDEX, 700, 1100, 1800, true)).toBe(3000);
    // ohne firstRun bleibt die adaptive Kurve deutlich niedriger
    expect(chainRatingAt(FIRST_RUN_ANCHOR1_INDEX, 700, 1100, 1800, false)).toBeLessThan(2000);
  });

  it('buildChainWindows(firstRun=true) zentriert die Fenster auf der steilen Kurve', () => {
    const w = buildChainWindows(700, 1100, 1800, 4000, ENDLESS_CHAIN_BLOCK, 0, true);
    expect(w[FIRST_RUN_ANCHOR1_INDEX]).toEqual({ minRating: 1980, maxRating: 2020 }); // 2000 ±20
    expect(w[0]).toEqual({ minRating: 680, maxRating: 720 });                          // Start 700 ±20
  });
});

describe('buildBatchThemes', () => {
  it('kein Filter → themesAny undefined', () => {
    expect(buildBatchThemes(false, [], '')).toEqual({ themesAny: undefined });
    expect(buildBatchThemes(false, ['fork'], '   ')).toEqual({ themesAny: undefined });
  });

  it('manuelles Themenfeld ODER-verknüpft (getrimmt), wenn worstTags aus', () => {
    expect(buildBatchThemes(false, ['ignored'], '  fork pin ')).toEqual({ themesAny: 'fork pin' });
  });

  it('worstTags hat Vorrang vor dem manuellen Feld (join der worstThemes)', () => {
    expect(buildBatchThemes(true, ['pin', 'fork'], 'endgame')).toEqual({ themesAny: 'pin fork' });
  });

  it('worstTags aktiv aber keine worstThemes → fällt auf das manuelle Feld zurück', () => {
    expect(buildBatchThemes(true, [], 'endgame')).toEqual({ themesAny: 'endgame' });
  });
});

describe('buildChainWindows', () => {
  it('liefert einen Block zentrierter Fenster + respektiert startIndex und ratingMax', () => {
    const w = buildChainWindows(700, 1100, 1800, 3000);
    expect(w.length).toBe(ENDLESS_CHAIN_BLOCK);
    expect(w[0]).toEqual({ minRating: 680, maxRating: 720 });          // Start 700 ±20
    expect(w[CHAIN_T2_INDEX]).toEqual({ minRating: 1780, maxRating: 1820 }); // T2 1800 ±20

    const next = buildChainWindows(700, 1100, 1800, 3000, ENDLESS_CHAIN_BLOCK, ENDLESS_CHAIN_BLOCK);
    expect(next[0].minRating).toBeGreaterThan(w[w.length - 1].minRating);  // Folgeblock setzt höher an

    const capped = buildChainWindows(2950, 3200, 3500, 3000);
    expect(capped.every(x => x.minRating <= 3000)).toBeTrue();             // auf ratingMax geklemmt
  });
});

describe('chainPhaseAt (Phasenanzeige, Zerlegung A4)', () => {
  it('erster Lauf: Phasen an den Ankern 15/30, Schritt = Ø-Zuwachs der Phase', () => {
    expect(chainPhaseAt(0, 700, 0, 0, true)).toEqual({ phase: 1, step: Math.round((FIRST_RUN_ANCHOR1_RATING - 700) / FIRST_RUN_ANCHOR1_INDEX) });
    expect(chainPhaseAt(FIRST_RUN_ANCHOR1_INDEX, 700, 0, 0, true).phase).toBe(2);
    expect(chainPhaseAt(FIRST_RUN_ANCHOR2_INDEX, 700, 0, 0, true)).toEqual({ phase: 3, step: CHAIN_FLAT_STEP });
  });

  it('adaptiv: Grenzen bei CHAIN_T1_INDEX/CHAIN_T2_INDEX, Schritt = Anstieg der Kette', () => {
    const at = (i: number) => chainPhaseAt(i, 800, 1200, 1500, false);
    expect(at(CHAIN_T1_INDEX - 1).phase).toBe(1);
    expect(at(CHAIN_T1_INDEX).phase).toBe(2);
    expect(at(CHAIN_T2_INDEX)).toEqual({ phase: 3, step: chainRatingAt(CHAIN_T2_INDEX + 1, 800, 1200, 1500) - chainRatingAt(CHAIN_T2_INDEX, 800, 1200, 1500) });
  });
});

describe('Endlos auf Zeit: lineare Kette (1.049.0)', () => {
  it('steigt je Puzzle um den festen Schritt, unabhängig von T1/T2 und erstem Lauf', () => {
    expect(TIMED_RATING_STEP).toBe(40);
    expect([0, 1, 10, 29].map(n => timedRatingAt(n, 600))).toEqual([600, 640, 1000, 1760]);
    const w = buildChainWindows(600, 1100, 1500, 3000, 3, 0, true, true);
    const w2 = buildChainWindows(600, 2000, 2800, 3000, 3, 0, false, true);
    expect(w).toEqual(w2);
    expect(w.map(x => (x.minRating + x.maxRating) / 2)).toEqual([600, 640, 680]);
  });

  it('Verlängerung setzt die Kette am absoluten Index fort und klemmt an der Obergrenze', () => {
    const w = buildChainWindows(2800, 0, 0, 2900, 4, 1, false, true);
    expect(w.map(x => x.maxRating - 20)).toEqual([2840, 2880, 2900, 2900]);
  });

  it('klassische Fenster bleiben unverändert (timed = false)', () => {
    expect(buildChainWindows(700, 1100, 1500, 3000, 5, 0, false, false))
      .toEqual(buildChainWindows(700, 1100, 1500, 3000, 5, 0, false));
  });

  it('clampTimeLimit hält 1–30 min ein, Unsinn → Vorgabe', () => {
    expect(clampTimeLimit(10)).toBe(TIMED_MIN_SECONDS);
    expect(clampTimeLimit(99999)).toBe(TIMED_MAX_SECONDS);
    expect(clampTimeLimit(300)).toBe(300);
    expect(clampTimeLimit(undefined)).toBe(TIMED_DEFAULT_SECONDS);
    expect(clampTimeLimit(NaN)).toBe(TIMED_DEFAULT_SECONDS);
  });

  it('clampTimeIncrement: 0–60 s, fehlend → Vorgabe 5 bzw. übergebener Ersatz', () => {
    expect(clampTimeIncrement(undefined)).toBe(5);
    expect(clampTimeIncrement(null, 0)).toBe(0);
    expect(clampTimeIncrement(0)).toBe(0);
    expect(clampTimeIncrement(2.4)).toBe(2);
    expect(clampTimeIncrement(-1)).toBe(0);
    expect(clampTimeIncrement(600)).toBe(60);
    expect(clampTimeIncrement(NaN)).toBe(5);
  });

  it('timedAllowance: Zeitlimit + Gutschrift × gelöste Puzzles', () => {
    expect(timedAllowance(180, 5, 0)).toBe(180);
    expect(timedAllowance(180, 5, 4)).toBe(200);
    expect(timedAllowance(180, 0, 4)).toBe(180);
  });

  it('timedLabel: „3 min“ ohne, „3 min + 5 s“ mit Gutschrift', () => {
    expect(timedLabel(180, 0)).toEqual({ key: 'endless.timed.minutes', params: { n: 3, inc: 0 } });
    expect(timedLabel(180, undefined)).toEqual({ key: 'endless.timed.minutes', params: { n: 3, inc: 0 } });
    expect(timedLabel(300, 5)).toEqual({ key: 'endless.timed.minutesInc', params: { n: 5, inc: 5 } });
  });
});

describe('Bronstein-Delay (1.092.0)', () => {
  it('incrementCredit: Bonus fest, Bronstein = verbrauchte Zeit, höchstens die Gutschrift', () => {
    expect(incrementCredit(5, 'bonus', 2)).toBe(5);
    expect(incrementCredit(5, 'delay', 2)).toBe(2);
    expect(incrementCredit(5, 'delay', 2.9)).toBe(2);   // nie mehr zurück als verbraucht
    expect(incrementCredit(5, 'delay', 30)).toBe(5);
    expect(incrementCredit(0, 'delay', 30)).toBe(0);
    expect(incrementCredit(5, 'delay', -3)).toBe(0);
  });

  it('normalizeIncrementMode: unbekannt/fehlend = bonus, ohne Gutschrift immer bonus', () => {
    expect(normalizeIncrementMode('delay')).toBe('delay');
    expect(normalizeIncrementMode('x')).toBe('bonus');
    expect(normalizeIncrementMode(undefined)).toBe('bonus');
    expect(normalizeIncrementMode('delay', 0)).toBe('bonus');
  });

  it('timedLabel: „3 min, Bronstein 5 s“ nur mit Gutschrift', () => {
    expect(timedLabel(180, 5, 'delay').key).toBe('endless.timed.minutesDelay');
    expect(timedLabel(180, 5, 'bonus').key).toBe('endless.timed.minutesInc');
    expect(timedLabel(180, 0, 'delay').key).toBe('endless.timed.minutes');
  });
});
