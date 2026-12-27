import { Chess } from 'chess.js';
import { Observable, firstValueFrom } from 'rxjs';
import { TablebaseResult } from '../analysis/tablebase.service';
import { QueenRookTables, queenRookValue } from './endgame-queen-rook';
import { distanceToMate } from './endgame-tables';

/** Ausgang bei bestem Spiel aus Sicht einer Seite: gewonnen, remis, verloren. */
export type Outcome = 1 | 0 | -1;

export interface JudgedMove {
  from: string; to: string; san: string;
  /** Ausgang für die ziehende Seite nach diesem Zug. */
  outcome: Outcome;
  /** So viele Züge der Gewinnerseite fehlen danach noch bis zum Matt; `null` = remis oder unbekannt. */
  mate: number | null;
  /** Halbzüge bis zum nächsten Schlagen oder Matt bei bestem Spiel, auf einen genau; fehlt, wenn die Quelle es nicht sagt. */
  dtz?: number | null;
  /** Vom trickreichen Bot wegen der vielen falschen Antworten gewählt, nicht als bester Zug. */
  tricky?: true;
}

/** Urteil über eine Stellung aus Sicht der Seite am Zug. */
export interface Verdict { outcome: Outcome; mate: number | null; moves: JudgedMove[]; }

/** So viele Züge prüft der trickreiche Bot über die API voraus: das Limit je Besucher liegt bei 60 Anfragen in der Minute. */
export const TRICK_CANDIDATES = 2;

/** Kennt den theoretischen Wert jeder Stellung einer Übung: Tabelle im Browser oder Endspiel-Datenbank. */
export interface EndgameOracle {
  judge(fen: string): Promise<Verdict>;
  /** So viele eigene Züge darf der trickreiche Bot vorausprüfen (je eine Anfrage); Vorgabe {@link TRICK_CANDIDATES}. */
  readonly candidates?: number;
}

/** Die Quelle antwortet gerade nicht; die Übung wartet und fragt später noch einmal. */
export class OracleUnavailable extends Error {
  constructor(readonly rateLimited: boolean) { super(rateLimited ? 'rate limited' : 'unavailable'); }
}

const index = (square: string) => square.charCodeAt(0) - 97 + (Number(square[1]) - 1) * 8;

/** Dame gegen Turm samt dem, was nach dem Schlagen übrig bleibt. */
export class TableOracle implements EndgameOracle {
  /** Kostet nur Rechenzeit, keine Anfrage. */
  readonly candidates = 12;
  constructor(readonly tables: QueenRookTables) {}

  judge(fen: string): Promise<Verdict> { return Promise.resolve(this.now(fen)); }

  now(fen: string): Verdict {
    const chess = new Chess(fen);
    const moves = chess.moves({ verbose: true }).map((m): JudgedMove => {
      chess.move(m);
      const after = this.value(chess);
      chess.undo();
      return { from: m.from, to: m.to, san: m.san, outcome: -after.outcome as Outcome, mate: after.mate };
    });
    return { ...this.value(chess), moves };
  }

  private value(chess: Chess): { outcome: Outcome; mate: number | null } {
    const at = (type: 'k' | 'q' | 'r', color: 'w' | 'b') => { const [s] = chess.findPiece({ type, color }); return s ? index(s) : -1; };
    const side = chess.turn(), wk = at('k', 'w'), bk = at('k', 'b'), queen = at('q', 'w'), rook = at('r', 'b');
    if (queen >= 0 && rook >= 0) return queenRookValue(this.tables.qr, { wk, bk, queen, rook }, side) ?? { outcome: 0, mate: null };
    const winner = queen >= 0 ? 'w' : 'b';
    let mate: number | null = null;
    if (queen >= 0) mate = distanceToMate(this.tables.q, { wk, bk, pieces: [queen] }, side);
    else if (rook >= 0) mate = distanceToMate(this.tables.r, { wk: bk, bk: wk, pieces: [rook] }, side === 'b' ? 'w' : 'b');
    return { outcome: mate === null ? 0 : side === winner ? 1 : -1, mate };
  }
}

const outcomeOf = (category: string | null): Outcome => category === 'win' ? 1 : category === 'loss' ? -1 : 0;
/** Halbzüge bis zum Matt → Züge der Gewinnerseite. */
const matesIn = (dtm: number | null): number | null => dtm === null ? null : Math.ceil(Math.abs(dtm) / 2);

/**
 * Endspiele mit fünf Steinen über `GET /api/tablebase` (gedrosselt und zwischengespeichert, docs/api/endspiel-datenbank.md).
 * Gefragt wird ohne den Zähler der 50-Züge-Regel, damit derselbe Zugverlauf dieselbe Antwort trifft; Gewinne, die länger als
 * 50 Züge ohne Schlagen brauchen, meldet Lichess auch so als Remis („cursed“).
 */
export class TablebaseOracle implements EndgameOracle {
  constructor(private readonly service: { lookup(fen: string): Observable<TablebaseResult>; forget(fen: string): void }) {}

  async judge(fen: string): Promise<Verdict> {
    const key = [...fen.split(' ').slice(0, 4), '0', '1'].join(' ');
    const r = await firstValueFrom(this.service.lookup(key));
    if (r.status !== 'ok' || !r.category || r.category === 'unknown') {
      this.service.forget(key);
      throw new OracleUnavailable(r.status === 'rateLimited');
    }
    const outcome = outcomeOf(r.category);
    return {
      outcome, mate: outcome ? matesIn(r.dtm) : null,
      moves: r.moves.map(m => {
        const o = outcomeOf(m.category);
        return { from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), san: m.san, outcome: o, mate: o ? matesIn(m.dtm) : null, dtz: m.dtz };
      }),
    };
  }
}
