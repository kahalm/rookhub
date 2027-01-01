import { formatDate } from '@angular/common';
import { Chess } from 'chess.js';
import { pctLocale } from '../../../shared/format/pct';
import { AnalysisNode, createRoot, mainline, parsePgnTree, playSan, playUci } from '../analysis-tree';
import { nodeAtUciPath } from './analysis-room-state';

/**
 * Was ein Einstieg „Gemeinsam analysieren“ mitbringt (1.103.0) — jedes Brett beschreibt damit, was gerade zu sehen ist:
 * - `pgn`: die Partie samt Varianten (ganzer Baum kommt in den Raum), dazu wo man steht: `path` (UCI-Weg, auch in Varianten)
 *   oder `ply` (Halbzug der Hauptlinie, 0 = Ausgangsstellung; ohne = letzter Zug) plus optional `extraUci` (eigene
 *   Nebenvariante ab dort, z. B. Live-Engine-Variante der Partieseite);
 * - `fen` (+ optional `moves` in UCI): eine Stellung bzw. Zugfolge, Stelle wieder per `ply` (ohne = Ende der Folge);
 * - `root` + `current`: ein schon gebauter Baum (Analysebrett).
 * `title` ist der Namensvorschlag, den der Dialog vorbelegt (der Nutzer kann ihn ändern).
 */
export interface RoomLaunch {
  title: string | null;
  pgn?: string | null;
  fen?: string | null;
  moves?: readonly string[] | null;
  /** Zugfolge in SAN statt UCI (Buchpartien), sonst wie `moves`. */
  sanMoves?: readonly string[] | null;
  ply?: number | null;
  path?: readonly string[] | null;
  extraUci?: readonly string[] | null;
  root?: AnalysisNode | null;
  current?: AnalysisNode | null;
  /** Die Seite führt zu dieser Partie eine eigene Analyse: beim Beenden kommt das Ausgewählte dorthin. */
  study?: boolean;
}

/** Inhalt des neuen Raums: Ausgangsstellung + Baum und die Stelle, an der der Ersteller (= Leiter) steht. */
export interface RoomSeed { root: AnalysisNode; current: AnalysisNode; }

function validFen(fen: string): boolean {
  try { new Chess(fen); return true; } catch { return false; }
}

/** Den Raum-Inhalt aus einem Einstieg bauen; `null` = nichts Lesbares (kaputtes PGN, ungültige Stellung). */
export function seedFromLaunch(l: RoomLaunch): RoomSeed | null {
  if (l.root) return { root: l.root, current: l.current ?? l.root };
  let root: AnalysisNode;
  let current: AnalysisNode;
  if (l.pgn?.trim()) {
    const parsed = parsePgnTree(l.pgn);
    if (!parsed) return null;
    root = parsed.root;
    const line = mainline(root);
    if (l.path?.length) current = nodeAtUciPath(root, l.path) ?? root;
    else {
      const ply = l.ply == null || l.ply > line.length ? line.length : Math.max(0, l.ply);
      current = ply === 0 ? root : line[ply - 1];
    }
  } else {
    const fen = l.fen?.trim() || new Chess().fen();
    if (!validFen(fen)) return null;
    root = createRoot(fen);
    // Ganze Zugfolge als Hauptlinie; stehen bleibt man bei `ply` (ohne = am Ende), z. B. an der Aufgabenstellung.
    const line: AnalysisNode[] = [];
    let at = root;
    for (const u of l.moves ?? []) {
      const next = playUci(at, u);
      if (!next) break;
      line.push(next);
      at = next;
    }
    if (!l.moves?.length) for (const san of l.sanMoves ?? []) {
      const next = playSan(at, san);
      if (!next) break;
      line.push(next);
      at = next;
    }
    const ply = l.ply == null || l.ply > line.length ? line.length : Math.max(0, l.ply);
    current = ply === 0 ? root : line[ply - 1];
  }
  for (const u of l.extraUci ?? []) {
    const next = playUci(current, u);
    if (!next) break;
    current = next;
  }
  return { root, current };
}

const PLACEHOLDER = /^\?*$/;
function clean(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t && !PLACEHOLDER.test(t) ? t : null;
}

/** PGN-Datum („2026.12.05“, „2026.??.??“) in der UI-Sprache; nur das Jahr, wenn Monat/Tag fehlen. */
export function pgnDateText(date: string | null | undefined, lang: string): string | null {
  const m = /^(\d{4})[.\-/](\d{2})[.\-/](\d{2})/.exec((date ?? '').trim());
  if (m) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (!isNaN(d.getTime())) {
      try { return formatDate(d, 'mediumDate', pctLocale(lang || 'de'), 'UTC'); }
      catch { return `${m[3]}.${m[2]}.${m[1]}`; }
    }
  }
  const y = /^(\d{4})/.exec((date ?? '').trim());
  return y ? y[1] : null;
}

/** Bausteine des Namensvorschlags einer Partie. */
export interface GameTitleParts {
  white?: string | null;
  black?: string | null;
  /** PGN-Datum oder ISO-Datum. */
  date?: string | null;
  event?: string | null;
  round?: string | null;
}

/**
 * Namensvorschlag einer Partie: „Weiß – Schwarz, 05.12.2026 · Turnier, Runde 3“ — nur, was bekannt ist; ohne Namen das
 * Turnier. `roundLabel` übersetzt die Runde („Runde 3“). `null` = nichts Brauchbares.
 */
export function gameRoomTitle(p: GameTitleParts, lang: string, roundLabel: (round: string) => string): string | null {
  const white = clean(p.white), black = clean(p.black);
  const date = pgnDateText(p.date, lang);
  const event = clean(p.event);
  const round = clean(p.round);
  const names = white && black ? `${white} – ${black}` : white ?? black;
  const where = [event, round ? roundLabel(round) : null].filter(Boolean).join(', ');
  const head = [names, date].filter(Boolean).join(', ');
  const t = [head, where].filter(Boolean).join(' · ');
  return t ? t.slice(0, 120) : null;
}

/** Kopfzeilen eines PGN (erste Partie). */
export function pgnHeaders(pgn: string | null | undefined): Record<string, string> {
  const h: Record<string, string> = {};
  if (!pgn) return h;
  const re = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm;
  const firstMoves = pgn.search(/^\s*[^\s[]/m);
  let m: RegExpExecArray | null;
  while ((m = re.exec(pgn))) {
    if (firstMoves >= 0 && m.index > firstMoves) break;
    if (!(m[1] in h)) h[m[1]] = m[2].replace(/\\(.)/g, '$1');
  }
  return h;
}

/** Namensvorschlag aus den Kopfzeilen eines PGN (oder `null`). */
export function pgnRoomTitle(pgn: string | null | undefined, lang: string, roundLabel: (round: string) => string): string | null {
  if (!pgn) return null;
  const h = pgnHeaders(pgn);
  const title = clean(h['ChapterName']) ?? clean(h['Title']);
  if (title && !clean(h['White']) && !clean(h['Black'])) return title.slice(0, 120);
  return gameRoomTitle({ white: h['White'], black: h['Black'], date: h['Date'] ?? h['UTCDate'], event: h['Event'], round: h['Round'] },
    lang, roundLabel);
}

/** Mehrere Teile zu einem Namen („Buch · Kapitel · Diagramm 12“), leere fallen weg. */
export function joinRoomTitle(...parts: (string | number | null | undefined | false)[]): string | null {
  const t = parts.map(p => (p == null || p === false ? '' : String(p).trim())).filter(Boolean).join(' · ');
  return t ? t.slice(0, 120) : null;
}
