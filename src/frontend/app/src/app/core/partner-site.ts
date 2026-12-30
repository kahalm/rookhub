/**
 * RookHub und die Turnierseite sind zwei Oberflaechen desselben Kontos auf zwei Adressen.
 * Welche die jeweils andere ist, leitet sich aus dem HOST ab statt aus einer Build-Variablen —
 * so stimmt es auf Dev und Prod ohne zwei Konfigurationen:
 *
 *   rookhub.org                   ↔ tournament.oberschmid.homes   (Hauptadresse seit 1.189.0)
 *   rookhub.oberschmid.homes      ↔ tournament.oberschmid.homes   (alte Adresse, gilt weiter)
 *   rookhub-dev.oberschmid.homes  ↔ turnier-dev.oberschmid.homes
 *
 * <b>Warum die beiden Seiten verschieden heissen:</b> Prod hat die Turnierseite unter
 * `tournament` bekommen, Dev laeuft weiter unter `turnier-dev`. Die Zuordnung steht deshalb als
 * TABELLE da und nicht als Regel — eine Regel muesste sich eine der beiden Schreibweisen
 * ausdenken. Als Turnierseite ERKANNT werden alle vier Schreibweisen, damit ein alter Link
 * (`turnier.…`) weiter funktioniert; wer Dev auf `tournament-dev` umstellt, muss hier nichts
 * aendern ausser dem einen Eintrag.
 *
 * Steht die App woanders (localhost, IP, Vorschau-Build), gibt es keinen Partner — der Sprung
 * wird dann gar nicht angeboten, statt auf eine geratene Adresse zu zeigen.
 */
export type SiteKind = 'rookhub' | 'turnier';

/** Oeffentliche Hauptadresse von RookHub (Prod). Gleich `LANDING_SITE_URL` (canonical, Sitemap): core/ importiert nichts aus
 *  features/, und landing-content.ts muss ohne Importe bleiben — partner-site.spec.ts haelt beide gleich. */
export const PUBLIC_SITE_URL = 'https://rookhub.org';
/** Alte Adresse: bleibt voll benutzbar (installierte Apps, RepCheck, gespeicherte Links), wird nur nirgends mehr beworben. */
export const LEGACY_SITE_URL = 'https://rookhub.oberschmid.homes';
/** RookHub auf der eigenen Domain. Die Schwesterseiten liegen weiter unter der Familien-Domain. */
const PUBLIC_HOSTS = new Set(['rookhub.org', 'www.rookhub.org']);
const FAMILY_ROOKHUB_HOST = 'rookhub.oberschmid.homes';

/** Host fuer die Tabellen unten: rookhub.org steht an der Stelle von rookhub.oberschmid.homes in der Familie. */
export function familyHost(host: string): string {
  return PUBLIC_HOSTS.has(host.toLowerCase()) ? FAMILY_ROOKHUB_HOST : host;
}

/**
 * Herkunft fuer Links, die man weitergibt (Teilen, QR-Code): auf der alten Adresse schon die neue Hauptadresse, sonst
 * (Dev, localhost, Schwesterseiten, fremde Instanzen) die eigene.
 */
export function publicOrigin(origin: string = location.origin): string {
  return origin === LEGACY_SITE_URL || origin === 'https://www.rookhub.org' ? PUBLIC_SITE_URL : origin;
}

/** sessionStorage: kam dieser Tab von der alten Adresse? */
const LEGACY_HOME_KEY = 'rookhub_home_legacy';

/**
 * Merkt sich beim Start, ob der Tab von der ALTEN Adresse kam. Der Rueckweg fuehrt dann dorthin statt nach rookhub.org:
 * die installierte Android-App kennt nur die alte Adresse (sonst Adressleiste), und Offline-Inhalte und Einstellungen
 * liegen im Speicher der Adresse, auf der man gerade war.
 */
export function rememberRookHubHome(referrer: string): void {
  try {
    if (referrer.startsWith(LEGACY_SITE_URL + '/')) sessionStorage.setItem(LEGACY_HOME_KEY, '1');
    else if (referrer.startsWith(PUBLIC_SITE_URL + '/')) sessionStorage.removeItem(LEGACY_HOME_KEY);
  } catch { /* Speicher gesperrt: dann gilt die Hauptadresse */ }
}

/** Basis-URL aus einer der Tabellen; das Prod-RookHub heisst nach aussen rookhub.org (Ausnahme siehe oben). */
function outward(url: string): string {
  if (url !== LEGACY_SITE_URL) return url;
  try {
    if (sessionStorage.getItem(LEGACY_HOME_KEY) === '1') return LEGACY_SITE_URL;
  } catch { /* wie oben */ }
  return PUBLIC_SITE_URL;
}

