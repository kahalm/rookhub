import { Chess } from 'chess.js';
import { EndgameOracle, JudgedMove, OracleUnavailable, TRICK_CANDIDATES, Verdict } from './endgame-oracle';

const steps = (a: string, b: string) => Math.max(Math.abs(a.charCodeAt(0) - b.charCodeAt(0)), Math.abs(Number(a[1]) - Number(b[1])));
const toEdge = (s: string) => Math.min(s.charCodeAt(0) - 97, 104 - s.charCodeAt(0), Number(s[1]) - 1, 8 - Number(s[1]));

/** Kleiner ist besser: wie nah der eigene König am gegnerischen steht und wie nah der am Rand. Schlagen beendet den Druck. */
function pressure(chess: Chess, move: JudgedMove): number {
  const side = chess.turn();
  const seen = new Set(chess.history({ verbose: true }).map(m => m.after.split(' ').slice(0, 2).join(' ')));
  const played = chess.move({ from: move.from, to: move.to });
  const own = chess.findPiece({ type: 'k', color: side })[0], other = chess.findPiece({ type: 'k', color: side === 'w' ? 'b' : 'w' })[0];
  const value = steps(own, other) * 2 + toEdge(other) - (chess.inCheck() ? 1 : 0) + (played.captured ? 20 : 0)
    + (seen.has(chess.fen().split(' ').slice(0, 2).join(' ')) ? 6 : 0);
  chess.undo();
  return value;
}

/** So nah stehen König und Turm des Verteidigers beisammen. */
function apart(chess: Chess, move: JudgedMove): number {
  const side = chess.turn();
  chess.move({ from: move.from, to: move.to });
  const king = chess.findPiece({ type: 'k', color: side })[0], [rook] = chess.findPiece({ type: 'r', color: side });
  chess.undo();
  return rook ? steps(king, rook) : 9;
}

/** Stärke des Bots in Remis-Endspielen. */
export type BotStrength = 'easy' | 'medium' | 'strong';
export const BOT_STRENGTHS: readonly BotStrength[] = ['easy', 'medium', 'strong'];

/**
 * Wie leicht der Verteidiger danebengreift: Anteil der falschen Züge (ohne plumpes Einstellen) an allen legalen mal diesen Faktor. Je enger die Stellung,
 * desto eher passiert es, wie beim Menschen; in einer Stellung ohne falsche Züge nie.
 */
const SLIP: Readonly<Record<BotStrength, number>> = { easy: 0.8, medium: 0.4, strong: 0.15 };
/** So oft zieht der Bot mit der Mehrfigur irgendeinen Remiszug statt den mit dem meisten Druck. */
const AIMLESS: Readonly<Record<BotStrength, number>> = { easy: 0.6, medium: 0.25, strong: 0 };

/** Kann der Gegner nach diesem Zug sofort etwas schlagen? */
function hangs(chess: Chess, move: JudgedMove): boolean {
  chess.move({ from: move.from, to: move.to });
  const loses = chess.moves({ verbose: true }).some(m => m.captured);
  chess.undo();
  return loses;
}

const VALUE: Readonly<Record<string, number>> = { q: 9, r: 5, b: 3, n: 3 };
/** Hat die Seite am Zug das stärkere Material? */
function ahead(chess: Chess): boolean {
  const side = chess.turn();
  return chess.board().flat().reduce((sum, p) => sum + (p ? (VALUE[p.type] ?? 0) * (p.color === side ? 1 : -1) : 0), 0) > 0;
}

/** Fehlbarer Bot in einer Remisstellung: Er verteidigt mit Patzern oder drückt mal mehr, mal weniger. Sonst zieht er wie {@link chooseDuelMove}. */
export function chooseHumanMove(chess: Chess, verdict: Verdict, strength: BotStrength, random: () => number = Math.random): JudgedMove | null {
  if (verdict.outcome !== 0) return chooseDuelMove(chess, verdict, random);
  if (ahead(chess)) {
    const keep = verdict.moves.filter(m => m.outcome === 0 && !m.san.includes('x'));
    return keep.length && random() < AIMLESS[strength] ? keep[Math.floor(random() * keep.length)] : chooseDuelMove(chess, verdict, random);
  }
  const wrong = verdict.moves.filter(m => m.outcome < 0 && !hangs(chess, m));
  if (!wrong.length || random() >= SLIP[strength] * wrong.length / verdict.moves.length) return chooseDuelMove(chess, verdict, random);
  // Der glaubwürdige Fehler ist der, der am spätesten verliert, nicht das Einstellen des Turms.
  return wrong.reduce((a, b) => (b.mate ?? 0) > (a.mate ?? 0) ? b : a);
}

