import { TreeFilter, TreeSource } from '@lh/core/league.models';

/** Gemerkte Auswahl des Eröffnungsbaums (je Gerät, für alle Spieler). */
export const TREE_FILTER_KEY = 'lh-tree-filter';

/** Tempo-Klassen der Online-Partien — SPIEGEL von `LeagueOnlineSync.Speeds` (Kürzel + Sprachschlüssel der Anzeige). */
export const TREE_SPEEDS: { key: string; label: string }[] = [
  { key: 'bullet', label: 'playerCard.speed.bullet' },
  { key: 'blitz', label: 'playerCard.speed.blitz' },
  { key: 'rapid', label: 'playerCard.speed.rapid' },
  { key: 'classical', label: 'playerCard.speed.classical' },
  { key: 'correspondence', label: 'playerCard.speed.correspondence' },
];

/** Auswahl „nur die letzten x Jahre". */
export const TREE_YEARS = [1, 2, 3, 5, 10];

/** Zeitraum, mit dem jede Spielerkarte öffnet (1.051.0, Wunsch 2026-11-29: „standardmäßig nur die letzten 10 Jahre, aber
 *  nicht als hartes Limit") — „Alle Jahre" (`years: null`) zeigt danach wirklich alle Partien. */
export const DEFAULT_TREE_YEARS = 10;

/** Vorgabe: nur Brettpartien; mit online nur gesicherte Konten (0.612.0 — unsichere per Schalter); die letzten
 *  {@link DEFAULT_TREE_YEARS} Jahre (1.051.0). */
export const DEFAULT_TREE_FILTER: TreeFilter = { source: 'board', speeds: [], years: DEFAULT_TREE_YEARS, withUnsure: false };

const SOURCES: TreeSource[] = ['board', 'both', 'online'];

/** Gespeicherte (oder fremde) Angabe → gültiger Filter; Unbekanntes fällt auf die Vorgabe zurück — `years: null` heißt
 *  „alle Jahre" und bleibt, ein fehlender oder unbekannter Zeitraum wird {@link DEFAULT_TREE_YEARS}. */
export function normalizeTreeFilter(raw: unknown): TreeFilter {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof TreeFilter, unknown>>;
  const source = SOURCES.includes(o.source as TreeSource) ? o.source as TreeSource : DEFAULT_TREE_FILTER.source;
  const speeds = Array.isArray(o.speeds)
    ? TREE_SPEEDS.map(s => s.key).filter(k => (o.speeds as unknown[]).includes(k))
    : [];
  const years = o.years === null ? null
    : typeof o.years === 'number' && TREE_YEARS.includes(o.years) ? o.years : DEFAULT_TREE_YEARS;
  return { source, speeds, years, withUnsure: o.withUnsure === true };
}

/**
 * Was wirklich gefragt wird: ohne Online-Partien gibt es nur das Brett, ohne Brettpartien (nur Online-Konten) zeigt „nur
 * Brett" nichts — dann gleich online.
 */
export function effectiveTreeFilter(f: TreeFilter, boardGames: number, onlineGames: number): TreeFilter {
  if (onlineGames <= 0) return { ...f, source: 'board' };
  if (boardGames <= 0 && f.source === 'board') return { ...f, source: 'online' };
  return f;
}

/** Ein Tempo an- oder abwählen. Leer heißt „alle"; wer alle einzeln wählt, landet wieder bei „alle". */
export function toggleSpeed(speeds: readonly string[], key: string): string[] {
  const next = speeds.includes(key) ? speeds.filter(s => s !== key) : [...speeds, key];
  const ordered = TREE_SPEEDS.map(s => s.key).filter(k => next.includes(k));
  return ordered.length === TREE_SPEEDS.length ? [] : ordered;
}

/** Beim Öffnen einer Karte: gemerkte Quelle/Tempo bleiben, der Zeitraum beginnt immer mit der Vorgabe (1.051.0). */
export function openingTreeFilter(f: TreeFilter): TreeFilter {
  return { ...f, years: DEFAULT_TREE_YEARS };
}
