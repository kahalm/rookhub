import { Chess } from 'chess.js';
import { whiteToMove } from '../../shared/chess/fen-side';
import { EbookGame } from './ebook.service';

/**
 * Reine Helfer des Bretts neben dem Buch ({@link EbookBoardComponent}) — ohne Angular, ohne Zustand
 * (herausgezogen aus der Komponente, 1.010.1).
 */

/** Partie im Modus „Partie“ (0.831.0): Kopf, Hauptlinie und die Stellung nach jedem Halbzug (Index 0 = Ausgangsstellung:
 *  Grundstellung bzw. bei einem Fragment ab Zug N die `startFen`, 1.112.0). */
export interface EbookGameLine {
  game: EbookGame;
  sans: string[];
  fens: string[];
}

/** UI-Sweep 2026-11-10 (d10-rk-ebook-partiekopf-pgn-rohwerte): PGN-Ergebnis zum Anzeigen (wie game-replay), „*“ ohne Anzeige. */
export function ebookResultLabel(r: string | null | undefined): string {
  if (!r || r === '*') return '';
  return r === '1/2-1/2' ? '½–½' : r.replace('-', '–');
}

/** Hauptlinie nachspielen; ab einem unspielbaren Zug wird abgeschnitten (kaputte Quelle soll den Leser nicht sprengen).
 *  Fragment ab Zug N (1.112.0): ab der `startFen`; ist sie unlesbar, gibt es keine Züge (nur die Grundstellung wäre falsch). */
export function replayGame(game: EbookGame): EbookGameLine {
  let chess: Chess;
  try { chess = game.startFen ? new Chess(game.startFen) : new Chess(); }
  catch { return { game, sans: [], fens: [new Chess().fen()] }; }
  const sans: string[] = [];
  const fens = [chess.fen()];
  for (const san of game.moves) {
    try { sans.push(chess.move(san).san); fens.push(chess.fen()); } catch { break; }
  }
  return { game, sans, fens };
}

/** Eine Zeile der Zugliste: Zugnummer, Weiß, Schwarz — je mit dem Halbzug, auf den ein Klick springt. Beginnt die Partie
 *  mit Schwarz am Zug (Fragment „43… Kf7“, 1.112.0), bleibt Weiß in der ersten Zeile leer. */
export interface EbookGameRow {
  no: number;
  white?: { san: string; ply: number };
  black?: { san: string; ply: number };
}

/** Zugliste einer Partie als eine Zeile je Vollzug, Nummern ab der Ausgangsstellung (`fens[0]`, Fragment ab Zug N). */
export function gameRows(line: Pick<EbookGameLine, 'sans' | 'fens'> | null | undefined): EbookGameRow[] {
  const sans = line?.sans ?? [];
  if (sans.length === 0) return [];
  const start = line!.fens[0];
  let no = Number(start.split(' ')[5]) || 1;
  const rows: EbookGameRow[] = [];
  let i = 0;
  if (!whiteToMove(start)) { rows.push({ no, black: { san: sans[0], ply: 1 } }); i = 1; no++; }
  for (; i < sans.length; i += 2, no++) {
    rows.push({ no, white: { san: sans[i], ply: i + 1 }, ...(i + 1 < sans.length ? { black: { san: sans[i + 1], ply: i + 2 } } : {}) });
  }
  return rows;
}

function pgnHeader(name: string, value: string): string {
  return `[${name} "${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
}

/** Buchpartie als PGN (fürs Analysebrett, 1.112.0): Kopf aus der Partie (sonst Buchtitel als Turnier), bei einem Fragment
 *  ab Zug N `[SetUp "1"]` + `[FEN …]`, Züge mit Nummern ab dort („43... Kf7“). */
export function ebookGamePgn(line: EbookGameLine, bookTitle: string): string {
  const g = line.game;
  const result = g.result && /^(1-0|0-1|1\/2-1\/2)$/.test(g.result) ? g.result : '*';
  const heads = [
    pgnHeader('Event', g.event?.trim() || bookTitle.trim() || '?'),
    pgnHeader('Date', g.date?.trim() || '????.??.??'),
    pgnHeader('White', g.white?.trim() || '?'),
    pgnHeader('Black', g.black?.trim() || '?'),
    pgnHeader('Result', result),
  ];
  if (g.startFen) heads.push(pgnHeader('SetUp', '1'), pgnHeader('FEN', line.fens[0]));
  const moves = gameRows(line).map(r => r.white
    ? `${r.no}. ${r.white.san}${r.black ? ` ${r.black.san}` : ''}`
    : `${r.no}... ${r.black!.san}`);
  return `${heads.join('\n')}\n\n${[...moves, result].join(' ')}\n`;
}

/** Zugnummern ab einer Stellung vor eine SAN-Folge setzen („17… Txh2+ 18. Kxh2“). */
export function numberedSans(fen: string, sans: readonly string[]): string {
  if (sans.length === 0) return '';
  const parts = fen.split(' ');
  let n = Number(parts[5]) || 1;
  let white = whiteToMove(fen);
  const out: string[] = [];
  sans.forEach((san, i) => {
    if (white) out.push(`${n}. ${san}`);
    else { out.push(i === 0 ? `${n}… ${san}` : san); n++; }
    white = !white;
  });
  return out.join(' ');
}

/** Weiß-Sicht in Centipawns; Matt in n = ±(10000 − n). Ohne Bewertung (Partieende): Matt/Patt aus der Stellung. */
export function scoreCp(score: { cp?: number; mate?: number } | undefined, fen: string): number {
  if (score?.mate != null) return score.mate > 0 ? 10000 - score.mate : -10000 - score.mate;
  if (score?.cp != null) return score.cp;
  try {
    const c = new Chess(fen);
    if (c.isCheckmate()) return c.turn() === 'w' ? -10000 : 10000;
  } catch { /* unten */ }
  return 0;   // Patt, Remis, unbekannt
}

/** Gleiches Ergebnis aus Sicht des Ziehenden (Vergleich `reference`, eigener Zug `mine`). */
export function sameResult(reference: number, mine: number): boolean {
  if (mine >= reference - 50) return true;
  if (Math.abs(reference) <= 80 && mine >= -80) return true;   // Remis bleibt Remis
  if (reference >= 300 && mine >= 300) return true;            // Gewinn bleibt Gewinn
  return false;
}
