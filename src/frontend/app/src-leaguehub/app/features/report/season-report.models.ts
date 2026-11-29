import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { localizeSan, localizeSanText } from '@rh/shared/chess/keyboard-move.util';
import { formatSanList } from '@rh/shared/chess/puzzle-move.util';

/** Saisonbericht einer eigenen Mannschaft (1.048.0) — Spiegel von `LeagueSeasonReport.Report` (API, camelCase). */
export interface ReportOption { tnr: number; name: string; season: string; level: number; teams: string[]; rounds: number; played: number; }
export interface ReportOptions { leagues: ReportOption[]; defaultTnr: number | null; defaultTeam: string | null; }

export interface Standing {
  rank: number; team: string; played: number; won: number; drawn: number; lost: number; matchPoints: number; boardPoints: number;
  own: boolean; provisional: boolean;
}

export type SummaryState = 'done' | 'requested' | 'running' | 'failed' | 'none';

export interface ReportBoard {
  number: number; ownPlayer: string | null; ownFide: string | null; ownElo: number | null; oppPlayer: string | null; oppFide: string | null;
  oppElo: number | null; ownWhite: boolean; ownScore: number | null; resultSource: 'official' | 'game' | 'none'; forfeit: boolean;
  clubGameId: number | null; link: 'ok' | 'found' | 'none'; summary: SummaryState | null; hasAnalysis: boolean; accuracy: number | null;
  pgn: string | null; plies: number;
}

export interface ReportMatch {
  round: number; date: string | null; opponent: string; home: boolean; ownPoints: number | null; oppPoints: number | null;
  provisional: boolean; boards: ReportBoard[];
}

export interface ColorScore { games: number; points: number; }
export interface PlayerGame { round: number; board: number; opponent: string | null; oppElo: number | null; white: boolean; score: number | null; clubGameId: number | null; }
export interface ReportPlayer {
  key: string; name: string; fide: string | null; elo: number | null; games: number; points: number; percent: number | null;
  avgOpp: number | null; performance: number | null; expected: number | null; diff: number | null; white: ColorScore; black: ColorScore;
  boards: number[]; accuracy: number | null; forfeits: number; list: PlayerGame[];
}

export type MomentKind = 'error' | 'missed' | 'save' | 'seized' | 'chosen';
export interface ReportMoment {
  key: string; kind: MomentKind; clubGameId: number; round: number; board: number; player: string; opponent: string | null;
  oppPlayer: string | null; ownWhite: boolean; ownScore: number | null; ply: number; fen: string; playedSan: string | null;
  bestSan: string | null; bestLine: string[]; refutation: string[]; evalBefore: string | null; evalAfter: string | null;
  winBefore: number | null; winAfter: number | null;
}

export interface TaskItem {
  key: string; clubGameId: number; round: number; board: number; opponent: string | null; ply: number; fen: string; playedSan: string;
  playedUci: string; bestSan: string | null; bestUci: string | null; bestLine: string[]; refutation: string[]; accepted: string[];
  class: 'mistake' | 'blunder' | 'miss'; evalBefore: string; evalAfter: string; loss: number;
}
export interface PlayerTasks { playerKey: string; player: string; items: TaskItem[]; }

export interface OpeningGame {
  clubGameId: number; round: number; board: number; player: string; oppPlayer: string | null; score: number | null;
  evalCp: number | null; evalMate: string | null; moves: string[]; eco?: string | null; variation?: string | null;
}
export interface ReportOpening {
  key: string; ownWhite: boolean; eco: string | null; name: string | null; line: string; games: number; points: number; worse: number;
  items: OpeningGame[];
}

export interface OutlookLine { moves: string; games: number; score: number; }
export interface OutlookCandidate {
  name: string; fide: string | null; elo: number | null; probability: number; profileGames: number | null;
  lines: OutlookLine[]; vsE4: OutlookLine[]; vsD4: OutlookLine[];
}
export interface OutlookBoard { board: number; oppWhite: boolean; candidates: OutlookCandidate[]; }
export interface OutlookFixture {
  round: number; date: string | null; opponent: string; home: boolean; oppRank: number | null; oppMatchPoints: number | null;
  boards: OutlookBoard[];
}

export interface ReportGap { kind: 'mismatch' | 'unlinked' | 'missing' | 'orphan'; round: number | null; board: number | null; clubGameId: number | null; text: string; }

