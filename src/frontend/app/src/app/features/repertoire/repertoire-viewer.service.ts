import { Injectable } from '@angular/core';
import { ParsedGame, ParsedGameWithSource, START_FEN, parsePgnTextWithSource } from '../../shared/pgn-viewer/pgn-parser';
import { pgnHeaderText } from '../../shared/pgn-viewer/pgn-header.util';
import { parsePgnTextParallel } from '../../shared/pgn-viewer/pgn-parse-pool';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import type { OwnMoves } from '../../shared/reading/own-moves';
import { ReadingLine, readingOf } from '../../shared/reading/reading.util';
import { lineKeyFromSans } from './repertoire-line-key.util';
import { parseChessableColor, sideOfLastMove, TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { isInfoLineGame } from './repertoire-info-line.util';
import { CourseNote, OwnNotes, splitNotes } from './take/own-notes';
import { ownMovesAt } from './take/own-at-line';
import { isOwnLine, isWrittenLine } from '../../shared/own-line-tag';
import { startNumbering } from './repertoire-move-format.util';

export interface RepertoireLine {
  gameIndex: number;
  summary: string;
  opening: string;
  white: string;
  black: string;
  result: string;
  moveCount: number;
  /** Chapter-Label (Chessable-Konvention: Black-Header) — für Gruppierung in der Lines-Ansicht. */
  chapter: string;
  /** Stabiler SR-Schlüssel (identisch zum Trainer) — für Pool-/Fälligkeits-Anzeige + Aktionen. */
  lineKey: string;
  /** Info-Linie (siehe {@link isInfoLineGame}): nur durchklicken, nicht trainieren. */
  isInfo?: boolean;
  /** Aus den Ergänzungen des Besitzers. */
  own?: boolean;
  /** Start-FEN der Linie (für die Trainingsfarb-Erkennung). */
  startFen: string;
  /** Seite des letzten Halbzugs — Signal für die automatische Trainingsfarbe je Kapitel. */
  lastMoveSide: TrainColor | null;
  /** Trainingsfarbe aus dem Kopf `[ChessableColor]` (null/fehlend = kein verwertbarer Kopf) — geht {@link lastMoveSide} vor. */
  headerColor?: TrainColor | null;
}

/** „Weiß vs Schwarz" der Kopfzeilen ohne Platzhalter (UI-Sweep 2026-10-11, r2-rg-rep-question). */
export function linePlayers(line: RepertoireLine): string {
  return [pgnHeaderText(line.white), pgnHeaderText(line.black)].filter(s => s).join(' vs ');
}

@Injectable()
export class RepertoireViewerService {
  games: ParsedGame[] = [];
  /** Originaltext je Spiel, parallel zu {@link games} — Varianten/Kommentare/Marker unverändert (Linien-Download). */
  rawGames: string[] = [];
  lines: RepertoireLine[] = [];
  selectedLineIndex = -1;
  /** Eigene Zeichen und Kommentare aus den Ergänzungen, und die davon an Zügen des Kurses. */
  private ownNotes: OwnNotes = new Map();
  courseNotes: readonly CourseNote[] = [];
  /** Platz in der gewählten Linie samt ihren Varianten. */
  readonly reading = new ReadingCursor();

  get selectedGame(): ParsedGame | null {
    if (this.selectedLineIndex < 0) return null;
    const line = this.lines[this.selectedLineIndex];
    return this.games[line.gameIndex] ?? null;
  }

  /** Halbzug der Hauptlinie; in einer Variante der Zug, von dem sie abzweigt. */
  get currentMoveIndex(): number {
    const trail = this.reading.trail();
    return trail.length ? this.reading.lines()[trail[0]].at : this.reading.index();
  }

  /** Stellung auf dem Brett. */
  get currentFen(): string { return this.selectedGame ? this.reading.position().fen : START_FEN; }

  loadPgn(pgnText: string): void {
    // Varianten liest die Linienansicht erst für die gewählte Linie ({@link selectLine}).
    this.loadParsed(parsePgnTextWithSource(pgnText));
  }

  /** Das GANZE Repertoire lesen (0.712.0) — seit 0.810.0 parallel in Web Workern (Rückfall: Portionen im Hauptthread).
   *  `stillWanted`: am Ende gefragt; bei `false` (inzwischen lädt etwas anderes) bleibt der Stand, Ergebnis `false`. */
  async loadPgnAsync(pgnText: string, onProgress?: (done: number, total: number) => void,
    stillWanted: () => boolean = () => true): Promise<boolean> {
    const parsed = await parsePgnTextParallel(pgnText, undefined, onProgress);
    if (!stillWanted()) return false;
    this.loadParsed(parsed);
    return true;
  }

  private loadParsed(parsed: ParsedGameWithSource[]): void {
    const { lines, notes, course } = splitNotes(parsed);
    this.ownNotes = notes;
    this.courseNotes = course;
    this.games = lines.map(p => p.game);
    this.rawGames = lines.map(p => p.raw);
    this.lines = this.games.map((game, i) => this.buildLine(game, i, isInfoLineGame(this.rawGames[i])));
    this.deselectLine();
  }

  /** Varianten werden erst hier gelesen, aus dem Originaltext der Linie. */
  selectLine(index: number): void {
    const line = this.lines[index];
    if (!line) return;
    this.selectedLineIndex = index;
    this.reading.load(this.baseOf(line));
  }

  /** Die Linie ohne eigene Züge und Notizen; in einer eigenen stünden die Notizen sonst doppelt da. */
  baseOf({ gameIndex }: RepertoireLine): readonly ReadingLine[] {
    const lines = readingOf(this.games[gameIndex], this.rawGames[gameIndex]);
    return isWrittenLine(this.games[gameIndex]) ? lines.map(l => ({ ...l, moves: l.moves.map(m => ({ ...m, comment: '' })) })) : lines;
  }

  /** Eigene Züge und Notizen, die bei dieser Linie zu zeigen sind. */
  ownOf({ gameIndex }: RepertoireLine): OwnMoves { return ownMovesAt(this.games, gameIndex, this.ownNotes); }

  deselectLine(): void {
    this.selectedLineIndex = -1;
    this.reading.load([]);
  }

  goToMove(index: number): void { this.reading.goTo(0, index); }

  private buildLine(game: ParsedGame, index: number, isInfo: boolean): RepertoireLine {
    const moves = game.moves;
    // Nummerierung ab der Startstellung des Abschnitts: eine Linie mit [FEN] (z. B. eine Übung aus einer Modellpartie)
    // zeigt „11. d3 Nf6 12. …" statt „1. d3 Nf6 2. …".
    const { side, fullMove } = startNumbering(game.fens[0]);
    const summaryMoves: string[] = [];
    let num = fullMove;
    let toMove = side;
    for (let i = 0; i < Math.min(moves.length, 8); i++) {
      if (toMove === 'w') summaryMoves.push(`${num}.`);
      else if (i === 0) summaryMoves.push(`${num}…`);
      summaryMoves.push(moves[i].san);
      if (toMove === 'b') num++;
      toMove = toMove === 'w' ? 'b' : 'w';
    }
    if (moves.length > 8) summaryMoves.push('...');

    return {
      gameIndex: index,
      summary: summaryMoves.join(' '),
      opening: game.headers['Opening'] || game.headers['ECO'] || '',
      white: game.headers['White'] || '?',
      black: game.headers['Black'] || '?',
      result: game.headers['Result'] || '*',
      moveCount: Math.ceil(moves.length / 2),
      chapter: (game.headers['Black'] || '').trim(),
      lineKey: lineKeyFromSans(moves.map(m => m.san)),
      isInfo,
      own: isOwnLine(game),
      startFen: game.fens[0],
      lastMoveSide: sideOfLastMove(game.fens[0], moves.length),
      headerColor: parseChessableColor(game.headers['ChessableColor']),
    };
  }
}
