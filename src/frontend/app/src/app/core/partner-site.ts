/**
 * RookHub und die Turnierseite sind zwei Oberflaechen desselben Kontos auf zwei Adressen.
 * Welche die jeweils andere ist, leitet sich aus dem HOST ab statt aus einer Build-Variablen —
 * so stimmt es auf Dev und Prod ohne zwei Konfigurationen:
 *
 *   rookhub.org                   ↔ tournament.rookhub.org        (Hauptadressen, sobald ORG_SISTERS_LIVE)
 *   rookhub.oberschmid.homes      ↔ tournament.oberschmid.homes   (alte Adressen, gelten weiter)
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
 *
 * Das Vorrendern (`scripts/prerender-landing.mjs`) laedt diese Datei direkt in Node: keine Importe, nur loeschbare
 * TS-Syntax (kein `enum`), `location` nur in Vorgabewerten. Ein Verstoss faellt erst dort auf, nicht in `ng build`.
 */
export type SiteKind = 'rookhub' | 'turnier';

/** Jede der fuenf Oberflaechen (dieselben Werte wie `LegalSiteKind`). */
export type Surface = SiteKind | 'leaguehub' | 'kidhub' | 'clubhub';

/**
 * DER Schalter fuer den Umzug der Schwesterseiten auf *.rookhub.org. Solange `false`, fuehrt von den bestehenden
 * Adressen nichts auf die neuen (kein Link, kein Sprung, kein Umzugshinweis) — DNS und Proxy stehen noch nicht.
 * ERKANNT werden die neuen Hosts immer, damit sie sich vorher testen lassen. Umlegen = nur diese Zeile.
 */
export const ORG_SISTERS_LIVE: boolean = false;

/** Oeffentliche Hauptadresse von RookHub (Prod). Gleich `LANDING_SITE_URL` (canonical, Sitemap): core/ importiert nichts aus
 *  features/, und landing-content.ts muss ohne Importe bleiben — partner-site.spec.ts haelt beide gleich. */
export const PUBLIC_SITE_URL = 'https://rookhub.org';
/** Alte Adresse: bleibt voll benutzbar (installierte Apps, RepCheck, gespeicherte Links), wird nur nirgends mehr beworben. */
export const LEGACY_SITE_URL = 'https://rookhub.oberschmid.homes';
/** Alte Adressen der Schwesterseiten (Prod); wie {@link LEGACY_SITE_URL} bleiben sie ohne Weiterleitung benutzbar. */
const LEGACY_SISTER_URLS = {
  turnier: 'https://tournament.oberschmid.homes',
  leaguehub: 'https://leaguehub.oberschmid.homes',
  kidhub: 'https://kidhub.oberschmid.homes',
  clubhub: 'https://clubhub.oberschmid.homes',
} as const;
/** Hauptadresse jeder Oberflaeche (Prod) — unabhaengig vom Schalter; wer verlinkt, nimmt {@link movedSiteUrl}. */
export const ORG_SITE_URLS: Readonly<Record<Surface, string>> = {
  rookhub: PUBLIC_SITE_URL,
  turnier: 'https://tournament.rookhub.org',
  leaguehub: 'https://league.rookhub.org',
  kidhub: 'https://kid.rookhub.org',
  clubhub: 'https://club.rookhub.org',
};
const WWW_SITE_URL = 'https://www.rookhub.org';
const ORG_DOMAIN = 'rookhub.org';
const FAMILY_ROOKHUB_HOST = 'rookhub.oberschmid.homes';

/** Alte Adresse → neue. Auch die alte Schreibweise `turnier`. */
const MOVED: ReadonlyMap<string, string> = new Map([
  [LEGACY_SITE_URL, PUBLIC_SITE_URL],
  ['https://turnier.oberschmid.homes', ORG_SITE_URLS.turnier],
  ...(Object.keys(LEGACY_SISTER_URLS) as (keyof typeof LEGACY_SISTER_URLS)[])
    .map((k): [string, string] => [LEGACY_SISTER_URLS[k], ORG_SITE_URLS[k]]),
]);

/**
 * Hosts unter rookhub.org → ihre Stelle in der Familie. Ganze Hosts, keine Label-Regel: `league`, `kid` und `club`
 * sind so kurz, dass sie auch auf fremden Domains vorkommen (club.example.com ist nicht ClubHub).
 */