export interface MomentText { key: string; title?: string | null; text?: string | null; maxim?: string | null; }
export interface TaskText { hint?: string | null; explanation?: string | null; maxim?: string | null; }
export interface PlayerText { text?: string | null; maxim?: string | null; }
export interface ReportDoc {
  model?: string | null; effort?: string | null; intro?: string | null; standings?: string | null; openings?: string | null;
  outlook?: string | null; closing?: string | null; players?: Record<string, PlayerText> | null; moments?: MomentText[] | null;
  tasks?: Record<string, TaskText> | null; updatedAt?: string | null;
}
export interface ReportTexts { internal: ReportDoc | null; public: ReportDoc | null; maxims: Record<string, string>; }

export interface SeasonReport {
  tnr: number; league: string; season: string; team: string; club: string; rounds: number; played: number; upTo: number | null;
  standings: Standing[]; standingsComplete: boolean; matches: ReportMatch[]; players: ReportPlayer[]; moments: ReportMoment[];
  tasks: PlayerTasks[]; openings: ReportOpening[]; outlook: OutlookFixture[]; gaps: ReportGap[]; texts: ReportTexts; generated: string;
}

export type Edition = 'internal' | 'public';

@Injectable({ providedIn: 'root' })
export class SeasonReportApiService {
  private readonly http = inject(HttpClient);

  options(): Promise<ReportOptions> {
    return firstValueFrom(this.http.get<ReportOptions>('/api/league/club/report/options'));
  }

  report(tnr: number, team: string | null, upTo: number | null): Promise<SeasonReport> {
    const params: Record<string, string> = { tnr: String(tnr) };
    if (team) params['team'] = team;
    if (upTo) params['upTo'] = String(upTo);
    return firstValueFrom(this.http.get<SeasonReport>('/api/league/club/report', { params }));
  }

  /** Admin: Texte einer Fassung hochladen (Rumpf = das Dokument). */
  saveTexts(tnr: number, team: string, edition: Edition, doc: unknown): Promise<ReportDoc> {
    return firstValueFrom(this.http.put<ReportDoc>('/api/league/club/report/texts', doc,
      { params: { tnr: String(tnr), team, edition } }));
  }

  deleteTexts(tnr: number, team: string, edition: Edition): Promise<void> {
    return firstValueFrom(this.http.delete<void>('/api/league/club/report/texts', { params: { tnr: String(tnr), team, edition } }));
  }
}

/** Halbzug (0 = erster Zug) → „12." bzw. „12…" vor dem Zug. */
export function moveLabel(ply: number): string {
  const n = Math.floor(ply / 2) + 1;
  return ply % 2 === 0 ? `${n}.` : `${n}…`;
}

/** Punkte deutsch: 1 → „1", 0.5 → „½", 2.5 → „2½". */
export function pts(v: number | null | undefined): string {
  if (v == null) return '–';
  const whole = Math.floor(v);
  const half = Math.abs(v - whole - 0.5) < 1e-9;
  return half ? (whole === 0 ? '½' : `${whole}½`) : String(whole);
}

/** Ergebnis aus eigener Sicht: 1 → „1–0" usw. (eigene Zahl zuerst). */
export function ownResult(score: number | null): string {
  if (score == null) return '–';
  return score === 1 ? '1–0' : score === 0 ? '0–1' : '½–½';
}

/** PGN der Partie für das Analysebrett (gekürzt auf das Nötige — die Adresse trägt es mit). */
export function analysisPath(pgn: string, clubGameId: number): string {
  return `analysis?blind=1&game=${encodeURIComponent(`/club-games/${clubGameId}`)}&pgn=${encodeURIComponent(pgn)}`;
}

/** Eine englische SAN-Linie ab der Stellung `fen` als deutscher Text mit Zugnummern („23. Sf5 Lxf5 24. exf5"). */
export function lineText(fen: string, moves: readonly string[], lang = 'de'): string {
  const f = fen.split(' ');
  const white = (f[1] ?? 'w') === 'w';
  const num = Math.max(1, parseInt(f[5] ?? '1', 10) || 1);
  return localizeSanText(formatSanList([...moves], white, num).replace(/(\d+)\.\.\./g, '$1…'), lang);
}

/** Ein Zug mit Zugnummer aus der Stellung davor („23…Txe4"). */
export function moveText(fen: string, san: string | null | undefined, lang = 'de'): string {
  if (!san) return '';
  const f = fen.split(' ');
  const num = Math.max(1, parseInt(f[5] ?? '1', 10) || 1);
  return `${num}${(f[1] ?? 'w') === 'w' ? '.' : '…'}${localizeSan(san, lang)}`;
}
