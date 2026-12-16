import { OwnYearReview, YearReview } from './year-review.models';

/** Erfundene Daten für die Specs. */
export function sampleReview(over: Partial<YearReview> = {}): YearReview {
  return {
    year: 2026, name: 'Magda Muster', running: true, from: '2026-01-01', through: '2026-06-30',
    time: { totalSeconds: 40000, puzzleSeconds: 20000, courseSeconds: 10000, woodpeckerSeconds: 0, chessableSeconds: 4000, blitzSeconds: 0, rapidSeconds: 0, classicalSeconds: 0, lessonSeconds: 0, rctSeconds: 0, offlineSeconds: 6000,
      chessableOwn: false, offlineOwn: true, chessableMoves: 0, chessableMovesOwn: false },
    days: [{ date: '2026-03-01', level: 1 }, { date: '2026-03-02', level: 5 }],
    streak: { days: 2, from: '2026-03-01', to: '2026-03-02', own: false },
    solved: { total: 120, months: [0, 0, 100, 20, 0, 0, 0, 0, 0, 0, 0, 0], accuracy: 71.6 },
    hourMinutes: Array.from({ length: 24 }, (_, i) => i === 20 ? 90 : 0),
    ratings: [{ source: 'fide', current: 1812, peak: 1830, peakDate: '2026-02-01', points: [{ date: '2026-01-01', value: 1830 }, { date: '2026-04-01', value: 1812 }] }],
    courses: [{ name: 'Endspiele', seconds: 9000 }],
    games: { chessCom: 40, lichess: null, league: 3, tournament: 4 },
    bestWin: { opponent: 'Beispiel, Bert', opponentTitle: 'FM', opponentRating: 2301, ownRating: 1812, ownWhite: false, date: '2026-05-01', event: 'Open',
      fen: '6k1/5ppp/8/8/8/8/5PPP/3r2K1 w - - 0 31', lastMove: 'd8d1', moves: 30 },
    ...over,
  };
}

export function emptyReview(): YearReview {
  const r = sampleReview({ days: [], streak: null, solved: { total: 0, months: Array(12).fill(0), accuracy: null }, hourMinutes: Array(24).fill(0),
    ratings: [], courses: [], games: { chessCom: null, lichess: null, league: 0, tournament: 0 }, bestWin: null });
  return { ...r, time: { ...r.time, totalSeconds: 0, puzzleSeconds: 0, courseSeconds: 0, chessableSeconds: 0, offlineSeconds: 0, offlineOwn: false } };
}

export function sampleOwn(over: Partial<OwnYearReview> = {}): OwnYearReview {
  return {
    review: sampleReview(), shareToken: null, firstYear: 2024, externalPending: false, externalFailed: [], externalMissing: [],
    settings: { extraOfflineMinutes: null, chessableMinutes: null, chessableMoves: null, chessableStreakFrom: null, chessableStreakTo: null,
      bestWinGameId: null, bestWinTitle: null, hideOpponent: false },
    ...over,
  };
}