const ORG_HOSTS: ReadonlyMap<string, string> = new Map([
  [ORG_DOMAIN, FAMILY_ROOKHUB_HOST],
  ['www.' + ORG_DOMAIN, FAMILY_ROOKHUB_HOST],
  ...(Object.keys(LEGACY_SISTER_URLS) as (keyof typeof LEGACY_SISTER_URLS)[])
    .map((k): [string, string] => [new URL(ORG_SITE_URLS[k]).hostname, new URL(LEGACY_SISTER_URLS[k]).hostname]),
]);

/** Host fuer die Tabellen unten: die Adressen unter rookhub.org stehen an der Stelle ihrer alten Adresse in der Familie. */
export function familyHost(host: string): string {
  return ORG_HOSTS.get(host.toLowerCase()) ?? host;
}

/** Label des Hosts in der Familie. Ein unbekannter Name unter rookhub.org gehoert zu keiner Oberflaeche. */
function familyParts(host: string): string[] {
  const family = familyHost(host);
  return family.toLowerCase().endsWith('.' + ORG_DOMAIN) ? [''] : family.split('.');
}

/**
 * Neue Hauptadresse zu einer ALTEN (Herkunft, ohne Schraegstrich) — `null`, wenn `origin` keine alte Prod-Adresse ist
 * oder der Umzug dieser Seite noch nicht gilt (Schwesterseiten: {@link ORG_SISTERS_LIVE}). Grundlage des Umzugshinweises.
 */
export function movedSiteUrl(origin: string = location.origin, live = ORG_SISTERS_LIVE): string | null {
  return live || origin === LEGACY_SITE_URL ? MOVED.get(origin) ?? null : null;
}

/**
 * Herkunft fuer Links, die man weitergibt (Teilen, QR-Code): auf einer alten Adresse schon die neue Hauptadresse, sonst
 * (Dev, localhost, fremde Instanzen, Schwesterseiten vor dem Umzug) die eigene.
 */
export function publicOrigin(origin: string = location.origin, live = ORG_SISTERS_LIVE): string {
  return origin === WWW_SITE_URL ? PUBLIC_SITE_URL : movedSiteUrl(origin, live) ?? origin;
}

/** sessionStorage: kam dieser Tab von der alten Adresse? */
const LEGACY_HOME_KEY = 'rookhub_home_legacy';

/**
 * Merkt sich beim Start, ob der Tab von der ALTEN Adresse kam. Der Rueckweg fuehrt dann dorthin statt nach rookhub.org:
 * die Android-App vor 1.3.0 kennt nur die alte Adresse (sonst Adressleiste), und Offline-Inhalte und Einstellungen
 * liegen im Speicher der Adresse, auf der man gerade war.
 */
export function rememberRookHubHome(referrer: string): void {
  try {
    if (referrer.startsWith(LEGACY_SITE_URL + '/')) sessionStorage.setItem(LEGACY_HOME_KEY, '1');
    else if (referrer.startsWith(PUBLIC_SITE_URL + '/')) sessionStorage.removeItem(LEGACY_HOME_KEY);
  } catch { /* Speicher gesperrt: dann gilt die Hauptadresse */ }
}

/** Rueckweg nach RookHub: das Prod-RookHub heisst nach aussen rookhub.org — ausser der Tab kam von der alten Adresse
 *  (siehe oben). Von *.rookhub.org aus IMMER rookhub.org: die neuen Adressen haben keine Apps auf der alten Domain. */
function homeward(url: string, host: string): string {
  if (ORG_HOSTS.has(host.toLowerCase())) return PUBLIC_SITE_URL;
  if (url !== LEGACY_SITE_URL) return url;
  try {
    if (sessionStorage.getItem(LEGACY_HOME_KEY) === '1') return LEGACY_SITE_URL;
  } catch { /* wie oben */ }
  return PUBLIC_SITE_URL;
}

/** Sprung von RookHub zu einer Schwesterseite: von rookhub.org auf die neue Adresse, sobald sie gilt. Von der alten
 *  RookHub-Adresse (installierte App) bleibt es bei der alten — kein Domainwechsel. */
function sisterward(url: string, host: string, live: boolean): string {
  return live && ORG_HOSTS.has(host.toLowerCase()) ? MOVED.get(url.replace(/^http:/, 'https:')) ?? url : url;
}

