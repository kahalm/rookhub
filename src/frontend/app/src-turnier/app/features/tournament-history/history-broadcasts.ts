import { PlayerBroadcast, PlayerHistoryEntry } from './tournament-history.model';

/**
 * Lichess-Übertragungen im Turnierverlauf (1.068.0): mit den chess-results-Einträgen zusammenlegen. Steht dasselbe Turnier in
 * beiden Quellen, bleibt die chess-results-Zeile (Performance, Elo-Änderung) und bekommt nur den Live-Link; der Rest steht als
 * eigene Lichess-Zeile da.
 *
 * Dasselbe Turnier = die Übertragung nennt die chess-results-Nummer (`info.standings`/`website`), oder — ohne Nummer — der
 * Zeitraum passt (Ende der chess-results-Zeile zwischen Beginn−1 und Ende+1 Tag) UND die Namen teilen mindestens zwei
 * Wörter (eines davon keine Zahl), bzw. alle Wörter des kürzeren Namens. Die Nummer geht vor: erst werden alle Übertragungen
 * mit Nummer zugeordnet, dann die ohne. Über den Namen gilt nur eine eindeutige Zuordnung — passt eine Übertragung zu zwei
 * Zeilen oder passen zwei Übertragungen zu einer, bleiben sie eigene Zeilen.
 */
export interface BroadcastMerge {
  /** chess-results-Nummer → Übertragung desselben Turniers. */
  linked: Record<string, PlayerBroadcast>;
  /** Übertragungen ohne chess-results-Gegenstück: laufende zuerst, sonst neueste zuerst. */
  extra: PlayerBroadcast[];
}

const DAY = 86_400_000;

/** Füllwörter, die in fast jedem Turniernamen stehen und nichts unterscheiden. */
const STOP = new Set(['chess', 'schach', 'open', 'the', 'and', 'der', 'die', 'das', 'des', 'und', 'für', 'for', 'of', 'de', 'la', 'del',
  'tournament', 'turnier', 'international', 'internationales', 'round', 'runde', 'group', 'gruppe']);

export function nameTokens(name: string): string[] {
  return [...new Set(name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/).filter(t => t.length >= 3 && !STOP.has(t)))];
}

function similarNames(a: string, b: string): boolean {
  const ta = nameTokens(a);
  const tb = new Set(nameTokens(b));
  const shared = ta.filter(t => tb.has(t));
  if (shared.length >= 2 && shared.some(t => !/^\d+$/.test(t))) return true;
  const shorter = Math.min(ta.length, tb.size);
  return shorter > 0 && shared.length === shorter && shared.some(t => !/^\d+$/.test(t));
}

function datesFit(entry: PlayerHistoryEntry, b: PlayerBroadcast): boolean {
  if (!entry.endDate || !b.startDate) return false;
  const end = Date.parse(entry.endDate);
  const from = Date.parse(b.startDate) - DAY;
  const to = Date.parse(b.endDate ?? b.startDate) + DAY;
  return end >= from && end <= to;
}

export function mergeBroadcasts(entries: readonly PlayerHistoryEntry[], broadcasts: readonly PlayerBroadcast[]): BroadcastMerge {
  const linked: Record<string, PlayerBroadcast> = {};
  for (const b of broadcasts) {
    const entry = entries.find(e => !linked[e.chessResultsId] && b.chessResultsIds.includes(e.chessResultsId));
    if (entry) linked[entry.chessResultsId] = b;
  }
  const free = entries.filter(e => !linked[e.chessResultsId]);
  const byName = broadcasts.filter(b => !b.chessResultsIds.length)
    .map(b => ({ b, fits: free.filter(e => datesFit(e, b) && similarNames(e.name, b.tourName)) }));
  for (const { b, fits } of byName) {
    if (fits.length === 1 && byName.filter(o => o.fits.includes(fits[0])).length === 1) linked[fits[0].chessResultsId] = b;
  }
  const used = new Set(Object.values(linked));
  const extra = broadcasts.filter(b => !used.has(b));
  extra.sort((x, y) => Number(y.live) - Number(x.live) || (y.startDate ?? '').localeCompare(x.startDate ?? ''));
  return { linked, extra };
}

/** Weg zur Seite „Lichess-Übertragung live“ (`/live/lichess/:roundId`); `null` ohne Runde. */
export function broadcastLivePath(b: PlayerBroadcast): string | null {
  return b.roundId && /^[A-Za-z0-9]{8}$/.test(b.roundId) ? `/live/lichess/${b.roundId}` : null;
}

/** Punkte aus Partien („3/5“), ohne Partienzahl nur die Punkte; `null` ohne Punkte. */
export function broadcastScore(b: PlayerBroadcast, lang = 'en'): string | null {
  if (b.points === null) return null;
  const points = b.points.toLocaleString(lang);
  return b.gamesPlayed !== null ? `${points}/${b.gamesPlayed}` : points;
}