/** Endet die Partie mit diesem Zug sofort remis (dritte Wiederholung, 50 Züge, Patt, Material)? Die Quelle kennt den Verlauf nicht. */
export function drawsAtOnce(chess: Chess, move: JudgedMove): boolean {
  chess.move({ from: move.from, to: move.to });
  const drawn = chess.isDraw() && !chess.isCheckmate();
  chess.undo();
  return drawn;
}

/** In verlorener Stellung: ein Zug, der sofort remis macht. */
const savingDraw = (chess: Chess, verdict: Verdict): JudgedMove | null => verdict.moves.find(m => drawsAtOnce(chess, m)) ?? null;

/**
 * Zug des Bots nach dem theoretischen Wert: Er verschenkt nie etwas. Gewonnen = schnellstes Matt, verloren = sofortiges Remis, sonst längster Widerstand
 * (bei Gleichstand König und Turm beisammen), remis mit der Mehrfigur = Druck auf den König ohne Tausch, remis ohne sie = tauschen.
 */
export function chooseDuelMove(chess: Chess, verdict: Verdict, random: () => number = Math.random): JudgedMove | null {
  const top = Math.max(...verdict.moves.map(m => m.outcome));
  const keep = verdict.moves.filter(m => m.outcome === top);
  if (!keep.length) return null;
  const saved = top < 0 ? savingDraw(chess, verdict) : null;
  if (saved) return saved;
  const pressing = top === 0 && ahead(chess);
  const cost = (m: JudgedMove): number => {
    if (top === 1) return m.mate ?? 999;
    if (top === -1) return -(m.mate ?? 0) * 10 + apart(chess, m);
    return pressing ? pressure(chess, m) : m.san.includes('x') ? 0 : 1;
  };
  const costs = keep.map(cost), low = Math.min(...costs);
  const best = keep.filter((_, i) => costs[i] === low);
  return best[Math.floor(random() * best.length)];
}

/**
 * Trickreicher Bot: Unter den Zügen, die das Ergebnis halten, nimmt er den, nach dem der größte Anteil der gegnerischen Antworten
 * falsch ist (docs/frontend/endspieltrainer.md, „Was trickreich heißt“). Geprüft werden nur die besten Kandidaten nach
 * {@link chooseDuelMove}: mit der Mehrfigur die mit dem meisten Druck, in verlorener Stellung die, die mindestens halb so lange
 * halten wie der beste und nichts einstellen. Wer gewonnen steht, braucht keine Tricks. `tricky` trägt
 * der Zug nur, wenn er dafür vom besten Widerstand bzw. vom meisten Druck abweicht.
 */
export async function chooseTrickyMove(chess: Chess, verdict: Verdict, oracle: EndgameOracle, random: () => number = Math.random): Promise<JudgedMove | null> {
  const plain = () => chooseDuelMove(chess, verdict, random);
  if (verdict.outcome === 1 || (verdict.outcome === 0 && !ahead(chess))) return plain();
  if (verdict.outcome < 0 && savingDraw(chess, verdict)) return plain();
  const keep = verdict.moves.filter(m => m.outcome === verdict.outcome);
  let candidates: JudgedMove[], concedes: (m: JudgedMove) => boolean;
  if (verdict.outcome === 0) {
    const costs = new Map(keep.map(m => [m, pressure(chess, m)])), low = Math.min(...costs.values());
    candidates = keep.filter(m => !m.san.includes('x')).sort((a, b) => costs.get(a)! - costs.get(b)!);
    concedes = m => costs.get(m)! > low;
  } else {
    const longest = Math.max(...keep.map(m => m.mate ?? 0));
    candidates = keep.filter(m => (m.mate ?? 0) * 2 >= longest && !hangs(chess, m)).sort((a, b) => (b.mate ?? 0) - (a.mate ?? 0));
    concedes = m => (m.mate ?? 0) < longest;
  }
  let best: JudgedMove | null = null, most = 0;
  try {
    for (const move of candidates.slice(0, oracle.candidates ?? TRICK_CANDIDATES)) {
      chess.move({ from: move.from, to: move.to });
      const fen = chess.fen();
      chess.undo();
      const reply = await oracle.judge(fen);
      const share = reply.moves.filter(m => m.outcome < reply.outcome).length / (reply.moves.length || 1);
      if (share > most) { most = share; best = move; }
    }
  } catch (e) {
    if (!(e instanceof OracleUnavailable)) throw e;
    return plain();   // Datenbank bremst: ohne Tricks weiter, die nächste Frage meldet den Ausfall
  }
  if (!best) return plain();
  return concedes(best) ? { ...best, tricky: true } : best;
}
