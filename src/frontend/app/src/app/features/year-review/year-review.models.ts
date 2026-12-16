/** Antworten von `/api/year-review` (DTOs/Social/YearReviewDtos.cs). Tage sind ISO-Daten ohne Uhrzeit. */
export type RatingSource = 'fide' | 'chesscom' | 'lichess';

export interface YearReview {
  year: number;
  name: string;
  /** Läuft das Jahr noch? */
  running: boolean;
  /** Erster Tag, von dem RookHub etwas weiß, und letzter gezählter Tag. */
  from: string;
  through: string;
  time: YearReviewTime;
  /** Nur Tage mit Training, Stufe 1 (unter 30 min) bis 5 (über 3,5 h). */
  days: { date: string; level: number }[];
  streak: { days: number; from: string; to: string; own: boolean } | null;
  solved: { total: number; months: number[]; accuracy: number | null };
  /** Minuten je Tagesstunde, Ortszeit. */
  hourMinutes: number[];
  ratings: YearReviewRating[];
  courses: { name: string; seconds: number }[];
  games: { chessCom: number | null; lichess: number | null; league: number; tournament: number };
  bestWin: YearReviewWin | null;
}

export interface YearReviewTime {
  totalSeconds: number;
  puzzleSeconds: number;
  courseSeconds: number;
  woodpeckerSeconds: number;
  chessableSeconds: number;
  blitzSeconds: number;
  rapidSeconds: number;
  classicalSeconds: number;
  lessonSeconds: number;
  rctSeconds: number;
  offlineSeconds: number;
  chessableOwn: boolean;
  offlineOwn: boolean;
  chessableMoves: number;
  chessableMovesOwn: boolean;
}

export interface YearReviewRating {
  source: RatingSource;
  current: number;
  peak: number;
  peakDate: string;
  points: { date: string; value: number }[];
}

export interface YearReviewWin {
  /** `null` = der Nutzer hat den Namen abgeschaltet. */
  opponent: string | null;
  opponentTitle: string | null;
  opponentRating: number | null;
  ownRating: number | null;
  ownWhite: boolean;
  date: string | null;
  event: string | null;
  fen: string;
  lastMove: string | null;
  moves: number;
}

export interface YearReviewSettings {
  extraOfflineMinutes: number | null;
  chessableMinutes: number | null;
  chessableMoves: number | null;
  chessableStreakFrom: string | null;
  chessableStreakTo: string | null;
  bestWinGameId: number | null;
  bestWinTitle: string | null;
  hideOpponent: boolean;
}

export interface OwnYearReview {
  review: YearReview;
  settings: YearReviewSettings;
  shareToken: string | null;
  firstYear: number;
  externalPending: boolean;
  externalFailed: RatingSource[];
  externalMissing: RatingSource[];
}

export interface YearReviewWinOption {
  id: number;
  opponent: string;
  opponentTitle: string | null;
  opponentRating: number | null;
  date: string | null;
  event: string | null;
}
