import { localStore, readRaw, removeKey, writeRaw } from './local-json-store';

/** Schalter „Offline-Modus“ der Repertoires, je Gerät. Beim Abmelden geräumt wie die Kopien, die er zeigt. */
export const OFFLINE_MODE_KEY = 'rookhub_offline_mode';

/**
 * Will der Nutzer nur mit den gespeicherten Kopien arbeiten? Gedacht für schlechtes Netz: Das Gerät gilt dann als online, und
 * jede Seite wartet auf Antworten, die spät oder nie kommen. An heißt: Liste, Ansicht und Trainer der Repertoires fragen den
 * Server gar nicht erst. Jedes Mal aus dem Speicher gelesen, damit Abmelden und andere Tabs sofort gelten.
 */
export function isOfflineMode(): boolean {
  return readRaw(localStore(), OFFLINE_MODE_KEY) === '1';
}

export function setOfflineMode(on: boolean): void {
  if (on) writeRaw(localStore(), OFFLINE_MODE_KEY, '1'); else removeKey(localStore(), OFFLINE_MODE_KEY);
}
