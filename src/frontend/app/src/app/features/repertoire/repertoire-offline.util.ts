import { Observable, from, of } from 'rxjs';
import { deviceStorage } from '../../core/account-view';
import { REPERTOIRE_OFFLINE_PREFIX } from '../../core/offline.service';
import { hasKey, keysWithPrefix, localStore, readJson, removeKey, writeJson } from '../../core/local-json-store';
import { deleteOfflinePgns, getOfflinePgn, putOfflinePgn, sweepOfflinePgns } from '../../core/offline-pgn-store';
import { Repertoire } from '../../core/models';
import type { RepertoireDecisions } from './decisions/repertoire-decisions';
import type { PackedPositions } from './repertoire-position-book';
import { LineStateDto, SrLevel } from './repertoire-training.service';

/**
 * Heruntergeladene Repertoires, gekeyt per Repertoire-Id: kombiniertes PGN, SR-Linien-Zustände, effektive Intervalle (für die
 * lokale Fälligkeits-Berechnung) und die Angaben der Karte.
 *
 * Zwei Orte (#76): die PGN liegt in IndexedDB (`core/offline-pgn-store.ts`), alles andere als kleiner Eintrag im `localStorage`
 * und ist damit sofort lesbar. Der Eintrag nennt den Schlüssel seiner PGN (`pgnKey`). Steht die PGN im Eintrag selbst (`pgn`),
 * stammt er von früher ({@link tidyRepertoireOffline} zieht ihn um), IndexedDB nimmt nichts an, oder es läuft „Als Nutzer
 * ansehen“: dessen Speicherbereich verschwindet mit der Ansicht, und die PGN mit ihm.
 */
export interface OfflineRepertoire {
  meta: Repertoire;
  pgn: string;
  states: LineStateDto[];
  /** Stand je Stellung; fehlt bei Kopien von früher, dann zählt der Stand der Linien. */
  positions?: PackedPositions | null;
  /** Effektive SR-Intervalle zum Download-Zeitpunkt; null → Client-Defaults. */
  config: SrLevel[] | null;
  /** Gewählte Reihenfolge der Linien im Trainer (`LineOrder`, 0.996.0) — wie der Server sie lieferte; `null`/fehlend
   *  (auch bei Kopien von vor 0.996.0) = nichts gewählt → `effectiveLineOrder`. */
  lineOrder?: string | null;
  /** Beim Lernen ausgelassene Kapitel; `null`/fehlend = keine. */
  skippedChapters?: string[] | null;
  /** Entscheidungen zwischen mehreren eigenen Zügen. */
  decisions?: RepertoireDecisions | null;
  savedAt: string;
}

/** Eine Kopie, wie sie im `localStorage` steht. Die PGN kommt über {@link readRepertoireOfflinePgn}. */
export type OfflineCopy = Omit<OfflineRepertoire, 'pgn'> & {
  pgn?: string;
  pgnKey?: string;
  /** Länge der ausgelagerten PGN, für die Größenanzeige im Profil. */
  pgnChars?: number;
};

function repKey(id: number): string {
  return REPERTOIRE_OFFLINE_PREFIX + id;
}

/** Speichert/überschreibt die Offline-Kopie. `false`: kein Platz; eine frühere Kopie bleibt dann, wie sie war. */
export async function saveRepertoireOffline(entry: OfflineRepertoire): Promise<boolean> {
  if (!entry?.meta?.id) return false;
  const { pgn, ...rest } = entry;
  return storePgn(entry.meta.id, pgn, () => rest);
}

/** Erst die neue PGN ablegen, dann den Eintrag umhängen, dann die alte löschen. `rest` liefert den übrigen Eintrag, gelesen
 *  NACH dem Ablegen: inzwischen kann eine Bewertung dazugekommen sein. `null` = die Kopie gibt es nicht mehr. */
async function storePgn(id: number, pgn: string, rest: () => OfflineCopy | null): Promise<boolean> {
  const pgnKey = await putPgn(pgn);
  const base = rest();
  const oldKey = getRepertoireOffline(id)?.pgnKey;
  const { pgn: _inline, pgnKey: _key, pgnChars: _chars, ...small } = base ?? {} as OfflineCopy;
  const ok = !!base && writeJson(localStore(), repKey(id), pgnKey ? { ...small, pgnKey, pgnChars: pgn.length } : { ...small, pgn });
  await deleteOfflinePgns([ok ? oldKey : pgnKey].filter(k => !!k) as string[]);
  return ok;
}

async function putPgn(pgn: string): Promise<string | null> {
  return deviceStorage() === localStore() ? putOfflinePgn(pgn) : null;
}

/** Eintrag ohne die PGN ändern — sofort, auch wenn der Tab gleich danach zugeht. */
function patchEntry(id: number, change: Partial<OfflineCopy>): void {
  const entry = getRepertoireOffline(id);
  if (entry) writeJson(localStore(), repKey(id), { ...entry, ...change });
}

export function getRepertoireOffline(id: number): OfflineCopy | null {
  const entry = readJson<OfflineCopy>(localStore(), repKey(id));
  return entry?.meta && (typeof entry.pgn === 'string' || !!entry.pgnKey) ? entry : null;
}

