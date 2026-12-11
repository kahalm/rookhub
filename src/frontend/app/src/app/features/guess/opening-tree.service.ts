import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { GameAnalysis } from '../analysis/game-analysis.service';
import { LibraryGamePage } from './library.service';

/** Ein Zug, der aus der angesehenen Stellung heraus gespielt wird, und wie oft. */
export interface OpeningMove {
  san: string;
  games: number;
}

export interface OpeningTree {
  /** Die Halbzüge bis hierhin, normalisiert („e4 e5 Nf3"). */
  line: string;
  onlyPlayable: boolean;
  /** Wie viele Partien diese Stellung überhaupt erreichen. */
  total: number;
  moves: OpeningMove[];
  /** Stellungsschlüssel, wenn nach einer FEN gefragt wurde (1.136.0). */
  fen?: string | null;
  /** FEN-Abfrage im Rohbestand: Partien, die der Stellungsindex noch nicht erfasst hat. */
  indexPending?: number;
}

/** „Gibt es Partien zum Raten in dieser Stellung?" (1.136.0) — beide Quellen. */
export interface GuessPositionCount {
  fen: string;
  /** Sofort spielbar (freigegeben, fertig gerechnet). */
  playable: number;
  /** Im Rohbestand (ersten 30 Halbzüge), anforderbar. */
  library: number;
}

/**
 * Der Eröffnungsbaum der Punktepartie. Zwei Quellen, dieselbe Form: die schon gerechneten
 * Partien (sofort spielbar) oder der ganze Rohbestand (von dort wird angefordert).
 */
@Injectable({ providedIn: 'root' })
export class OpeningTreeService {
  private http = inject(HttpClient);

  /** Fortsetzungen nach einer Zugfolge — oder, mit <c>fen</c>, aus einer Stellung (Zugumstellungen eingeschlossen). */
  branch(line: string, onlyPlayable: boolean, fen?: string | null): Observable<OpeningTree> {
    const params: Record<string, string | boolean> = fen ? { fen, onlyPlayable } : { line, onlyPlayable };
    return this.http.get<OpeningTree>('/api/guess-tree', { params });
  }

  /** Wie viele Partien beider Quellen durch die Stellung gehen (Sprung vom Analysebrett). */
  count(fen: string): Observable<GuessPositionCount> {
    return this.http.get<GuessPositionCount>('/api/guess-tree/count', { params: { fen } });
  }

  /** Die spielbaren Partien zu dieser Stellung. */
  playable(line: string, fen?: string | null): Observable<GameAnalysis[]> {
    return this.http.get<GameAnalysis[]>('/api/game-analyses/public', { params: fen ? { fen } : { line } });
  }

  /**
   * Der Rohbestand zu dieser Stellung — die Zeilen tragen „anfordern" bzw. „spielen".
   *
   * <p><c>byPosition</c> sagt dem Server, dass es um eine STELLUNG geht: dann zählt er nur
   * Partien mit Eröffnungszeile, wie der Baum. Ein leeres <c>line</c> allein genügt dafür nicht,
   * das wird serverseitig zu <c>null</c> und wäre von der Namenssuche nicht zu unterscheiden.</p>
   */
  library(line: string, page: number, pageSize: number, fen?: string | null): Observable<LibraryGamePage> {
    const params: Record<string, string | number | boolean> = { page, pageSize, byPosition: true };
    if (fen) params['fen'] = fen; else params['line'] = line;
    return this.http.get<LibraryGamePage>('/api/library-games', { params });
  }
}