/**
 * Feste Liste der Prod-Oberflaechen, zwischen denen ein Sprung die DOMAIN wechseln kann (*.rookhub.org ↔
 * *.oberschmid.homes). Dort gibt es kein gemeinsames Cookie, die Anmeldung reist ueber `HandoffService` mit Pruefwert.
 * In der Adresse steht nur der SCHLUESSEL — das Ziel kommt immer aus dieser Liste, nie aus einer mitgegebenen Adresse
 * oder dem Host-Kopf. Schluessel bleiben, wie sie sind: aeltere Fassungen der Gegenseite muessen sie kennen.
 */
const CROSS_SITES: Readonly<Record<string, string>> = {
  org: PUBLIC_SITE_URL,
  'tournament-org': ORG_SITE_URLS.turnier,
  'league-org': ORG_SITE_URLS.leaguehub,
  'kid-org': ORG_SITE_URLS.kidhub,
  'club-org': ORG_SITE_URLS.clubhub,
  rookhub: LEGACY_SITE_URL,
  tournament: LEGACY_SISTER_URLS.turnier,
  turnier: 'https://turnier.oberschmid.homes',
  leaguehub: LEGACY_SISTER_URLS.leaguehub,
  kidhub: LEGACY_SISTER_URLS.kidhub,
  clubhub: LEGACY_SISTER_URLS.clubhub,
};

/** Ist diese Herkunft eine unserer Prod-Adressen (alt oder neu)? */
export function isProdSite(origin: string): boolean {
  return Object.values(CROSS_SITES).includes(origin);
}

/** Registrierbare Domain einer Adresse AUS DER LISTE (beide Domains haben genau zwei Label). */
function registrableDomain(url: string): string {
  return new URL(url).hostname.split('.').slice(-2).join('.');
}

/** Adresse zu einem Schluessel der Liste, sonst `null`. */
export function crossSiteUrl(key: string | null): string | null {
  return key && Object.hasOwn(CROSS_SITES, key) ? CROSS_SITES[key] : null;
}

/** Schluessel der Oberflaeche `from`, wenn der Weg nach `to` (Herkunft) die registrierbare Domain wechselt — sonst
 *  `null`: innerhalb einer Domain reist der gewoehnliche Einmal-Code mit dem geteilten Cookie. Eine Impersonation nimmt
 *  auch INNERHALB von rookhub.org den Weg mit Pruefwert: der gewoehnliche Code verlangte dort das Cookie des Admins, und
 *  das fehlt, wenn seine Anmeldung aelter ist als die Elterndomaene `.rookhub.org`. */
