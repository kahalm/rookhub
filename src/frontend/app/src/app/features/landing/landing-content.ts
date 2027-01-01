/**
 * Öffentliche Startseite (Landingpage, 1.095.0) — Texte und Markup an EINER Stelle.
 *
 * Zwei Leser derselben Datei:
 * - `LandingComponent` zeigt `renderLandingBody(lang)` in der App (Route `''` = Englisch, `'de'` = Deutsch; seit
 *   1.097.0 ist Englisch die Hauptadresse, `/en` leitet mit 301 auf `/`).
 * - `scripts/prerender-landing.mjs` setzt nach `ng build app` dasselbe Markup in eine Kopie der index.html
 *   (`landing.html`, `landing-de.html`). nginx liefert sie für `/` und `/de` aus — Suchmaschinen lesen den Text
 *   so ohne JavaScript; Angular ersetzt den Inhalt von `<app-root>` beim Start durch dieselbe Seite.
 * Die Detailseiten der Funktionen (`/features/<slug>`, `/de/features/<slug>`) stehen in `feature-pages.ts`.
 *
 * Deshalb hier NUR löschbare TypeScript-Syntax (keine enums, keine Imports): Node lädt die Datei direkt
 * (Type-Stripping). Die Sprache folgt der ADRESSE, nicht der Oberflächensprache — Google soll unter `/` immer
 * Englisch und unter `/de` immer Deutsch sehen (hreflang), auch wenn es die Seite mit JavaScript rendert. Darum
 * stehen die Texte nicht in `public/i18n/*.json` (DESIGN.md 8.1 „Öffentliche Startseite“).
 *
 * Inhalt: nur Funktionen, die es gibt (Hilfe-Texte `help.s.*` als Quelle), keine Namen von Nutzern, keine Partien.
 * Die E-Book-Bibliothek (Verlagsbücher) wird öffentlich bewusst NICHT beschrieben (seit 1.097.0 keine Karte mehr).
 * Die Gestaltung steht global in `landing.scss` (nur Projekt `app`), damit die vorgerenderte Seite schon vor dem
 * Start von Angular dieselben Regeln hat.
 */

export type LandingLang = 'de' | 'en';

/** Englisch zuerst: Hauptadresse `/` (Sitemap-Reihenfolge). */
export const LANDING_LANGS: readonly LandingLang[] = ['en', 'de'];

/**
 * Öffentliche Hauptadresse (canonical, hreflang, Sitemap, og:). Dieselbe Adresse trägt `PUBLIC_SITE_URL` in core/partner-site.ts
 * (Teilen-Links, Sprünge; partner-site.spec.ts hält beide gleich); auf dem Server entspricht ihr `App:BaseUrl`. Gilt auch auf Seiten, die unter der alten Adresse
 * (rookhub.oberschmid.homes) aufgerufen werden. Dev wird über robots-dev.txt ausgesperrt.
 */
export const LANDING_SITE_URL = 'https://rookhub.org';

/** Pfad je Sprache; Englisch ist seit 1.097.0 die Hauptadresse (`x-default`), `/en` leitet mit 301 auf `/`. */
export const LANDING_PATH: Readonly<Record<LandingLang, string>> = { en: '/', de: '/de' };

/** Steht `url` auf der öffentlichen Startseite (`/`, `/de`)? Query und Fragment zählen nicht; Detailseiten gehören nicht dazu. */
export function isLandingUrl(url: string): boolean {
  const path = url.split('#')[0].split('?')[0] || '/';
  return Object.values(LANDING_PATH).includes(path);
}

/** Sprache der Hauptadresse (`x-default`). */
export const LANDING_DEFAULT_LANG: LandingLang = 'en';

export interface LandingFeature {
  readonly title: string;
  /** Genau EIN Satz (DESIGN.md 2.2). */
  readonly text: string;
  /** Optional: weiterführender Link (Detailseite der Funktion, `feature-pages.ts`). */
  readonly link?: { readonly href: string; readonly label: string };
}

export interface LandingTexts {
  /** `<title>` und og:title. */
  readonly pageTitle: string;
  /** meta description / og:description (≤ 160 Zeichen). */
  readonly description: string;
  readonly heading: string;
  readonly lead: string;
  readonly register: string;
  readonly login: string;
  readonly tryLabel: string;
  readonly tryLinks: readonly { readonly href: string; readonly label: string }[];
  /** Link zur anderen Sprachfassung. */
  readonly otherLang: string;
  readonly featuresHeading: string;
  readonly features: readonly LandingFeature[];
  readonly imprint: string;
  readonly privacy: string;
  /** Alternativtext des Vorschaubilds (og:image:alt). */
  readonly imageAlt: string;
}

