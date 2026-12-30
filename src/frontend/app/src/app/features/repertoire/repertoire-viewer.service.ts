import { Injectable } from '@angular/core';
import { Move } from 'chess.js';
import { ParsedGame, ParsedGameWithSource, START_FEN, parseGameVariations, parsePgnTextWithSource } from '../../shared/pgn-viewer/pgn-parser';
import { PgnVariationMap } from '../../shared/pgn-viewer/pgn-variations';
import { parsePgnTextParallel } from '../../shared/pgn-viewer/pgn-parse-pool';
import { lineKeyFromSans } from './repertoire-line-key.util';
import { parseChessableColor, sideOfLastMove, TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { isInfoLineGame } from './repertoire-info-line.util';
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
  /** Start-FEN der Linie (für die Trainingsfarb-Erkennung). */
  startFen: string;
  /** Seite des letzten Halbzugs — Signal für die automatische Trainingsfarbe je Kapitel. */
  lastMoveSide: TrainColor | null;
  /** Trainingsfarbe aus dem Kopf `[ChessableColor]` (null/fehlend = kein verwertbarer Kopf) — geht {@link lastMoveSide} vor. */
  headerColor?: TrainColor | null;
}

const EMPTY_VARIATIONS: PgnVariationMap = {};

@Injectable()
export class RepertoireViewerService {
  games: ParsedGame[] = [];
  /** Originaltext je Spiel, parallel zu {@link games} — Varianten/Kommentare/Marker unverändert (Linien-Download). */
  rawGames: string[] = [];
  lines: RepertoireLine[] = [];
  selectedLineIndex = -1;
  currentMoveIndex = -1;

  get selectedGame(): ParsedGame | null {
    if (this.selectedLineIndex < 0) return null;
    const line = this.lines[this.selectedLineIndex];
    return this.games[line.gameIndex] ?? null;
  }

  get currentMoves(): Move[] {
    return this.selectedGame?.moves ?? [];
  }

  get currentComments(): { [moveIndex: number]: string } {
    return this.selectedGame?.comments ?? {};
  }

  /** Varianten der gewählten Linie als Baum (1.051.1) — einmal je Linie gelesen, aus ihrem Originaltext. */
  get currentVariations(): PgnVariationMap {
    const game = this.selectedGame;
    if (!game) return EMPTY_VARIATIONS;
    if (this.variationsCache?.game !== game) {
      const raw = this.rawGames[this.lines[this.selectedLineIndex].gameIndex] ?? '';
      let map: PgnVariationMap = EMPTY_VARIATIONS;
      try { map = parseGameVariations(raw, game); } catch { /* kaputte Variante: Hauptlinie bleibt */ }
      this.variationsCache = { game, map };
    }
    return this.variationsCache.map;
  }
  private variationsCache: { game: ParsedGame; map: PgnVariationMap } | null = null;

  /** Pfeile (`[%cal]`) der Stellung nach dem aktuellen Zug der gewählten Linie. */
  get currentShapes(): { from: string; to: string; brush?: string }[] {
    const shapes = this.selectedGame?.shapes?.[this.currentMoveIndex] ?? [];
    return shapes.filter(s => s.dest).map(s => ({ from: s.orig, to: s.dest!, brush: s.brush }));
  }

  get currentFen(): string {
    const game = this.selectedGame;
    if (!game) return START_FEN;
    if (this.currentMoveIndex < 0) return game.fens[0];
    return game.fens[this.currentMoveIndex + 1];
  }

  get lastMove(): [string, string] | undefined {
    const game = this.selectedGame;
    if (!game || this.currentMoveIndex < 0) return undefined;
    const move = game.moves[this.currentMoveIndex];
    return [move.from, move.to];
  }

  loadPgn(pgnText: string): void {
    // Varianten liest die Linienansicht erst für die gewählte Linie ({@link currentVariations}).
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
    this.games = parsed.map(p => p.game);
    this.rawGames = parsed.map(p => p.raw);
    this.lines = this.games.map((game, i) => this.buildLine(game, i, isInfoLineGame(this.rawGames[i])));
    this.selectedLineIndex = -1;
    this.currentMoveIndex = -1;
  }

  selectLine(index: number): void {
    if (index >= 0 && index < this.lines.length) {
      this.selectedLineIndex = index;
      this.currentMoveIndex = -1;
    }
  }

  deselectLine(): void {
    this.selectedLineIndex = -1;
    this.currentMoveIndex = -1;
  }

  goToStart(): void {
    this.currentMoveIndex = -1;
  }

  goBack(): void {
    if (this.currentMoveIndex >= 0) {
      this.currentMoveIndex--;
    }
  }

  goForward(): void {
    const game = this.selectedGame;
    if (game && this.currentMoveIndex < game.moves.length - 1) {
      this.currentMoveIndex++;
    }
  }

  goToEnd(): void {
    const game = this.selectedGame;
    if (game && game.moves.length > 0) {
      this.currentMoveIndex = game.moves.length - 1;
    }
  }

  goToMove(index: number): void {
    const game = this.selectedGame;
    if (game && index >= -1 && index < game.moves.length) {
      this.currentMoveIndex = index;
    }
  }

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
      startFen: game.fens[0],
      lastMoveSide: sideOfLastMove(game.fens[0], moves.length),
      headerColor: parseChessableColor(game.headers['ChessableColor']),
    };
  }
}
