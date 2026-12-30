import type { BookPuzzleDto } from './puzzle.service';

/**
 * Vertauschte Farben (Issue 36, Woodpecker): oben und unten gespiegelt (Reihe r → 9 − r, Linien bleiben), Figurenfarben und
 * Seite am Zug getauscht. Es bleibt dieselbe Aufgabe — wer in der Vorlage Weiß hat, sitzt hier mit Schwarz unten.
 * Reine Textarbeit ohne chess.js: auch Diagramme ohne legale Stellung (ohne König) lassen sich so spiegeln.
 */

const swapCase = (s: string): string => s.replace(/[a-z]/gi, c => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));

/** Feld gespiegelt („e4“ → „e5“); alles andere unverändert. */
export function swapSquare(square: string): string {
  return /^[a-h][1-8]$/.test(square) ? square[0] + (9 - Number(square[1])) : square;
}

/** FEN gespiegelt samt Rochaderechten (auch Schach960-Linien) und en-passant-Feld; Zähler bleiben. */
export function swapFen(fen: string): string {
  const [board, side = 'w', castling = '-', ep = '-', ...counters] = fen.trim().split(/\s+/);
  const rights = swapCase(castling);
  return [
    swapCase(board.split('/').reverse().join('/')),
    side === 'b' ? 'w' : 'b',
    rights.replace(/[^A-Z]/g, '') + rights.replace(/[^a-z]/g, '') || '-',
    swapSquare(ep),
    ...counters,
  ].join(' ');
}

/** UCI-Zug gespiegelt („e7e8q“ → „e2e1q“); Unbekanntes (Nullzug) unverändert. */
export function swapUci(uci: string): string {
  const m = /^([a-h][1-8])([a-h][1-8])(.*)$/.exec(uci);
  return m ? swapSquare(m[1]) + swapSquare(m[2]) + m[3] : uci;
}

/** `{ "Halbzug": [ … ] }` als JSON-Text: jeden Eintrag umrechnen; kaputtes JSON fällt weg (die Leser zeigen dann nichts). */
function mapPlyJson<T>(json: string | null | undefined, map: (entry: T) => T): string | null | undefined {
  if (!json) return json;
  try {
    const parsed = JSON.parse(json) as Record<string, T[]> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    return JSON.stringify(Object.fromEntries(Object.entries(parsed).map(([ply, list]) => [ply, Array.isArray(list) ? list.map(map) : list])));
  } catch { return null; }
}

/**
 * Buch-Aufgabe mit vertauschten Farben: Stellung, Lösung, geduldete Nebenzüge, Pfeile und Markierungen gespiegelt. Freie Texte,
 * die Felder, Züge oder Farben der Vorlage nennen, fehlen (Kommentare, vorberechnete Tipps, „Warum diese Aufgabe“) — sie gehören neben die
 * Originalstellung. `null`: nicht spiegelbar, weil die Aufgabe selbst aus solchem Text besteht (Quiz, Erklärlinie).
 */
export function swapPuzzleColors(p: BookPuzzleDto): BookPuzzleDto | null {
  if (p.quiz || p.isInfoOnly) return null;
  return {
    ...p,
    fen: swapFen(p.fen),
    moves: (p.moves ?? '').split(' ').map(swapUci).join(' '),
    altMoves: mapPlyJson<string>(p.altMoves, m => (typeof m === 'string' ? swapUci(m) : m)),
    moveShapes: mapPlyJson<{ o: string; d?: string | null; b?: string }>(p.moveShapes, s =>
      (s && typeof s.o === 'string' ? { ...s, o: swapSquare(s.o), ...(s.d ? { d: swapSquare(s.d) } : {}) } : s)),
    comment: undefined, moveComments: undefined, hints: undefined, why: null,
  };
}

/** Bewertung aus Sicht von Weiß („+1.3“, „#-2“) für die gespiegelte Stellung. */
export function swapEvalText(text: string): string {
  const m = /^(#?)([+-]?)(.+)$/.exec(text);
  if (!m || /^[0.]+$/.test(m[3])) return text;
  return m[1] + (m[2] === '-' ? (m[1] ? '' : '+') : '-') + m[3];
}
