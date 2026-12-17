/**
 * Am Service Worker vorbei laden. Der ngsw fasst Anfragen mit `ngsw-bypass` nicht an: Solange er eine neue Fassung noch
 * nicht fertig geladen hat, liefert er jede normale Navigation aus der ALTEN, auch nach einem Neuladen. Mit dem Parameter
 * kommt die Seite vom Server; Registrierung, Push-Anmeldung und alle Offline-Daten bleiben unberührt.
 */
const MARK = /([?&])ngsw-bypass=1(&|(?=#|$))/;

/** Dieselbe Adresse, einmal am Service Worker vorbei. */
export function withSwBypass(href: string): string {
  const [, page, hash] = /^([^#]*)(.*)$/s.exec(href)!;
  return `${page}${page.includes('?') ? '&' : '?'}ngsw-bypass=1${hash}`;
}

/** Die Adresse ohne den Parameter; unverändert, wenn er fehlt. */
export function withoutSwBypass(href: string): string {
  return href.replace(MARK, (_all, before: string, after: string) => (after ? before : ''));
}

/** Nimmt den Parameter aus der Adressleiste, sonst ginge auch jedes spätere Neuladen (offline!) am Service Worker vorbei. */
function consumeSwBypass(): boolean {
  const href = document.location.href;
  const clean = withoutSwBypass(href);
  if (clean === href) return false;
  history.replaceState(history.state, '', clean);
  return true;
}

/**
 * Wurde dieser Tab am Service Worker vorbei geladen? Dann kennt der Service Worker noch die Texte der alten Fassung:
 * `app.config.ts` holt die Sprachdateien in diesem Tab ebenfalls vom Server.
 */
export const LOADED_PAST_SW = consumeSwBypass();
