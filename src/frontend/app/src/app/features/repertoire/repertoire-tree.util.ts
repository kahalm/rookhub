import { Chess } from 'chess.js';
import { sideToMove } from '../../shared/chess/fen-side';
import { splitPgnGames } from '../../shared/pgn-viewer/pgn-parser';

/**
 * Repertoire-PGN (inkl. Varianten + [%alt]-Annotationen) → Stellungs-Graph für den Trainer.
 *
 * Statt eines Knoten-Baums bauen wir eine Map „Stellung → von hier aus im Repertoire gespielte
 * Züge". Dadurch teilen Transpositionen automatisch dieselbe Stellung. Schlüssel ist die
 * NORMALISIERTE FEN (nur die ersten 4 Felder: Figuren, Zugrecht, Rochade, en passant — ohne
 * Halbzug-/Zugzähler), damit über Zugfolgen hinweg dieselbe Stellung denselben Key hat.
 */

/** Ein im Repertoire an einer Stellung vorgesehener Zug + die geduldeten Alternativen ([%alt]). */
export interface RepMove {
  san: string;
  alts: string[];
}

export interface RepertoireGraph {
  /** normFen → Liste der von dort gespielten Repertoire-Züge (Reihenfolge: Hauptzug zuerst). */
  moves: Map<string, RepMove[]>;
  /** normFen der Startstellung der ersten Linie (für Default-Farb-Erkennung). */
  rootFen: string;
  /** Geschätzte Trainingsfarbe ('w'/'b') — aus [%alt] bzw. Heuristik; im Trainer überschreibbar. */
  guessedColor: 'w' | 'b';
}

/** FEN auf die 4 stellungsrelevanten Felder kürzen (ohne Zugzähler). */
export function normFen(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

/** Welche Seite ist in dieser (norm)FEN am Zug? — der gemeinsame Helfer (N11-006). */
export { sideToMove };

const STARTFEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** [%alt a b c] aus einem Kommentar-Token extrahieren. */
function extractAlts(commentToken: string): string[] {
  const m = /\[%alt\s+([^\]]+)\]/.exec(commentToken);
  if (!m) return [];
  return m[1].trim().split(/\s+/).filter(Boolean);
}

/** Zugnummer/Resultat aus einem Token strippen; gibt die reine SAN zurück (oder '' wenn keine). */
function cleanMoveToken(t: string): string {
  if (t === '*' || t === '1-0' || t === '0-1' || t === '1/2-1/2') return '';
  // führende Zugnummer "12." / "12..." entfernen
  const s = t.replace(/^\d+\.(\.\.)?/, '').trim();
  if (s === '' || /^\d+$/.test(s)) return '';
  return s;
}

function tokenize(movetext: string): string[] {
  // Kommentare {…}, Klammern, NAGs $n je als eigenes Token; sonst alle Nicht-Whitespace-Läufe.
  return movetext.match(/\{[^}]*\}|\(|\)|\$\d+|[^\s()]+/g) ?? [];
}