export function crossSiteKey(from: string, to: string, impersonating = false): string | null {
  const known = Object.entries(CROSS_SITES);
  const source = known.find(([, url]) => url === from);
  const target = known.find(([, url]) => url === to);
  if (!source || !target || from === to) return null;
  const domain = registrableDomain(from);
  return domain !== registrableDomain(to) || (impersonating && domain === ORG_DOMAIN) ? source[0] : null;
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

/** Welche der fuenf Oberflaechen laeuft auf diesem Host? `null` = keine erkennbar (localhost, IP, fremd). */
export function surfaceOf(host: string = location.hostname): Surface | null {
  const first = familyParts(host)[0];
  if (ROOKHUB_LABELS.has(first)) return 'rookhub';
  if (TOURNAMENT_LABELS.has(first)) return 'turnier';
  if (LEAGUEHUB_LABELS.has(first)) return 'leaguehub';
  if (KIDHUB_LABELS.has(first)) return 'kidhub';
  return CLUBHUB_LABELS.has(first) ? 'clubhub' : null;
}

/** Wie {@link surfaceOf}, aber nur fuer die beiden Seiten mit gegenseitigem Sprung. */
export function siteKindOf(host: string = location.hostname): SiteKind | null {
  const surface = surfaceOf(host);
  return surface === 'rookhub' || surface === 'turnier' ? surface : null;
}

/**
 * Basis-URL der Schwesterseite (ohne abschliessenden Schraegstrich) — `null`, wenn der aktuelle
 * Host keiner der beiden Seiten entspricht.
 */
export function partnerSiteUrl(
  host: string = location.hostname, protocol: string = location.protocol, live = ORG_SISTERS_LIVE): string | null {
  const parts = familyParts(host);
  const other = PARTNER[parts[0]];
  if (!other || parts.length < 2) return null;
  const url = `${protocol}//${[other, ...parts.slice(1)].join('.')}`;
  return ROOKHUB_LABELS.has(parts[0]) ? sisterward(url, host, live) : homeward(url, host);
}

/**
 * Adresse der Turnierseite fuer die oeffentlichen Seiten (Startseite, Detailseiten) — immer die von Prod, auch auf Dev.
 * Nur auf der alten RookHub-Adresse die alte (installierte App).
 */
export function tournamentSiteUrl(host: string = location.hostname, live = ORG_SISTERS_LIVE): string {
  return live && host.toLowerCase() !== FAMILY_ROOKHUB_HOST ? ORG_SITE_URLS.turnier : LEGACY_SISTER_URLS.turnier;
}

/** Welches LeagueHub zu welchem RookHub gehört (Prod ↔ Prod, Dev ↔ Dev). */
const LEAGUEHUB_FOR: Record<string, string> = { 'rookhub': 'leaguehub', 'rookhub-dev': 'leaguehub-dev' };

/**
 * Basis-URL von LeagueHub zu diesem RookHub (ohne abschließenden Schrägstrich) — für den Sprung „In die
 * Vereins-Datenbank" auf der Partieseite. `null` außerhalb von RookHub (localhost, IP, andere Seiten): dann gibt es den
 * Menüpunkt nicht, statt auf eine geratene Adresse zu zeigen.
 */
export function leagueHubUrl(
  host: string = location.hostname, protocol: string = location.protocol, live = ORG_SISTERS_LIVE): string | null {
  const parts = familyParts(host);
  const other = LEAGUEHUB_FOR[parts[0]];
  if (!other || parts.length < 2) return null;
  return sisterward(`${protocol}//${[other, ...parts.slice(1)].join('.')}`, host, live);
}

/** Welches ClubHub zu welchem RookHub gehört (Prod ↔ Prod, Dev ↔ Dev). */
const CLUBHUB_FOR: Record<string, string> = { 'rookhub': 'clubhub', 'rookhub-dev': 'clubhub-dev' };

/** Basis-URL von ClubHub zu diesem RookHub (Menüpunkt „ClubHub“) — `null` außerhalb von RookHub, wie {@link leagueHubUrl}. */
export function clubHubUrl(
  host: string = location.hostname, protocol: string = location.protocol, live = ORG_SISTERS_LIVE): string | null {
  const parts = familyParts(host);
  const other = CLUBHUB_FOR[parts[0]];
  if (!other || parts.length < 2) return null;
  return sisterward(`${protocol}//${[other, ...parts.slice(1)].join('.')}`, host, live);
}

/** Der Rückweg: welches RookHub zu diesem LeagueHub gehört (für Links auf „Meine Partien"). */
export function rookHubUrlForLeagueHub(host: string = location.hostname, protocol: string = location.protocol): string | null {
  const parts = familyParts(host);
  const other = Object.entries(LEAGUEHUB_FOR).find(([, lh]) => lh === parts[0])?.[0];
  if (!other || parts.length < 2) return null;
  return homeward(`${protocol}//${[other, ...parts.slice(1)].join('.')}`, host);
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
  const parts = familyParts(host);
  const other = ROOKHUB_FOR[parts[0]];
  if (!other || parts.length < 2) return null;
  return homeward(`${protocol}//${[other, ...parts.slice(1)].join('.')}`, host);
}

/**
 * Domaene fuer Cookies, die sich die Oberflaechen teilen sollen (Design-Modus, Sprache — alle fuenf):
 * `.oberschmid.homes` fuer `rookhub-dev.oberschmid.homes`, `.rookhub.org` fuer rookhub.org und seine Schwesterseiten.
 * `null`, wenn der Host keine unserer Seiten ist — auf einer IP oder localhost gibt es keine gemeinsame Elterndomaene,
 * und ein Cookie darauf zu setzen wuerde stillschweigend nichts tun. www.rookhub.org leitet nur um.
 */
export function sharedCookieDomain(host: string = location.hostname): string | null {
  const own = host.toLowerCase();
  if (ORG_HOSTS.has(own)) return own.startsWith('www.') ? null : '.' + ORG_DOMAIN;
  const parts = host.split('.');
  return surfaceOf(host) && parts.length >= 2 ? '.' + parts.slice(1).join('.') : null;
}
