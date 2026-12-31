import { localStore, readJson, writeJson } from '../../core/local-json-store';
import { ChosenKeys, SHORTCUTS, applyChosenKeys, parseChosenKeys } from './shortcuts';

/** Selbst gewählte Tasten, nur die geänderten: `{"hint":"t"}`. Wandert mit dem Konto (`ui-prefs-sync.ts`). */
const SHORTCUTS_KEY = 'rookhub_shortcuts';

const stored = (): Record<string, unknown> => {
  const v = readJson<Record<string, unknown>>(localStore(), SHORTCUTS_KEY);
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
};

export function loadChosenKeys(): void { applyChosenKeys(parseChosenKeys(stored())); }

/** Aktionen, die diese Fassung nicht kennt, bleiben stehen. Auch „alles Vorgabe“ wird geschrieben: das Konto kennt kein Löschen. */
export function saveChosenKeys(chosen: ChosenKeys): void {
  const known = new Set<string>(SHORTCUTS.map(s => s.id));
  const foreign = Object.fromEntries(Object.entries(stored()).filter(([id]) => !known.has(id)));
  writeJson(localStore(), SHORTCUTS_KEY, { ...foreign, ...chosen });
  applyChosenKeys(chosen);
}
