import { formatPct } from '../../shared/format/pct';
import { EXPLORER_RATINGS, EXPLORER_SPEEDS, ExplorerSettings, ExplorerSources } from './repertoire-explorer.service';

/**
 * Elo-Bereich „von–bis“ für die Explorer-Auswahl (Lochfinder-Einstellungen, 1.061.0). Der Lichess-Explorer kennt keine
 * freien Grenzen, nur Stufen (`EXPLORER_RATINGS`): die Stufe 1800 heißt „Schnitt 1800–1999“, 2500 „ab 2500“, 0 „unter
 * 1000“. „Von“ ist deshalb die Untergrenze einer Stufe, „bis“ die Untergrenze der nächsten (ausschließlich) — 1800–2200
 * sind die Stufen 1800 und 2000. Der lokale Explorer bietet nur einen Teil der Stufen (`localRatings`); gerechnet wird
 * immer in den angebotenen.
 */

/** „Bis“ ohne Obergrenze (über der höchsten Stufe). Kein `null`: `mat-select` nimmt `null` als „nichts gewählt“. */
export const RATING_OPEN = 9999;

/** Obergrenze (ausschließlich) einer Stufe: die nächste Stufe des Lichess-Explorers, über 2500 offen. */
export function ratingUpper(r: number): number {
  return EXPLORER_RATINGS.find(x => x > r) ?? RATING_OPEN;
}

/** Die Stufen, die hier angeboten werden — lokal nur die mit Partien. */
export function offeredRatings(source: ExplorerSettings['source'], src: ExplorerSources | null): readonly number[] {
  return source === 'local' && src?.local ? src.localRatings : EXPLORER_RATINGS;
}

export function offeredSpeeds(source: ExplorerSettings['source'], src: ExplorerSources | null): readonly string[] {
  return source === 'local' && src?.local ? src.localSpeeds : EXPLORER_SPEEDS;
}

/** Von–bis → die angebotenen Stufen darin (von ≤ Stufe < bis). */
export function ratingsFromRange(from: number, to: number, offered: readonly number[]): number[] {
  return offered.filter(r => r >= from && r < to);
}

/** Die gewählten Stufen als von–bis (kleinste Stufe bis Obergrenze der größten); leer → der ganze angebotene Bereich. */
export function rangeOfRatings(ratings: readonly number[], offered: readonly number[]): { from: number; to: number } {
  const inside = ratings.filter(r => offered.includes(r));
  const use = inside.length ? inside : offered;
  return { from: Math.min(...use), to: ratingUpper(Math.max(...use)) };
}

/** Lückenlos in den angebotenen Stufen? Alte Einstellungen (Chips, vor 1.061.0) konnten 1600 und 2200 ohne 1800/2000 tragen. */
export function isContiguous(ratings: readonly number[], offered: readonly number[]): boolean {
  if (!ratings.length) return false;
  const { from, to } = rangeOfRatings(ratings, offered);
  const span = ratingsFromRange(from, to, offered);
  return span.length === ratings.length && span.every(r => ratings.includes(r));
}

/** Beschriftung einer einzelnen Stufe („<1000“, „1800“, „2500+“). */
export function ratingStepLabel(r: number): string {
  if (r === 0) return '<1000';
  return r === 2500 ? '2500+' : String(r);
}

/**
 * Elo-Auswahl als kurzer Text: „1800–2200“, „1600+“, „<1400“; lückenhaft die Stufen einzeln („1600, 2200“);
 * `null` = der ganze Bereich der Quelle (dann sagt die Zusammenfassung „alle Elo“).
 */
export function ratingRangeText(ratings: readonly number[], offered: readonly number[]): string | null {
  if (!isContiguous(ratings, offered)) return [...ratings].sort((a, b) => a - b).map(ratingStepLabel).join(', ');
  const { from, to } = rangeOfRatings(ratings, offered);
  const lowest = Math.min(...offered);
  const openBelow = from === lowest && lowest === 0;
  if (from === lowest && to === RATING_OPEN) return null;
  if (openBelow) return `<${to}`;
  if (to === RATING_OPEN) return `${from}+`;
  return `${from}–${to}`;
}

/** Ein Stück der Zusammenfassung: Übersetzungsschlüssel (mit Werten) — Teile stehen mit „ · “, Stücke eines Teils mit „, “. */
export interface SummaryItem { key: string; params?: Record<string, string> }

/**
 * Zusammenfassung der aktiven Auswahl über dem Lochfinder, z. B. „RookHub-Server · Lichess-Partien · Elo 1800–2200 ·
 * Blitz, Schnellschach · ab 1 %“. Meisterpartien kennen weder Elo noch Tempo — dort steht ihre feste Grenze.
 * Die Quelle steht nur da, wo es eine Wahl gibt (Server mit lokalem Explorer).
 */
export function explorerSummary(s: ExplorerSettings, src: ExplorerSources | null, lang?: string | null): SummaryItem[][] {
  const parts: SummaryItem[][] = [];
  if (src?.local) parts.push([{ key: s.source === 'local' ? 'repertoire.holes.sourceLocal' : 'repertoire.holes.sourceOnline' }]);
  if (s.database === 'masters') {
    parts.push([{ key: 'repertoire.holes.dbMasters' }]);
    parts.push([{ key: 'repertoire.holes.summary.mastersElo' }]);
  } else {
    parts.push([{ key: 'repertoire.holes.dbLichess' }]);
    const range = ratingRangeText(s.ratings, offeredRatings(s.source, src));
    parts.push([range === null ? { key: 'repertoire.holes.summary.eloAll' } : { key: 'repertoire.holes.summary.elo', params: { range } }]);
    const speeds = offeredSpeeds(s.source, src);
    parts.push(speeds.every(x => s.speeds.includes(x))
      ? [{ key: 'repertoire.holes.summary.allSpeeds' }]
      : speeds.filter(x => s.speeds.includes(x)).map(x => ({ key: 'repertoire.holes.speed.' + x })));
  }
  parts.push([{ key: 'repertoire.holes.summary.threshold', params: { value: formatPct(s.thresholdPercent, lang, 1) } }]);
  return parts;
}
