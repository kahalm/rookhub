/** Feste Engine je Live-Brett: gemerkt je Gerät, NICHT in Adresse/geteilter Ansicht. */
export const LIVE_PINS_KEY = 'rookhub_live_engines';
/** So viele Zuordnungen bleiben gemerkt (die ältesten fallen heraus). */
export const LIVE_PINS_MAX = 60;
/** Kennung von Stockfish im Browser (wie am Analysebrett). */
export const BROWSER_ENGINE = 'wasm';
/** Kennung einer Engine aus einem Engine-Link (1.133.0): `share:<Marke>` — nie gemerkt, gilt nur im Tab. */
export const SHARED_ENGINE_PREFIX = 'share:';

export function isSharedPin(pin: LivePin): boolean { return pin.id.startsWith(SHARED_ENGINE_PREFIX); }
export function sharedToken(pin: LivePin): string { return pin.id.slice(SHARED_ENGINE_PREFIX.length); }

/** Gewählte Engine. Der Name ist der Rückfall: ein neu angemeldeter Provider bekommt eine neue Kennung. */
export interface LivePin { id: string; name: string; }
export type LivePins = Record<string, LivePin>;

/** Wozu eine Zuordnung gehört: zur Partie und — in einer Ansicht, die einem Spieler folgt — zusätzlich zu ihm (FIDE-ID). */
export interface LivePinTarget { roundId: string | null; gameId: string; fide: string | null; }

function keysOf(t: LivePinTarget): string[] {
  const game = `g:${t.roundId ?? ''}.${t.gameId}`;
  return t.fide ? [game, `f:${t.fide}`] : [game];
}

export function readPins(): LivePins {
  try {
    const raw = JSON.parse(localStorage.getItem(LIVE_PINS_KEY) ?? '{}') as Record<string, Partial<LivePin> | null> | null;
    const out: LivePins = {};
    for (const [k, v] of Object.entries(raw ?? {})) {
      if (typeof v?.id === 'string' && v.id && !v.id.startsWith(SHARED_ENGINE_PREFIX)) out[k] = { id: v.id, name: typeof v.name === 'string' ? v.name : '' };
    }
    return out;
  } catch { return {}; }
}

export function writePins(pins: LivePins): void {
  try { localStorage.setItem(LIVE_PINS_KEY, JSON.stringify(pins)); } catch { /* gesperrter Speicher: gilt bis zum Neuladen */ }
}

/** Engine dieses Bretts: die der Partie, sonst die des verfolgten Spielers (so wandert sie in die nächste Runde mit). */
export function pinFor(pins: LivePins, t: LivePinTarget): LivePin | null {
  for (const k of keysOf(t)) if (pins[k]) return pins[k];
  return null;
}

/** Zuordnung setzen (`null` = keine) — neueste hinten, höchstens {@link LIVE_PINS_MAX}. */
export function withPin(pins: LivePins, t: LivePinTarget, pin: LivePin | null): LivePins {
  const keys = keysOf(t);
  const rest = Object.entries(pins).filter(([k]) => !keys.includes(k));
  if (pin) rest.push(...keys.map((k): [string, LivePin] => [k, pin]));
  return Object.fromEntries(rest.slice(-LIVE_PINS_MAX));
}
