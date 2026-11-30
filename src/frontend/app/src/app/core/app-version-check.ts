/**
 * Server-Version nachsehen, ohne den Service Worker (U1, „Seite nicht gefunden“ prüft die Server-Version): das vom Build
 * erzeugte Versions-Asset (`scripts/changelog-json.mjs` → `/assets/version.json`, nur `{ version }`, wenige Byte — nicht
 * das 2-MB-Changelog, Gegenlesung GF-R2) frisch holen. `cache: 'no-store'` umgeht den HTTP-Zwischenspeicher, `ngsw-bypass`
 * den Service Worker (er lieferte sonst den Stand der alten Fassung).
 */
export const SERVER_VERSION_URL = '/assets/version.json?ngsw-bypass=1';
/** @deprecated Alter Name; die Prüfung liest seit GF-R2 `version.json`. */
export const SERVER_CHANGELOG_URL = SERVER_VERSION_URL;

/** Höchstens so lange auf die Antwort warten — danach gilt „nichts gefunden“ (normale Nicht-gefunden-Seite). */
export const SERVER_VERSION_TIMEOUT_MS = 5000;

/** `a` neuer als `b`? Dreiteilig numerisch (`0.936.0` > `0.935.12`); Unlesbares ist nie neuer. */
export function isNewerVersion(a: string, b: string): boolean {
  const parse = (v: string) => /^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null;
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] > y[i];
  }
  return false;
}

/** Version des Servers aus `version.json`, `null` bei jedem Fehler (offline, 404, SPA-Rückfall statt JSON, Zeitlimit). */
export async function fetchServerVersion(
  fetcher: typeof fetch = (...args) => fetch(...args), timeoutMs = SERVER_VERSION_TIMEOUT_MS): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); });
  const load = (async () => {
    try {
      const res = await fetcher(SERVER_VERSION_URL, { cache: 'no-store' });
      if (!res.ok) return null;
      const body: unknown = await res.json();
      const top = body && typeof body === 'object' ? (body as { version?: unknown }).version : null;
      return typeof top === 'string' ? top : null;
    } catch {
      return null;
    }
  })();
  try {
    return await Promise.race([load, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Höchstens so lange wartet die Host-Probe auf `version.json` — danach gilt der Host als nicht erreichbar. */
export const HOST_PROBE_TIMEOUT_MS = 4000;

/**
 * Antwortet der Host überhaupt (Frontend-nginx bzw. Proxy davor)? Holt `version.json` am Service Worker und am
 * HTTP-Zwischenspeicher vorbei. JEDE HTTP-Antwort zählt als erreichbar — auch eine 502 des Proxys, solange der
 * Frontend-Container beim Deploy selbst neu startet; nur Netzfehler (Status 0, DNS/VPN/Internet weg) und das Zeitlimit
 * heißen „Host weg“. Unterscheidet für den `ServerRestartService` „Backend startet neu“ von „Server nicht erreichbar“.
 */
export async function isHostReachable(
  fetcher: typeof fetch = (...args) => fetch(...args), timeoutMs = HOST_PROBE_TIMEOUT_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), timeoutMs); });
  const load = (async () => {
    try {
      const res = await fetcher(SERVER_VERSION_URL, { cache: 'no-store' });
      return res.status > 0;
    } catch {
      return false;
    }
  })();
  try {
    return await Promise.race([load, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