export const LANDING: Readonly<Record<LandingLang, LandingTexts>> = {
  de: {
    pageTitle: 'RookHub – Schachtraining mit Puzzles, Kursen, Repertoires und Partieanalyse',
    description: 'Schachtraining an einem Ort: Taktik-Puzzles, Endlos-Modus, Kurse, Woodpecker-Methode, Repertoires, '
      + 'Partieanalyse mit Stockfish und druckbare Aufgabenblätter.',
    heading: 'RookHub – dein Schachtraining an einem Ort',
    lead: 'Taktik-Puzzles, Buch-Kurse, Repertoires und die Analyse deiner eigenen Partien – im Browser, als App '
      + 'und vieles davon auch offline.',
    register: 'Konto anlegen',
    login: 'Anmelden',
    tryLabel: 'Ohne Konto ausprobieren:',
    tryLinks: [
      { href: '/puzzles', label: 'Puzzles' },
      { href: '/puzzles/endless', label: 'Endlos-Modus' },
      { href: '/analysis', label: 'Analysebrett' },
      { href: '/guess', label: 'Punktepartie' },
    ],
    otherLang: 'English version',
    featuresHeading: 'Was du mit RookHub machen kannst',
    features: [
      { title: 'Puzzles und Endlos-Modus',
        text: 'Löse Taktikaufgaben nach Themen mit eigener Puzzle-Elo, spiele im Endlos-Modus immer schwerere Serien – '
          + 'auch auf Zeit – und vergleiche dich beim Tagespuzzle mit allen anderen.',
        link: { href: '/de/features/endless-puzzles', label: 'Mehr zum Endlos-Modus' } },
      { title: 'Kurse und Woodpecker-Methode',
        text: 'Arbeite Kurse Aufgabe für Aufgabe durch, in Kursreihenfolge oder gemischt, und trainiere nach der '
          + 'Woodpecker-Methode in festen Zyklen wie im Buch von Smith und Tikkanen.',
        link: { href: '/de/features/woodpecker', label: 'Mehr zum Woodpecker-Training' } },
      { title: 'Repertoires',
        text: 'Lade deine Eröffnungen als PGN hoch, trainiere die Linien, finde mit dem Lochfinder häufige Züge, auf '
          + 'die du noch keine Antwort hast, und lass dir von der Browser-Erweiterung RepCheck auf chess.com und '
          + 'Lichess zeigen, wo deine Partie das Repertoire verlässt.',
        link: { href: '/de/features/repertoire-training', label: 'Mehr zum Repertoire-Training' } },
      { title: 'Partieanalyse',
        text: 'Bring deine Partien als PGN, über RepCheck oder als Foto des Partieformulars nach RookHub, lass sie im '
          + 'Hintergrund auswerten und sieh Bewertungskurve, Genauigkeit und warum ein Zug ein Fehler war.',
        link: { href: '/de/features/game-analysis', label: 'Mehr zur Partieanalyse' } },
      { title: 'Analysebrett und gemeinsam analysieren',
        text: 'Analysiere jede Stellung mit Stockfish direkt im Browser, auch offline, und lade über einen Link '
          + 'andere ein, eine Stellung gemeinsam zu analysieren.' },
      { title: 'Punktepartie und Meisterpartien',
        text: 'Errate Meisterpartien Zug für Zug und bekomm Punkte je nach Güte deines Zugs, oder durchsuche über '
          + '130.000 kommentierte Meisterpartien nach Spieler, Turnier, Jahr und Eröffnung.' },
      { title: 'Aufgabenblätter',
        text: 'Sammle Stellungen aus Kursen und Puzzles, drucke sie als Blatt mit Diagrammen oder teile das Blatt '
          + 'über Link und QR-Code zum Durchspielen am Brett.',
        link: { href: '/de/features/worksheets', label: 'Mehr zu den Aufgabenblättern' } },
      { title: 'Turniere und Live-Bretter',
        text: 'Die eigene Turnierseite zeigt einen Turnierkalender mit Karte, Turnierdaten von chess-results.com, '
          + 'Abos für deine Turniere und Live-Bretter laufender Übertragungen.',
        link: { href: '/de/features/live-boards', label: 'Mehr zu den Live-Brettern' } },
      { title: 'Für Vereine und Trainer',
        text: 'Trainer geben Kurse für ihre Gruppen frei, geben Trainingsziele vor und sehen Bestenlisten; '
          + 'für Vereine gibt es eigene Seiten für Ligen und Jugendarbeit.' },
      { title: 'Als App und offline',
        text: 'Installiere RookHub als App auf Handy oder Computer – Puzzles, Kurse und die Engine laufen dann auch '
          + 'ohne Netz, die Oberfläche gibt es unter anderem auf Deutsch, Englisch, Kroatisch und Ungarisch.' },
    ],
    imprint: 'Impressum',
    privacy: 'Datenschutz',
    imageAlt: 'RookHub – Schachtraining',
  },
  en: {
    pageTitle: 'RookHub – chess training with puzzles, courses, repertoires and game analysis',
    description: 'Chess training in one place: tactics puzzles, endless mode, courses, the Woodpecker Method, '
      + 'repertoires, game analysis with Stockfish and printable worksheets.',
    heading: 'RookHub – your chess training in one place',
    lead: 'Tactics puzzles, book courses, repertoires and the analysis of your own games – in the browser, as an app '
      + 'and much of it offline too.',
    register: 'Create account',
    login: 'Log in',
    tryLabel: 'Try without an account:',
    tryLinks: [
      { href: '/puzzles', label: 'Puzzles' },
      { href: '/puzzles/endless', label: 'Endless mode' },
      { href: '/analysis', label: 'Analysis board' },
      { href: '/guess', label: 'Point game' },
    ],
    otherLang: 'Deutsche Fassung',
    featuresHeading: 'What you can do with RookHub',
    features: [
      { title: 'Puzzles and endless mode',
        text: 'Solve tactics puzzles by theme with your own puzzle rating, play ever harder series in endless mode – '
          + 'against the clock too – and compare yourself with everyone on the daily puzzle.',
        link: { href: '/features/endless-puzzles', label: 'More about endless mode' } },
      { title: 'Courses and the Woodpecker Method',
        text: 'Work through courses one exercise at a time, in course order or shuffled, and train with the '
          + 'Woodpecker Method in fixed cycles just like in the book by Smith and Tikkanen.',
        link: { href: '/features/woodpecker', label: 'More about Woodpecker training' } },
      { title: 'Repertoires',
        text: 'Upload your openings as PGN, train the lines, use the hole finder to spot frequent moves you have no '
          + 'answer to yet, and let the RepCheck browser extension show you on chess.com and Lichess where your game '
          + 'leaves your repertoire.',
        link: { href: '/features/repertoire-training', label: 'More about repertoire training' } },
      { title: 'Game analysis',
        text: 'Bring your games to RookHub as PGN, through RepCheck or as a photo of your scoresheet, have them '
          + 'analysed in the background and see the evaluation graph, accuracy and why a move was a mistake.',
        link: { href: '/features/game-analysis', label: 'More about game analysis' } },
      { title: 'Analysis board and analysing together',
        text: 'Analyse any position with Stockfish right in the browser, offline too, and invite others by link to '
          + 'analyse a position together.' },
      { title: 'Point game and master games',
        text: 'Guess master games move by move and score points by the quality of your move, or search more than '
          + '130,000 annotated master games by player, event, year and opening.' },
      { title: 'Worksheets',
        text: 'Collect positions from courses and puzzles, print them as a sheet of diagrams or share the sheet by '
          + 'link and QR code to play through on a board.',
        link: { href: '/features/worksheets', label: 'More about worksheets' } },
      { title: 'Tournaments and live boards',
        text: 'The separate tournament site has a tournament calendar with a map, tournament data from '
          + 'chess-results.com, subscriptions to your tournaments and live boards of ongoing broadcasts.',
        link: { href: '/features/live-boards', label: 'More about live boards' } },
      { title: 'For clubs and coaches',
        text: 'Coaches share courses with their groups, set training goals and see leaderboards; clubs get '
          + 'their own pages for leagues and junior training.' },
      { title: 'As an app and offline',
        text: 'Install RookHub as an app on your phone or computer – puzzles, courses and the engine then work '
          + 'without a connection, and the interface is available in English, German, Croatian, Hungarian and more.' },
    ],
    imprint: 'Imprint',
    privacy: 'Privacy policy',
    imageAlt: 'RookHub – chess training',
  },
};