/**
 * Feste Liste der Prod-Oberflaechen, zwischen denen ein Sprung die DOMAIN wechselt (rookhub.org ↔ *.oberschmid.homes).
 * Dort gibt es kein gemeinsames Cookie, die Anmeldung reist ueber `HandoffService` mit Pruefwert. In der Adresse steht
 * nur der SCHLUESSEL — das Ziel kommt immer aus dieser Liste, nie aus einer mitgegebenen Adresse oder dem Host-Kopf.
 */
const CROSS_SITES: Readonly<Record<string, string>> = {
  org: PUBLIC_SITE_URL,
  rookhub: LEGACY_SITE_URL,
  tournament: 'https://tournament.oberschmid.homes',
  turnier: 'https://turnier.oberschmid.homes',
  leaguehub: 'https://leaguehub.oberschmid.homes',
  kidhub: 'https://kidhub.oberschmid.homes',
  clubhub: 'https://clubhub.oberschmid.homes',
};

/** Adresse zu einem Schluessel der Liste, sonst `null`. */
export function crossSiteUrl(key: string | null): string | null {
  return key && Object.hasOwn(CROSS_SITES, key) ? CROSS_SITES[key] : null;
}

/** Schluessel der Oberflaeche `from`, wenn der Weg nach `to` (Herkunft) die Domain wechselt — sonst `null`. */
export function crossSiteKey(from: string, to: string): string | null {
  const known = Object.entries(CROSS_SITES);
  const source = known.find(([, url]) => url === from);
  const target = known.find(([, url]) => url === to);
  return source && target && (from === PUBLIC_SITE_URL) !== (to === PUBLIC_SITE_URL) ? source[0] : null;
}

/** Alle Label, unter denen die Turnierseite erreichbar ist. */
const TOURNAMENT_LABELS = new Set(['turnier', 'tournament', 'turnier-dev', 'tournament-dev']);
const ROOKHUB_LABELS = new Set(['rookhub', 'rookhub-dev']);
/**
 * KidHub, die Kinderseite: KEINE Partnerseite (kein Sprung, kein Konto), teilt aber die
 * Anzeige-Einstellungen. Ohne diesen Eintrag las KidHub das Sprach-Cookie, durfte es aber nicht
 * schreiben — eine dort getroffene Wahl verlor beim naechsten Laden gegen das Cookie von RookHub.
 */
const KIDHUB_LABELS = new Set(['kidhub', 'kidhub-dev']);
/** LeagueHub (Aufstellungs-Prognosen der Tiroler Ligen): wie KidHub keine Partnerseite, teilt aber die Anzeige-Einstellungen. */
const LEAGUEHUB_LABELS = new Set(['leaguehub', 'leaguehub-dev']);
/** ClubHub (Kartei der Kinder und Jugendlichen): wie LeagueHub keine Partnerseite, teilt aber die Anzeige-Einstellungen. */
const CLUBHUB_LABELS = new Set(['clubhub', 'clubhub-dev']);

/** Welche Seite gehoert zu welcher — die Tabelle, nicht geraten. */
const PARTNER: Record<string, string> = {
  'rookhub': 'tournament',        // Prod
  'rookhub-dev': 'turnier-dev',   // Dev
  'tournament': 'rookhub',
  'turnier': 'rookhub',
  'tournament-dev': 'rookhub-dev',
  'turnier-dev': 'rookhub-dev',
};

/** Erste Label-Komponente des Hosts, sofern sie zu einer der beiden Seiten passt. */
export function siteKindOf(host: string = location.hostname): SiteKind | null {
  const first = familyHost(host).split('.')[0];
  if (ROOKHUB_LABELS.has(first)) return 'rookhub';
  if (TOURNAMENT_LABELS.has(first)) return 'turnier';
  return null;
}

/**
 * Basis-URL der Schwesterseite (ohne abschliessenden Schraegstrich) — `null`, wenn der aktuelle
 * Host keiner der beiden Seiten entspricht.
 */
export function partnerSiteUrl(host: string = location.hostname, protocol: string = location.protocol): string | null {
  const parts = familyHost(host).split('.');
  const other = PARTNER[parts[0]];
  if (!other || parts.length < 2) return null;
  return outward(`${protocol}//${[other, ...parts.slice(1)].join('.')}`);
}

/** Welches LeagueHub zu welchem RookHub gehört (Prod ↔ Prod, Dev ↔ Dev). */
const LEAGUEHUB_FOR: Record<string, string> = { 'rookhub': 'leaguehub', 'rookhub-dev': 'leaguehub-dev' };

