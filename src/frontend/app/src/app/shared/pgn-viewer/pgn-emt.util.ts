import { formatClock } from './clock.util';
import { MoveTime, moveTimes, pliesFrom } from './move-time.util';
import { parseOneGame, splitPgnGames } from './pgn-parser';

/**
 * Zeit je Zug als `[%emt h:mm:ss]` (elapsed move time, ChessBase/Lichess) in ein PGN schreiben (1.082.0, Wunsch
 * 2026-12-01: ChessBase soll die Zeit pro Zug zeigen). Der Wert ist DERSELBE, den RookHub in der Zugliste zeigt
 * ({@link moveTimes}: notierte Minuten geglättet, Online-Uhren sekundengenau, ohne `TimeControl` klassisch 90+30/+30@40).
 *
 * Nur für den Weg nach draußen (Herunterladen/Kopieren/Analysebrett) — das gespeicherte PGN bleibt, wie es ist.
 * Geschrieben wird nur an Hauptlinien-Zügen mit Zeit, direkt hinter das `[%clk]` desselben Kommentars
 * (`{[%clk 1:24:00] [%emt 0:03:30]}`); ein Zug ohne Uhr, dem die Glättung eine Zeit zuteilt, bekommt einen eigenen
 * Kommentar `{[%emt …]}` hinter dem Zug. Steht schon ein `[%emt]` am Zug, bleibt es. Varianten, Kommentare, NAGs und
 * Kopfzeilen bleiben unberührt; passt der eigene Zug-Scan nicht zum Parser (Zahl oder Züge), bleibt das PGN unverändert.
 *
 * `times` (optional): schon gerechnete Zeiten je Halbzug der Hauptlinie — das Analysebrett gibt die der geladenen Partie
 * mit, damit nach eigenen Zügen am Linienende dieselben Werte stehen wie in seinem Zugbaum.
 */
export function withMoveTimes(pgn: string, times?: readonly (MoveTime | null)[] | null): string {
  if (!pgn || (!times && !pgn.includes('[%clk'))) return pgn;
  const games = splitPgnGames(pgn);
  if (games.length === 1) return oneGame(pgn, times);
  return games.map(g => oneGame(g, null)).join('\n');
}

/** Kopfzeilen wie im Parser (`splitHeaders`): zeilenverankert, eingerückt nur echte Tag-Paare. */
const HEADER_LINE = /^(?:\[.*\]|[ \t]+\[[A-Za-z0-9_]+[ \t]+"(?:[^"\\\r\n]|\\.)*"\])[ \t]*\r?$/gm;
const RESULT = /^(?:1-0|0-1|1\/2-1\/2|\*)$/;
const CLK = /\[%clk\s+\d+:\d{1,2}:\d{1,2}(?:\.\d+)?\]/;

/** Ein Halbzug der Hauptlinie im Text: Ende seines SAN-Tokens und die Kommentare `{…}` auf Ebene 0 dahinter. */
interface PlyAt { san: string; end: number; comments: { start: number; end: number }[]; }

function oneGame(raw: string, given: readonly (MoveTime | null)[] | null | undefined): string {
  const game = parseOneGame(raw)?.game;
  if (!game || !game.moves.length) return raw;
  const times = given ?? (game.clocks
    ? moveTimes(pliesFrom(game.headers['FEN'], game.moves.length), game.clocks, game.headers['TimeControl'])
    : null);
  if (!times?.some(t => t)) return raw;

  let start = 0;
  for (const m of raw.matchAll(HEADER_LINE)) start = m.index! + m[0].length;
  const plies = scanMainline(raw, start);
  if (plies.length !== game.moves.length || plies.some((p, i) => bare(p.san) !== bare(game.moves[i].san))) return raw;

  const edits: { at: number; text: string }[] = [];
  plies.forEach((p, i) => {
    const t = times[i];
    if (!t) return;
    const texts = p.comments.map(c => raw.slice(c.start, c.end));
    if (texts.some(c => c.includes('[%emt'))) return;
    const tag = `[%emt ${formatClock(t.spent)}]`;
    const k = texts.findIndex(c => CLK.test(c));
    if (k >= 0) {
      const m = CLK.exec(texts[k])!;
      edits.push({ at: p.comments[k].start + m.index + m[0].length, text: ` ${tag}` });
    } else {
      edits.push({ at: p.end, text: ` {${tag}}` });
    }
  });
  let out = raw;
  for (const e of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.text + out.slice(e.at);
  return out;
}

/** SAN ohne Schach-/Matt-/Bewertungszeichen und NAGs, Rochade mit O. */
function bare(san: string): string {
  return san.replace(/\$\d+/g, '').replace(/0/g, 'O').replace(/[^KQRBNa-hx1-8=O-]/g, '');
}

/**
 * Die Halbzüge der Hauptlinie ab `from`: Varianten `( … )`, `;`-Zeilenkommentare, Zugnummern, NAGs, Bewertungszeichen,
 * Ergebnis und Null-Züge („--", streicht der Parser ebenfalls) zählen nicht. Kommentare auf Ebene 0 gehören zum
 * letzten Hauptzug davor — auch hinter einer Variante, wie beim Parser.
 */
function scanMainline(text: string, from: number): PlyAt[] {
  const plies: PlyAt[] = [];
  let depth = 0;
  let i = from;
  while (i < text.length) {
    const c = text[i];
    if (c === '{') {
      const close = text.indexOf('}', i + 1);
      const end = close < 0 ? text.length : close;
      if (depth === 0 && plies.length) plies[plies.length - 1].comments.push({ start: i + 1, end });
      i = end + 1;
      continue;
    }
    if (c === ';') { const nl = text.indexOf('\n', i); i = nl < 0 ? text.length : nl + 1; continue; }
    if (c === '(') { depth++; i++; continue; }
    if (c === ')') { depth = Math.max(0, depth - 1); i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    let j = i;
    while (j < text.length && !/[\s{}();]/.test(text[j])) j++;
    if (depth === 0) {
      const token = text.slice(i, j).replace(/^\d+\.+(?:…)?/, '').replace(/^\d+…/, '');
      if (token && !RESULT.test(token) && /^(?:[KQRBN]|[a-h]|O-O|0-0)/.test(token) && token !== '--') {
        plies.push({ san: token, end: j, comments: [] });
      }
    }
    i = j;
  }
  return plies;
}
