/**
 * Eigener Speicherbereich für „Als Nutzer ansehen“.
 *
 * Fast alle Seiten legen ihren Stand selbst im localStorage ab, unter festen Schlüsseln und ohne Konto. Damit beim Ansehen
 * eines anderen Kontos nichts zwischen beiden wandert, bekommt das angesehene Konto seinen EIGENEN Bereich: solange die
 * Ansicht läuft, liefert `localStorage` für alles mit Kontobezug ({@link isAccountKey}) die Werte aus `rookhub_view:…`.
 * Der Gerätestand des eigenen Kontos bleibt liegen, wo er ist — unsichtbar, unverändert und ohne dass etwas umgeräumt
 * oder zurückgespielt werden müsste. Am Ende fällt der Bereich weg ({@link dropAccountView}).
 *
 * - `device`: Einstieg in RookHub, gilt für alle Tabs → der Bereich liegt im localStorage.
 * - `tab`: Ansicht aus einem Sprung, gilt nur in diesem Tab → der Bereich liegt im sessionStorage und endet mit ihm.
 *
 * Alles ohne Kontobezug (Sprache, Design, Sitzung, die konto-gestempelten Warteschlangen) läuft unverändert durch.
 * Reine Funktionen ohne Angular; geschaltet wird allein in `SessionStore`.
 */
import { clearedOnLogout } from './local-storage-keys';
import { SNAPSHOT_KEY, SYNCED_UI_PREF_KEYS } from './ui-prefs-sync';
import { keysWithPrefix, localStore, readRaw, removeKey, sessionStore, writeRaw } from './local-json-store';

export type AccountView = 'device' | 'tab';

const PREFIX = 'rookhub_view:';
/** Welchem Konto die abgeglichenen Vorgaben am Gerät gehören ({@link claimPrefsFor}). */
const OWNER_KEY = 'rookhub_prefs_owner';
const SOLVE_MODES_KEY = 'rookhub_solve_modes';

/** Vorgaben des Kontos, die als Gerätevorliebe das Abmelden überstehen, aber mit dem Profil abgeglichen werden. */
const PROFILE_KEYS = new Set<string>([
  ...SYNCED_UI_PREF_KEYS, SOLVE_MODES_KEY, 'rookhub_board_theme', 'rookhub_piece_set', 'rookhub_move_notation',
  'rookhub_book_puzzle_config',
]);

/** Hat der Schlüssel Kontobezug? */
export function isAccountKey(key: string): boolean {
  return PROFILE_KEYS.has(key) || clearedOnLogout(key);
}

/** Der localStorage, wie ihn die Seiten während einer Ansicht sehen. */
class ViewStorage implements Storage {
  constructor(private readonly real: Storage, private readonly area: Storage) {}

  private keys(): string[] {
    const own: string[] = [];
    for (let i = 0; i < this.real.length; i++) {
      const k = this.real.key(i);
      if (k && !k.startsWith(PREFIX) && !isAccountKey(k)) own.push(k);
    }
    return [...own, ...keysWithPrefix(this.area, PREFIX).map(k => k.slice(PREFIX.length)).filter(k => k)];
  }

  get length(): number { return this.keys().length; }
  key(index: number): string | null { return this.keys()[index] ?? null; }
  getItem(key: string): string | null { return isAccountKey(key) ? this.area.getItem(PREFIX + key) : this.real.getItem(key); }
  setItem(key: string, value: string): void {
    if (isAccountKey(key)) this.area.setItem(PREFIX + key, value); else this.real.setItem(key, value);
  }
  removeItem(key: string): void {
    if (isAccountKey(key)) this.area.removeItem(PREFIX + key); else this.real.removeItem(key);
  }
  clear(): void { for (const k of this.keys()) this.removeItem(k); }
}

let active: { view: AccountView; real: Storage; original: PropertyDescriptor | undefined } | null = null;

/** Der Speicher des Geräts — auch während eine Ansicht läuft. */
export function deviceStorage(): Storage | null { return active?.real ?? localStore(); }

const areaOf = (view: AccountView) => view === 'tab' ? sessionStore() : deviceStorage();

/**
 * Auf den Bereich der Ansicht umschalten bzw. (`null`) zurück auf das Gerät. `false` = der Browser lässt sich nicht
 * umschalten; dann gilt weiter der Gerätespeicher.
 */
export function showAccountView(view: AccountView | null): boolean {
  if ((active?.view ?? null) === view) return true;
  if (active) {
    const { original } = active;
    if (original) Object.defineProperty(window, 'localStorage', original);
    else delete (window as { localStorage?: Storage }).localStorage;
    active = null;
  }
  if (!view) return true;
  const real = localStore();
  const area = areaOf(view);
  if (!real || !area) return false;
  if (view === 'device' && readRaw(area, PREFIX) === null) {
    // Der Einstieg hat noch keinen eigenen Bereich angelegt: was an abgeglichenen Vorgaben im Gerätespeicher steht, ist
    // keinem Konto sicher zuzuordnen. Es kommt nach der Rückkehr aus dem Profil.
    dropSyncedPrefs();
    writeRaw(area, PREFIX, '1');
  }
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
  const storage = new ViewStorage(real, area);
  try {
    Object.defineProperty(window, 'localStorage', { configurable: true, enumerable: true, get: () => storage });
  } catch { return false; }
  active = { view, real, original };
  return true;
}

/** Leeren Bereich für eine neue Ansicht anlegen. `false` = nicht schreibbar. */
export function prepareAccountView(view: AccountView): boolean {
  dropAccountView(view);
  return writeRaw(areaOf(view), PREFIX, '1');
}

/** Den Bereich einer beendeten Ansicht löschen. */
export function dropAccountView(view: AccountView): void {
  const area = areaOf(view);
  for (const k of keysWithPrefix(area, PREFIX)) removeKey(area, k);
}

/** Mit dem Profil abgeglichene Vorgaben vom Gerät nehmen — das nächste Laden des Profils bringt die des Kontos. */
function dropSyncedPrefs(): void {
  for (const k of [...SYNCED_UI_PREF_KEYS, SNAPSHOT_KEY, SOLVE_MODES_KEY]) removeKey(localStore(), k);
}

/**
 * Eine Anmeldung gilt an diesem Gerät: gehören die abgeglichenen Vorgaben einem ANDEREN Konto, fallen sie weg, statt in
 * das Profil dieses Kontos zu gehen. Ohne Besitzer (nur als Gast benutzt) übernimmt sie das Konto.
 */
export function claimPrefsFor(userId: number): void {
  const owner = readRaw(localStore(), OWNER_KEY);
  if (owner === String(userId)) return;
  if (owner !== null) dropSyncedPrefs();
  writeRaw(localStore(), OWNER_KEY, String(userId));
}