/**
 * Basis-URL von LeagueHub zu diesem RookHub (ohne abschließenden Schrägstrich) — für den Sprung „In die
 * Vereins-Datenbank" auf der Partieseite. `null` außerhalb von RookHub (localhost, IP, andere Seiten): dann gibt es den
 * Menüpunkt nicht, statt auf eine geratene Adresse zu zeigen.
 */
export function leagueHubUrl(host: string = location.hostname, protocol: string = location.protocol): string | null {
  const parts = familyHost(host).split('.');
  const other = LEAGUEHUB_FOR[parts[0]];
  if (!other || parts.length < 2) return null;
  return `${protocol}//${[other, ...parts.slice(1)].join('.')}`;
}

/** Welches ClubHub zu welchem RookHub gehört (Prod ↔ Prod, Dev ↔ Dev). */
const CLUBHUB_FOR: Record<string, string> = { 'rookhub': 'clubhub', 'rookhub-dev': 'clubhub-dev' };

/** Basis-URL von ClubHub zu diesem RookHub (Menüpunkt „ClubHub“) — `null` außerhalb von RookHub, wie {@link leagueHubUrl}. */
export function clubHubUrl(host: string = location.hostname, protocol: string = location.protocol): string | null {
  const parts = familyHost(host).split('.');
  const other = CLUBHUB_FOR[parts[0]];
  if (!other || parts.length < 2) return null;
  return `${protocol}//${[other, ...parts.slice(1)].join('.')}`;
}

/** Der Rückweg: welches RookHub zu diesem LeagueHub gehört (für Links auf „Meine Partien"). */
export function rookHubUrlForLeagueHub(host: string = location.hostname, protocol: string = location.protocol): string | null {
  const parts = host.split('.');
  const other = Object.entries(LEAGUEHUB_FOR).find(([, lh]) => lh === parts[0])?.[0];
  if (!other || parts.length < 2) return null;
  return outward(`${protocol}//${[other, ...parts.slice(1)].join('.')}`);
}

/** Welches RookHub zu welcher Oberflaeche gehoert (Prod ↔ Prod, Dev ↔ Dev) — dort liegt das Konto (Profil, Konto loeschen). */
const ROOKHUB_FOR: Record<string, string> = {
  'tournament': 'rookhub', 'turnier': 'rookhub', 'tournament-dev': 'rookhub-dev', 'turnier-dev': 'rookhub-dev',
  'kidhub': 'rookhub', 'kidhub-dev': 'rookhub-dev',
  'leaguehub': 'rookhub', 'leaguehub-dev': 'rookhub-dev',
  'clubhub': 'rookhub', 'clubhub-dev': 'rookhub-dev',
};

/**
 * Basis-URL des RookHub zu dieser Oberflaeche (ohne abschliessenden Schraegstrich) — fuer den Weg zur Konto-Loeschung,
 * die es nur in RookHubs Profil gibt (Codereview UX-023). `null` auf RookHub selbst und ausserhalb der Familie
 * (localhost, IP): dann gibt es keinen Link, statt auf eine geratene Adresse zu zeigen.
 */
export function accountHomeUrl(host: string = location.hostname, protocol: string = location.protocol): string | null {
  const parts = host.split('.');
  const other = ROOKHUB_FOR[parts[0]];
  if (!other || parts.length < 2) return null;
  return outward(`${protocol}//${[other, ...parts.slice(1)].join('.')}`);
}

/**
 * Domaene fuer Cookies, die sich die Oberflaechen teilen sollen (z. B. Design-Modus, Sprache — KidHub, LeagueHub und ClubHub eingeschlossen):
 * `.oberschmid.homes` fuer `rookhub-dev.oberschmid.homes`. `null`, wenn der Host keine der beiden
 * Seiten ist — auf einer IP oder localhost gibt es keine gemeinsame Elterndomaene, und ein Cookie
 * darauf zu setzen wuerde stillschweigend nichts tun.
 */
export function sharedCookieDomain(host: string = location.hostname): string | null {
  // rookhub.org: keine Schwesterseite unter derselben Domain (die Elterndomaene waere „.org“) — Einstellungen nur lokal.
  if (PUBLIC_HOSTS.has(host.toLowerCase())) return null;
  const first = host.split('.')[0];
  if (!siteKindOf(host) && !KIDHUB_LABELS.has(first) && !LEAGUEHUB_LABELS.has(first) && !CLUBHUB_LABELS.has(first)) return null;
  const parts = host.split('.');
  return parts.length >= 2 ? '.' + parts.slice(1).join('.') : null;
}