/** Absolute Adresse einer Sprachfassung (canonical, hreflang, Sitemap). */
export function landingUrl(lang: LandingLang): string {
  return LANDING_SITE_URL + LANDING_PATH[lang];
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Fließtext: wie `esc`, dazu hält `.rh-nowrap` (styles.scss) „chess-results.com“ zusammen — ohne fremdes Zeichen in der Adresse. */
function bodyText(s: string): string {
  return esc(s).replace(/chess-results\.com/g, '<span class="rh-nowrap">$&</span>');
}

export function otherLang(lang: LandingLang): LandingLang {
  return lang === 'de' ? 'en' : 'de';
}

/**
 * Der Inhalt der Startseite — in der App per `[innerHTML]` und vorgerendert in `<app-root>` derselbe Text.
 * Nur Elemente/Attribute, die Angulars Sanitizer stehen lässt (kein `id`, keine `data-*`); interne Links sind
 * normale `href`s, die `LandingComponent` an den Router gibt.
 */
export function renderLandingBody(lang: LandingLang): string {
  const t = LANDING[lang];
  const other = otherLang(lang);
  // Trennpunkte per `.rh-dots` (styles.scss, DESIGN 5.13): nie einer am Zeilenanfang oder -ende.
  const tryLinks = '<span class="rh-dots rh-dots--center">'
    + t.tryLinks.map(l => `<span><a href="${esc(l.href)}">${esc(l.label)}</a></span>`).join('') + '</span>';
  const cards = t.features.map(f => {
    const link = f.link
      ? `<a class="rh-landing-card-link" href="${esc(f.link.href)}">${esc(f.link.label)}</a>`
      : '';
    return `<li class="rh-landing-card"><h3>${esc(f.title)}</h3><p>${bodyText(f.text)}</p>${link}</li>`;
  }).join('');
  return `<div class="rh-landing" lang="${lang}">`
    + '<section class="rh-landing-hero">'
    + '<img class="rh-landing-logo" src="/icons/app-icon.svg" alt="" width="88" height="88">'
    + `<h1>${esc(t.heading)}</h1>`
    + `<p class="rh-landing-lead">${bodyText(t.lead)}</p>`
    + '<div class="rh-landing-cta">'
    + `<a class="rh-landing-btn rh-landing-btn-primary" href="/register">${esc(t.register)}</a>`
    + `<a class="rh-landing-btn" href="/login">${esc(t.login)}</a>`
    + '</div>'
    + `<p class="rh-landing-try">${esc(t.tryLabel)} ${tryLinks}</p>`
    + `<p class="rh-landing-lang"><a href="${LANDING_PATH[other]}" hreflang="${other}" lang="${other}">`
    + `${esc(t.otherLang)}</a></p>`
    + '</section>'
    + `<section class="rh-landing-features" aria-label="${esc(t.featuresHeading)}">`
    + `<h2>${esc(t.featuresHeading)}</h2>`
    + `<ul class="rh-landing-grid">${cards}</ul>`
    + '</section>'
    + '</div>';
}

/**
 * Rahmen NUR der vorgerenderten Fassung: Angular bringt eigene Kopfleiste und Fußzeile mit und ersetzt beides
 * beim Start. Die Leiste hat die Höhe der Kopfleiste, damit nichts springt; die Fußzeile trägt Impressum und
 * Datenschutz für Leser ohne JavaScript. Derselbe Rahmen trägt die Detailseiten (`feature-pages.ts`).
 */
export function renderStaticFrame(lang: LandingLang, bodyHtml: string): string {
  const t = LANDING[lang];
  return '<div class="rh-landing-static">'
    + `<div class="rh-landing-bar"><a class="rh-landing-brand" href="${LANDING_PATH[lang]}">RookHub</a>`
    + `<a class="rh-landing-bar-login" href="/login">${esc(t.login)}</a></div>`
    + bodyHtml
    + `<p class="rh-landing-foot"><a href="/impressum">${esc(t.imprint)}</a> · `
    + `<a href="/privacy">${esc(t.privacy)}</a></p>`
    + '</div>';
}

/** Vorgerenderte Startseite: Rahmen + Inhalt. */
export function renderLandingStatic(lang: LandingLang): string {
  return renderStaticFrame(lang, renderLandingBody(lang));
}