/** Normalisiert eine SAN für den Vergleich (entfernt +, #, !, ?). */
export function normSan(san: string): string {
  const s = san.replace(/[+#!?]+$/g, '').trim();
  // Auf die chess.js-Schreibweise vereinheitlichen: Chessable-PGNs notieren Umwandlungen ohne „="
  // (`c8Q`) und Rochaden gelegentlich mit Nullen. Ohne das vergleicht der Trainer rohe Tokens
  // gegen chess.js-SAN (ein korrekter Umwandlungszug gälte als falsch), und der Linien-Hash
  // driftet gegen den Server-Spiegel (ChessableTrainedLineService.CanonicalSan).
  if (s === '0-0') return 'O-O';
  if (s === '0-0-0') return 'O-O-O';
  const m = /^([a-h]?x?[a-h][18])=?([nbrqNBRQ])$/.exec(s);
  return m ? `${m[1]}=${m[2].toUpperCase()}` : s;
}

/**
 * Einen PGN-Token über das BRETT auf die chess.js-Schreibweise bringen: `Nf3e5` → `Nxe5`,
 * `e2e4` → `e4`. Ohne Stellung (oder bei illegalem Zug) bleibt nur die textuelle Normalisierung.
 */
function canonicalSan(board: Chess, beforeFen: string | null, token: string, played: PlayedMoves): string {
  const raw = normSan(token);
  if (!raw || !beforeFen) return raw;
  return playMove(board, beforeFen, raw, played)?.san ?? raw;
}

/**
 * Parst die kombinierte Repertoire-PGN (mehrere Spiele) in einen Stellungs-Graph.
 * PGN-Header werden ignoriert; jede Linie wird ab ihrer FEN (oder Grundstellung) eingespielt.
 */
export function buildRepertoireGraph(pgn: string): RepertoireGraph {
  const moves = new Map<string, RepMove[]>();
  let rootFen = normFen(STARTFEN);
  let rootSet = false;

  // PGN in Spiele zerlegen: ein neues Spiel beginnt bei einem [Event …]-Header nach Movetext.
  const games = splitGames(pgn);
  const played: PlayedMoves = new Map();

  for (const game of games) {
    const startFen = game.fen || STARTFEN;
    if (!rootSet) { rootFen = normFen(startFen); rootSet = true; }
    const tokens = tokenize(game.movetext);
    parseSeq(tokens, { i: 0 }, startFen, moves, played);
  }

  return { moves, rootFen, guessedColor: guessColor(moves, rootFen) };
}

/**
 * Nur der Teil des Graphs, den der Trainer zum Abfragen braucht: die geduldeten Züge je Stellung. Sie stehen ausschließlich
 * in [%alt]-Marken, also genügen die Partien, die eine tragen — die anderen Züge kommen aus den Linien selbst. Ohne Marke
 * `null`. Den vollen Graph zu bauen hielt den Trainer bei 1 000 Linien rund 8 s an, meist für nichts.
 */
export function buildToleranceGraph(pgn: string): RepertoireGraph | null {
  if (!pgn.includes('[%alt')) return null;
  return buildRepertoireGraph(splitPgnGames(pgn).filter(g => g.includes('[%alt')).join('\n\n'));
}

/** Schon gespielte Züge: volle FEN → PGN-Token → Ergebnis. Linien eines Kurses teilen ihre Anfänge; jeder Zug wird nur
 *  einmal regelgerecht gespielt (chess.js ist hier fast die ganze Laufzeit). `null` = illegal. */
type PlayedMoves = Map<string, Map<string, { san: string; after: string } | null>>;

function playMove(chess: Chess, fen: string, token: string, played: PlayedMoves): { san: string; after: string } | null {
  let known = played.get(fen);
  if (!known) { known = new Map(); played.set(fen, known); }
  let result = known.get(token);
  if (result === undefined) {
    try {
      chess.load(fen);
      const mv = chess.move(token);
      result = mv ? { san: normSan(mv.san), after: chess.fen() } : null;
    } catch {
      result = null;
    }
    known.set(token, result);
  }
  return result;
}

/** Rekursiver Movetext-Parser. Schreibt Züge in `moves`; Varianten verzweigen ab der Stellung
 *  VOR dem vorangehenden Zug. */
function parseSeq(tokens: string[], cur: { i: number }, fen: string, moves: Map<string, RepMove[]>, played: PlayedMoves): void {
  let posFen = fen;                 // volle FEN vor dem nächsten Zug
  let prevBeforeFen: string | null = null;   // volle FEN vor dem zuletzt geparsten Zug (für Varianten)
  let lastRef: RepMove | null = null;        // zuletzt eingetragener Zug (für [%alt]-Kommentar)

  const chess = new Chess();   // Arbeitsbrett: playMove lädt vor jedem Zug die Stellung

  while (cur.i < tokens.length) {
    const t = tokens[cur.i];

    if (t === ')') { cur.i++; return; }

    if (t === '(') {
      cur.i++;
      if (prevBeforeFen) parseSeq(tokens, cur, prevBeforeFen, moves, played);
      else skipVariation(tokens, cur);
      continue;
    }

    if (t.startsWith('{')) {
      const alts = extractAlts(t);
      if (alts.length && lastRef) {
        for (const a of alts) {
          // Wie beim Hauptzug über das BRETT kanonisieren (siehe unten): [%alt] steht für die
          // Stellung VOR dem annotierten Zug (`prevBeforeFen`).
          const na = canonicalSan(chess, prevBeforeFen, a, played);
          if (na && !lastRef.alts.includes(na)) lastRef.alts.push(na);
        }
      }
      cur.i++;
      continue;
    }

    if (t.startsWith('$')) { cur.i++; continue; }   // NAG

    const san = cleanMoveToken(t);
    cur.i++;
    if (!san) continue;

    // Zug anwenden, um die Folge-FEN zu erhalten.
    const result = playMove(chess, posFen, san, played);
    // Illegaler Zug (kaputte Variante) → Rest dieser Ebene überspringen.
    if (!result) { skipToVariationEnd(tokens, cur); continue; }
    const canonical = result.san;

    // WICHTIG: den von chess.js erzeugten SAN speichern, nicht den rohen PGN-Token. Chessable
    // notiert Züge teils lang/überbestimmt (`Nf3e5`, `e2e4`); der Trainer vergleicht dagegen den
    // SAN, den chess.js aus dem BRETT-Zug des Nutzers bildet (`Nxe5`). Mit dem rohen Token liefe
    // beides auseinander — ein korrekter Zug gälte als falsch bzw. eine [%alt]-Alternative würde
    // nicht mehr geduldet. `normSan` allein reicht nicht: es sieht das Brett nicht.
    const key = normFen(posFen);
    let list = moves.get(key);
    if (!list) { list = []; moves.set(key, list); }
    let ref = list.find(m => m.san === canonical);
    if (!ref) { ref = { san: canonical, alts: [] }; list.push(ref); }
    lastRef = ref;

    prevBeforeFen = posFen;
    posFen = result.after;
  }
}

/** Überspringt bis zum Ende der aktuellen Varianten-Ebene (zugehörige schließende Klammer). */
function skipToVariationEnd(tokens: string[], cur: { i: number }): void {
  let depth = 0;
  while (cur.i < tokens.length) {
    const t = tokens[cur.i];
    if (t === '(') depth++;
    else if (t === ')') { if (depth === 0) return; depth--; }
    cur.i++;
  }
}

function skipVariation(tokens: string[], cur: { i: number }): void {
  let depth = 0;
  while (cur.i < tokens.length) {
    const t = tokens[cur.i++];
    if (t === '(') depth++;
    else if (t === ')') { if (depth === 0) return; depth--; }
  }
}

interface ParsedGame { fen: string | null; movetext: string; }

function splitGames(pgn: string): ParsedGame[] {
  const text = pgn.replace(/\r\n?/g, '\n');
  const out: ParsedGame[] = [];
  let fen: string | null = null;
  const mtLines: string[] = [];
  let inMoves = false;

  const flush = () => {
    const mt = mtLines.join(' ').trim();
    if (mt) out.push({ fen, movetext: mt });
    fen = null; mtLines.length = 0; inMoves = false;
  };

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const hdr = /^\[\s*(\w+)\s+"(.*)"\s*\]$/.exec(line);
    if (hdr) {
      if (inMoves) flush();
      if (hdr[1].toLowerCase() === 'fen') fen = hdr[2];
      continue;
    }
    if (line === '') continue;
    mtLines.push(line);
    inMoves = true;
  }
  flush();
  return out;
}

/** Trainingsfarbe schätzen: bevorzugt aus [%alt] (nur die trainierte Seite trägt geduldete Züge);
 *  sonst Heuristik (wer am Wurzel-Zug NICHT zuerst zieht). */
function guessColor(moves: Map<string, RepMove[]>, rootFen: string): 'w' | 'b' {
  let w = 0, b = 0;
  for (const [fen, list] of moves) {
    if (list.some(m => m.alts.length > 0)) {
      if (sideToMove(fen) === 'w') w++; else b++;
    }
  }
  if (w > 0 || b > 0) return w >= b ? 'w' : 'b';
  // Heuristik: zieht am Wurzel die weiße Seite (Gegner), trainieren wir Schwarz.
  return sideToMove(rootFen) === 'w' ? 'b' : 'w';
}

// `RepCard`/`cardsForColor` standen bis 0.499.11 hier: eine Karte JE STELLUNG, aus der Zeit, als
// die Wiederholungs-Einheit die Stellung war. Seit v0.245 ist sie die ganze LINIE — der Trainer
// liest seither `graph.moves`/`alts` direkt, und die Karten rief nur noch der Test auf. Er baut
// sie sich jetzt selbst (`repertoire-tree.util.spec.ts`); dort stehen sie als das, was sie
// geblieben sind: eine Lesehilfe für den Graph, keine Sache der Anwendung.
