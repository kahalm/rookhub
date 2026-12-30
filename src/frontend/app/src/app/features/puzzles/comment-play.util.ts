import type { PieceSymbol, Square } from 'chess.js';
import { tryLoadFen } from './puzzle-move.util';

/**
 * Kommentar-Züge spielen (ausgelagert aus `comment-variation.util`): SAN-Folge ab einer Stellung inkl. deutscher
 * Figurenbuchstaben, mehrdeutiger Züge und Nullzug. Die Regeln dazu stehen im Kopf von `comment-variation.util.ts`.
 */

/** Ein Zug-Schritt der aufgelösten Variante (Stellung nach dem Zug + Feldmarkierung); `threat` siehe
 *  `CommentSegment`. */
export interface VariationStep { san: string; fen: string; from: string; to: string; threat?: boolean; }

// Deutsche → englische Figurenbuchstaben (für übersetzte Kurse). K bleibt K.
const DE_PIECE: Record<string, string> = { D: 'Q', T: 'R', L: 'B', S: 'N' };

/** Übersetzt einen (evtl. deutschen) SAN-Zug in engl. SAN für chess.js. Englische Züge bleiben unverändert. */
function normalizeSan(san: string): string {
  let s = san.replace(/^0(?=-0)/, 'O').replace(/-0/g, '-O'); // 0-0(-0) → O-O(-O)
  const first = s[0];
  if (DE_PIECE[first]) s = DE_PIECE[first] + s.slice(1);
  return s.replace(/=([DTLS])/g, (_m, p: string) => '=' + DE_PIECE[p]);
}

/**
 * Die Start-FEN mit getauschter Zugseite (Nullzug): En-passant-Feld gelöscht, Vollzugzahl nach einem schwarzen
 * „Nullzug" um eins weiter. `undefined`, wenn chess.js die FEN ablehnt oder die ziehende Seite im Schach steht (dann
 * darf sie nicht „passen" — die Stellung danach hätte einen schlagbaren König).
 */
export function nullMoveFen(fen: string): string | undefined {
  const c = tryLoadFen(fen);
  if (!c || c.isCheck()) return undefined;
  const parts = c.fen().split(' ');
  const white = parts[1] === 'w';
  parts[1] = white ? 'b' : 'w';
  parts[3] = '-';
  if (!white) parts[5] = String((parseInt(parts[5], 10) || 1) + 1);
  const out = parts.join(' ');
  return tryLoadFen(out) ? out : undefined;
}

/** Kann `san` der Zug gewesen sein, der zu `fen` führte? Geprüft wird nur das Zielfeld: dort steht die gezogene Figur. */
export function standsAfter(fen: string, san: string): boolean {
  const c = tryLoadFen(fen);
  if (!c) return false;
  const color = c.turn() === 'w' ? 'b' : 'w';
  const s = normalizeSan(san);
  if (s.startsWith('O-O')) return c.get(`${s.startsWith('O-O-O') ? 'c' : 'g'}${color === 'w' ? 1 : 8}` as Square)?.type === 'k';
  const m = /^([KQRBN])?.*?([a-h][1-8])(?:=([QRBN]))?[+#]?$/.exec(s);
  const piece = m && c.get(m[2] as Square);
  return !!piece && piece.color === color && piece.type === (m[3] ?? m[1] ?? 'P').toLowerCase();
}

/** Spielt die SAN-Folge ab `baseFen`, bis ein Zug illegal wird; liefert die Schritte des legalen Präfix.
 *  Leer bei einer von chess.js abgelehnten `baseFen` (illegales Diagramm) — nichts ist dann klickbar. */
export function playPrefix(baseFen: string, sans: string[], black?: boolean[]): VariationStep[] {
  const c = sans.length ? tryLoadFen(baseFen) : null;
  return c ? playOn(c.fen(), sans, 0, black) : [];
}

/**
 * Spielt `sans[i..]` ab der Stellung `fen`.
 *
 * <p><b>Mehrdeutige Züge</b> („Ne4", wenn zwei Springer dorthin können) lehnt chess.js ab — zu Recht,
 * die Notation sagt nicht, welcher. Autoren schreiben das in Prosa trotzdem, und Chessable reicht es
 * so weiter (gemeldet 2026-09-23: nach 15…Sc6 stehen Springer auf c3 und c5). Statt zu raten, wird
 * jede passende Fortsetzung durchgespielt: entscheidet der REST der Folge (nur nach einem der beiden
 * Züge geht der nächste Zug), ist die Frage beantwortet; tut er es nicht, endet der Präfix hier und
 * der Zug bleibt Text. Ein falscher Springer auf dem Vorschau-Brett wäre schlimmer als gar keiner.</p>
 */
function playOn(fen: string, sans: string[], i: number, black?: boolean[]): VariationStep[] {
  if (i >= sans.length) return [];
  // „...Nf6" ohne Zugnummer, aber Weiß am Zug: Planzug von Schwarz — Weiß passt (Nullzug, siehe Kopf von `comment-variation.util.ts`).
  if (black?.[i] && fen.split(' ')[1] === 'w') {
    const passed = nullMoveFen(fen);
    if (!passed) return [];
    fen = passed;
  }
  const san = sans[i];
  let best: VariationStep[] | null = null;
  let tied = false;
  for (const mv of movesFor(fen, san)) {
    const steps = [{ san, ...mv }, ...playOn(mv.fen, sans, i + 1, black)];
    if (!best || steps.length > best.length) { best = steps; tied = false; }
    else if (steps.length === best.length) tied = true;
  }
  return best && !tied ? best : [];
}

interface PlayedMove { fen: string; from: string; to: string; }

/** Dieselbe Folge wird beim Auflösen aus vielen Stellungen und mehrfach gespielt (Partie, Untervariante, Alternative):
 *  je Stellung + Zug nur einmal mit chess.js rechnen. Überlauf leert den Speicher. */
const played = new Map<string, PlayedMove[]>();
const PLAYED_MAX = 5000;

/** Stellungen nach `san` ab `fen`. Eindeutig geschrieben → genau eine (der Weg über chess.js selbst). Mehrdeutig
 *  („Ne4" mit zwei Springern) → alle, auf die Figur, Zielfeld, Umwandlung und die geschriebene Linie/Reihe passen.
 *  Illegal → keine. */
function movesFor(fen: string, san: string): PlayedMove[] {
  const key = san + '|' + fen;
  let out = played.get(key);
  if (!out) {
    out = playSan(fen, normalizeSan(san));
    if (played.size >= PLAYED_MAX) played.clear();
    played.set(key, out);
  }
  return out;
}

/** SAN-Zeichen, die für die Zuordnung nichts sagen (Schach, Matt, Bewertung). */
const SAN_DECORATION = /[+#!?]+$/;

function playSan(fen: string, san: string): PlayedMove[] {
  const c = tryLoadFen(fen);
  if (!c) return [];
  try {
    const mv = c.move(san);
    return [{ fen: c.fen(), from: mv.from, to: mv.to }];
  } catch { /* mehrdeutig oder illegal — unten genauer */ }
  const m = /^([KQRBN])([a-h])?([1-8])?x?([a-h][1-8])$/.exec(san.replace(SAN_DECORATION, ''));
  if (!m) return [];
  const [, piece, file, rank, to] = m;
  const probe = tryLoadFen(fen);
  return (probe?.moves({ verbose: true, piece: piece.toLowerCase() as PieceSymbol }) ?? [])
    .filter(mv => mv.to === to && (!file || mv.from[0] === file) && (!rank || mv.from[1] === rank))
    .map(mv => ({ fen: mv.after, from: mv.from, to: mv.to }));
}