/** Die PGN der Kopie; `null`, wenn es keine gibt oder der Browser sie weggeräumt hat. Der Eintrag bleibt dann stehen: das
 *  nächste Öffnen mit Netz füllt ihn wieder. */
export function readRepertoireOfflinePgn(id: number): Observable<string | null> {
  const entry = getRepertoireOffline(id);
  if (!entry) return of(null);
  return typeof entry.pgn === 'string' ? of(entry.pgn) : from(getOfflinePgn(entry.pgnKey!));
}

export function hasRepertoireOffline(id: number): boolean {
  return hasKey(localStore(), repKey(id));
}

export function removeRepertoireOffline(id: number): void {
  const key = getRepertoireOffline(id)?.pgnKey;
  removeKey(localStore(), repKey(id));
  if (key) void deleteOfflinePgns([key]);
}

/** Kopien von früher nach IndexedDB umziehen und übriggebliebene Texte löschen. Beim Öffnen der Liste, im Hintergrund;
 *  scheitert ein Umzug, bleibt die Kopie, wie sie ist. */
export async function tidyRepertoireOffline(): Promise<void> {
  if (deviceStorage() !== localStore()) return;
  for (const key of keysWithPrefix(localStore(), REPERTOIRE_OFFLINE_PREFIX)) {
    const id = Number(key.slice(REPERTOIRE_OFFLINE_PREFIX.length));
    const pgn = getRepertoireOffline(id)?.pgn;
    if (typeof pgn !== 'string') continue;
    await storePgn(id, pgn, () => {
      const entry = getRepertoireOffline(id);
      return entry?.pgn === pgn ? entry : null;   // inzwischen neu gespeichert: die neuere Fassung bleibt
    });
  }
  await sweepOfflinePgns(() => new Set(keysWithPrefix(deviceStorage(), REPERTOIRE_OFFLINE_PREFIX)
    .map(k => readJson<OfflineCopy>(deviceStorage(), k)?.pgnKey ?? '')));
}

/** Metadaten aller heruntergeladenen Repertoires (für den Offline-Fallback der Liste). */
export function cachedRepertoires(): Repertoire[] {
  const out: Repertoire[] = [];
  for (const k of keysWithPrefix(localStore(), REPERTOIRE_OFFLINE_PREFIX)) {
    // Korrupter Eintrag → null → überspringen.
    const entry = readJson<OfflineCopy>(localStore(), k);
    if (entry?.meta?.id) out.push(entry.meta);
  }
  return out.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

/** Die Trainer-Einstellungen in der Offline-Kopie: effektive Intervalle und gewählte Reihenfolge. Ein fehlendes Feld
 * heißt „nicht anfassen" — NICHT „zurücksetzen". */
export type OfflineTrainerSettings = Partial<Pick<OfflineRepertoire, 'config' | 'lineOrder' | 'skippedChapters' | 'decisions' | 'positions'>>;

/** PGN + SR-Zustände einer bestehenden Offline-Kopie auffrischen (Meta bleibt), mit `settings` auch die Trainer-Einstellungen,
 * die der Server gerade lieferte (ohne: Config/Reihenfolge bleiben). Zustände und Einstellungen gelten sofort, die PGN, sobald
 * sie liegt. No-op, wenn das Repertoire nicht heruntergeladen ist. */
export async function refreshRepertoireOffline(id: number, pgn: string, states: LineStateDto[], settings: OfflineTrainerSettings = {}): Promise<void> {
  patchEntry(id, { ...settings, states });
  await refreshPgn(id, pgn);
}

/** Linien und Name einer bestehenden Offline-Kopie auffrischen (Ansicht mit Netz); der Trainingsstand bleibt, wie er ist: dort
 *  können Bewertungen stehen, die noch nicht am Server sind. No-op ohne Offline-Kopie. */
export async function refreshRepertoireOfflinePgn(id: number, pgn: string, meta: Pick<Repertoire, 'name' | 'description'>): Promise<void> {
  const entry = getRepertoireOffline(id);
  if (entry) patchEntry(id, { meta: { ...entry.meta, name: meta.name, description: meta.description } });
  await refreshPgn(id, pgn);
}

async function refreshPgn(id: number, pgn: string): Promise<void> {
  if (!hasRepertoireOffline(id)) return;
  await storePgn(id, pgn, () => {
    const entry = getRepertoireOffline(id);
    return entry && { ...entry, savedAt: new Date().toISOString() };
  });
}

/** Trainer-Einstellungen einer bestehenden Offline-Kopie nachziehen — so wie der Server sie gerade lieferte bzw.
 * annahm (nur die übergebenen Felder; PGN/Zustände bleiben). No-op ohne Felder oder ohne Offline-Kopie. */
export function updateRepertoireOfflineSettings(id: number, settings: OfflineTrainerSettings): void {
  if (Object.keys(settings).length) patchEntry(id, settings);
}

/** Nur die SR-Zustände einer bestehenden Offline-Kopie ersetzen (nach lokaler Bewertung).
 * No-op, wenn das Repertoire nicht heruntergeladen ist. */
export function updateRepertoireOfflineStates(id: number, states: LineStateDto[], positions?: () => PackedPositions): void {
  if (hasRepertoireOffline(id)) patchEntry(id, positions ? { states, positions: positions() } : { states });
}
