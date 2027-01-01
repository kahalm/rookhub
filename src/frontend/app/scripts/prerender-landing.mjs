#!/usr/bin/env node
// Öffentliche Startseite vorrendern (1.095.0) — läuft NACH `ng build app` (Dockerfile, CI build-frontend), nur für RookHub.
//
// Warum: die App rendert alles per JavaScript; Suchmaschinen und Vorschau-Abrufer sahen unter „/“ nur <title>RookHub</title>
// und ein leeres <app-root>. Statt SSR (das ganze App-Setup im Node) wird hier EINE Seite statisch gebaut: dieselben Texte
// und dasselbe Markup wie in der App (src/app/features/landing/landing-content.ts, von Node direkt geladen —
// Type-Stripping), eingesetzt in eine Kopie der gebauten index.html. Die Bundles bleiben eingebunden: Angular startet
// darauf ganz normal und ersetzt den Inhalt von <app-root> durch dieselbe Seite (LandingComponent).
//
// Schreibt nach dist/app/browser/:
//   landing.html, landing-de.html   nginx liefert sie für `/` (Englisch, seit 1.097.0 Hauptadresse) und `/de`
//   feature-<slug>.html, feature-de-<slug>.html   Detailseiten `/features/<slug>` und `/de/features/<slug>` (1.097.0,
//                                   Texte in feature-pages.ts, FAQ zusätzlich als JSON-LD im Kopf)
//   robots.txt, robots-dev.txt      robots-dev.txt sperrt alles (nginx wählt sie für *-dev-Hosts)
//   sitemap.xml                     nur die öffentlichen Adressen, je mit hreflang-Paaren
// Nicht im Service Worker: navigiert eine installierte App auf „/“, liefert der Worker die index.html, und Angular zeigt
// dieselbe Seite.
//
// Aufruf (aus src/frontend/app):  node scripts/prerender-landing.mjs [distDir]
// Die Bausteine sind exportiert und in scripts/prerender-landing.test.mjs per `node --test` geprüft.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CONTENT = join(APP_DIR, 'src', 'app', 'features', 'landing', 'landing-content.ts');
export const FEATURES = join(APP_DIR, 'src', 'app', 'features', 'landing', 'feature-pages.ts');
/** Adressen der Schwesterseiten samt Umzugsschalter (ohne Importe, `location` nur in Vorgabewerten). */
export const PARTNER_SITE = join(APP_DIR, 'src', 'app', 'core', 'partner-site.ts');
export const DEFAULT_DIST = join(APP_DIR, 'dist', 'app', 'browser');
/**
 * Stand der öffentlichen Texte (SEO 1.184.0): `date` wird zu `<lastmod>` in der Sitemap. `hash` ist der Fingerabdruck der
 * Texte (`contentHash`) — ändert jemand landing-content.ts oder feature-pages.ts, wird der node-Test rot und nennt den neuen
 * Wert; dann `date` auf den Tag der Änderung und `hash` setzen. So stimmt lastmod (Google wertet ein ständig wechselndes
 * oder falsches lastmod als wertlos — deshalb NICHT das Build-Datum).
 */
export const LASTMOD_FILE = join(APP_DIR, 'scripts', 'landing-lastmod.json');

/** Ausgabedatei je Sprache. */
export const LANDING_FILE = { en: 'landing.html', de: 'landing-de.html' };

/** Ausgabedatei einer Detailseite (nginx: `location ~ ^/features/…` → feature-<slug>.html, `/de/…` → feature-de-<slug>.html). */
export function featureFile(lang, slug) {
  return lang === 'de' ? `feature-de-${slug}.html` : `feature-${slug}.html`;
}

/** Beide Inhaltsdateien zusammen (Startseite + Detailseiten), dazu die Adresse der Turnierseite. */
export async function loadContent() {
  const landing = await import(pathToFileURL(CONTENT).href);
  const features = await import(pathToFileURL(FEATURES).href);
  const { tournamentSiteUrl } = await import(pathToFileURL(PARTNER_SITE).href);
  return { ...landing, ...features, tournamentUrl: tournamentSiteUrl(new URL(landing.LANDING_SITE_URL).hostname) };
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Ersetzt genau EINEN Treffer — sonst Abbruch: eine geänderte index.html darf nicht still eine halbe Seite ergeben. */
function replaceOnce(html, pattern, replacement, what) {
  const hits = html.match(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'));
  if (!hits || hits.length !== 1) {
    throw new Error(`prerender-landing: ${what} in index.html ${hits ? hits.length + '×' : 'nicht'} gefunden (erwartet genau 1×)`);
  }
  return html.replace(pattern, replacement);
}

/**
 * JSON-LD sicher in einen `<script type="application/ld+json">`-Block: `<` als \u003c, damit kein `</script>` den Block
 * beendet. Der Block ist ein Datenblock, kein ausführbares Skript (CSP `script-src` greift nicht).
 */
export function jsonLdScript(data) {
  return `  <script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/**
 * Kopf einer öffentlichen Seite: Beschreibung, canonical, hreflang (je Sprache + x-default), Open Graph / Twitter Card,
 * optional JSON-LD (Liste, je Eintrag ein Block) und das Vorab-Skript.
 * `page` = { lang, title, description, url, alternates: {en, de}, imageAlt, jsonLd?: object[] }.
 */
export function pageHead(c, page) {
  const image = c.LANDING_SITE_URL + '/og-image.png';
  const alternates = c.LANDING_LANGS
    .map(l => `  <link rel="alternate" hreflang="${l}" href="${esc(page.alternates[l])}">`)
    .concat(`  <link rel="alternate" hreflang="x-default" href="${esc(page.alternates[c.LANDING_DEFAULT_LANG])}">`);
  return [
    `  <meta name="description" content="${esc(page.description)}">`,
    `  <link rel="canonical" href="${esc(page.url)}">`,
    ...alternates,
    '  <meta property="og:type" content="website">',
    '  <meta property="og:site_name" content="RookHub">',
    `  <meta property="og:title" content="${esc(page.title)}">`,
    `  <meta property="og:description" content="${esc(page.description)}">`,
    `  <meta property="og:url" content="${esc(page.url)}">`,
    `  <meta property="og:locale" content="${page.lang === 'de' ? 'de_AT' : 'en_GB'}">`,
    `  <meta property="og:image" content="${esc(image)}">`,
    '  <meta property="og:image:width" content="1200">',
    '  <meta property="og:image:height" content="630">',
    `  <meta property="og:image:alt" content="${esc(page.imageAlt)}">`,
    '  <meta name="twitter:card" content="summary_large_image">',
    `  <meta name="twitter:title" content="${esc(page.title)}">`,
    `  <meta name="twitter:description" content="${esc(page.description)}">`,
    `  <meta name="twitter:image" content="${esc(image)}">`,
    ...(page.jsonLd ?? []).map(jsonLdScript),
    '  <script src="landing-gate.js"></script>',
    '',
  ].join('\n');
}

/**
 * Strukturierte Daten der Startseite (SEO 1.184.0): `WebSite` (Name der Seite in den Suchergebnissen) und
 * `WebApplication` (was RookHub ist; Funktionen = die Kartentitel der Startseite, kostenloses Konto). Bewusst KEINE
 * `Organization` mit Personen- oder Adressangaben — das Impressum nennt nur eine Kontaktadresse.
 */
export function landingJsonLd(c, lang) {
  const t = c.LANDING[lang];
  const home = c.landingUrl(c.LANDING_DEFAULT_LANG);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': home + '#website',
        name: 'RookHub',
        url: home,
        inLanguage: [...c.LANDING_LANGS],
        description: c.LANDING[c.LANDING_DEFAULT_LANG].description,
      },
      {
        '@type': 'WebApplication',
        '@id': home + '#app',
        name: 'RookHub',
        url: c.landingUrl(lang),
        inLanguage: lang,
        description: t.description,
        applicationCategory: 'EducationalApplication',
        operatingSystem: 'Any (web browser)',
        browserRequirements: 'Requires JavaScript',
        image: c.LANDING_SITE_URL + '/og-image.png',
        featureList: t.features.map(f => f.title),
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
        isPartOf: { '@id': home + '#website' },
      },
    ],
  };
}

/** Brotkrumen einer Detailseite: Startseite der Sprache → Funktion (Google zeigt sie statt der nackten Adresse). */
export function featureBreadcrumbJsonLd(c, lang, slug) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'RookHub', item: c.landingUrl(lang) },
      { '@type': 'ListItem', position: 2, name: c.FEATURE_PAGES[lang][slug].name,
        item: c.LANDING_SITE_URL + c.featurePath(lang, slug) },
    ],
  };
}

/** Seitenbeschreibung der Startseite einer Sprache. */
export function landingPage(c, lang) {
  const t = c.LANDING[lang];
  return {
    lang, title: t.pageTitle, description: t.description, url: c.landingUrl(lang), imageAlt: t.imageAlt,
    alternates: Object.fromEntries(c.LANDING_LANGS.map(l => [l, c.landingUrl(l)])),
    jsonLd: [landingJsonLd(c, lang)],
    body: c.renderLandingStatic(lang),
  };
}

/** Seitenbeschreibung einer Detailseite. */
export function featurePage(c, lang, slug) {
  const t = c.FEATURE_PAGES[lang][slug];
  const url = l => c.LANDING_SITE_URL + c.featurePath(l, slug);
  return {
    lang, title: t.pageTitle, description: t.description, url: url(lang), imageAlt: c.LANDING[lang].imageAlt,
    alternates: Object.fromEntries(c.LANDING_LANGS.map(l => [l, url(l)])),
    jsonLd: [c.featureFaqJsonLd(lang, slug), featureBreadcrumbJsonLd(c, lang, slug)],
    body: c.renderStaticFrame(lang, c.renderFeatureBody(lang, slug, c.tournamentUrl)),
  };
}

/** Kopf der Startseite (Kurzform, Tests). */
export function landingHead(c, lang) {
  return pageHead(c, landingPage(c, lang));
}

/**
 * Baut aus der GEBAUTEN index.html eine öffentliche Seite: Sprache, Titel, Kopf und der Inhalt in <app-root>.
 * Entfernt die Vorgaben der App-Shell (noindex, Beschreibung, og:/twitter:-Tags), die nur für die übrigen Seiten gelten.
 */
export function buildPageHtml(indexHtml, c, page) {
  let html = indexHtml;
  html = replaceOnce(html, /<html lang="[^"]*">/, `<html lang="${page.lang}">`, '<html lang>');
  html = replaceOnce(html, /<title>[^<]*<\/title>/, `<title>${esc(page.title)}</title>`, '<title>');
  html = replaceOnce(html, /[ \t]*<meta name="robots" content="noindex">\r?\n?/, '', 'meta robots noindex');
  html = replaceOnce(html, /[ \t]*<meta name="description"[^>]*>\r?\n?/, '', 'meta description');
  html = html.replace(/[ \t]*<meta\s+(?:property|name)="(?:og|twitter):[^"]*"[^>]*>\r?\n?/g, '');
  const head = pageHead(c, page);
  html = replaceOnce(html, /<\/head>/, () => head + '</head>', '</head>');
  html = replaceOnce(html, /<app-root><\/app-root>/, () => `<app-root>${page.body}</app-root>`, '<app-root></app-root>');
  return html;
}

/** Startseite einer Sprache. */
export function buildLandingHtml(indexHtml, c, lang) {
  return buildPageHtml(indexHtml, c, landingPage(c, lang));
}

/** Detailseite einer Sprache. */
export function buildFeatureHtml(indexHtml, c, lang, slug) {
  return buildPageHtml(indexHtml, c, featurePage(c, lang, slug));
}

/**
 * robots.txt der öffentlichen Seite: nur die Startseite (beide Sprachen) und was der Browser zum Darstellen braucht
 * (Bundles, Schriften, Symbole, Sprachdateien), dazu die Sitemap selbst (ohne Allow liest Google sie nicht: Search
 * Console „Allgemeiner HTTP-Fehler“, 1.188.0) — alles andere, auch /api und /admin, ist gesperrt. Google wertet die
 * LÄNGSTE passende Regel, bei Gleichstand gewinnt Allow; `$` = Ende der Adresse.
 * Die Vorschau-Abrufer der Messenger bekommen eine eigene Gruppe ohne Sperre: geteilte Links (Partie, Puzzle …) zeigen
 * weiter ihre Vorschau, wie vor der robots.txt (die Seiten selbst tragen noindex).
 */
export function robotsTxt(c) {
  return [
    '# RookHub: public are only the start page (/ and /de) and the feature pages. Everything else is behind the login.',
    'User-agent: *',
    'Allow: /$',
    'Allow: /de$',
    'Allow: /features/',
    'Allow: /de/features/',
    'Allow: /landing/',
    'Allow: /*.js$',
    'Allow: /*.css$',
    'Allow: /fonts/',
    'Allow: /icons/',
    'Allow: /i18n/',
    'Allow: /favicon.ico',
    'Allow: /manifest.webmanifest',
    'Allow: /og-image.png',
    'Allow: /sitemap.xml$',
    'Disallow: /api/',
    'Disallow: /admin',
    'Disallow: /',
    '',
    '# Link previews of shared links (messengers, social networks) stay allowed.',
    'User-agent: Twitterbot',
    'User-agent: facebookexternalhit',
    'User-agent: LinkedInBot',
    'User-agent: Slackbot',
    'User-agent: Discordbot',
    'User-agent: TelegramBot',
    'User-agent: WhatsApp',
    'Allow: /',
    '',
    `Sitemap: ${c.LANDING_SITE_URL}/sitemap.xml`,
    '',
  ].join('\n');
}

/** Dev und andere Testinstanzen: nichts indexieren. Kommentare in robots/sitemap nur ASCII (nginx schickt kein charset). */
export function robotsDevTxt() {
  return ['# Test instance - do not index.', 'User-agent: *', 'Disallow: /', ''].join('\n');
}

/** Alle öffentlichen Seiten als [{ loc, alternates: {en, de} }] — Startseite zuerst, dann die Detailseiten. */
export function publicPages(c) {
  const pages = [Object.fromEntries(c.LANDING_LANGS.map(l => [l, c.landingUrl(l)]))];
  for (const slug of c.FEATURE_SLUGS) {
    pages.push(Object.fromEntries(c.LANDING_LANGS.map(l => [l, c.LANDING_SITE_URL + c.featurePath(l, slug)])));
  }
  return pages.flatMap(alts => c.LANDING_LANGS.map(l => ({ loc: alts[l], alternates: alts })));
}

/** Fingerabdruck der öffentlichen Texte und Bilder (Startseite + Detailseiten), siehe LASTMOD_FILE. */
export function contentHash(c) {
  const data = JSON.stringify([c.LANDING, c.FEATURE_SLUGS, c.FEATURE_PAGES, c.FEATURE_COMMON, c.FEATURE_IMAGES, c.FEATURE_CTA]);
  return createHash('sha256').update(data).digest('hex').slice(0, 16);
}

/** Stand der Texte aus LASTMOD_FILE ({ date: 'YYYY-MM-DD', hash }). */
export function readLastmod() {
  return JSON.parse(readFileSync(LASTMOD_FILE, 'utf8'));
}

/** Sitemap mit den öffentlichen Adressen, je Sprache mit ihren Alternativen (hreflang) und dem Stand der Texte (lastmod). */
export function sitemapXml(c, lastmod = readLastmod().date) {
  const urls = publicPages(c).map(p => {
    const alt = c.LANDING_LANGS
      .map(l => `    <xhtml:link rel="alternate" hreflang="${l}" href="${esc(p.alternates[l])}"/>`)
      .concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${esc(p.alternates[c.LANDING_DEFAULT_LANG])}"/>`)
      .join('\n');
    return `  <url>\n    <loc>${esc(p.loc)}</loc>\n    <lastmod>${esc(lastmod)}</lastmod>\n${alt}\n  </url>`;
  }).join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
    + urls + '\n</urlset>\n';
}

export async function main(distDir = DEFAULT_DIST) {
  const c = await loadContent();
  const index = readFileSync(join(distDir, 'index.html'), 'utf8');
  const files = [];
  for (const lang of c.LANDING_LANGS) {
    writeFileSync(join(distDir, LANDING_FILE[lang]), buildLandingHtml(index, c, lang));
    files.push(LANDING_FILE[lang]);
    for (const slug of c.FEATURE_SLUGS) {
      writeFileSync(join(distDir, featureFile(lang, slug)), buildFeatureHtml(index, c, lang, slug));
      files.push(featureFile(lang, slug));
    }
  }
  writeFileSync(join(distDir, 'robots.txt'), robotsTxt(c));
  writeFileSync(join(distDir, 'robots-dev.txt'), robotsDevTxt());
  writeFileSync(join(distDir, 'sitemap.xml'), sitemapXml(c));
  console.log(`prerender-landing: ${files.join(', ')}, robots.txt, robots-dev.txt, sitemap.xml → ${distDir}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main(process.argv[2] ?? DEFAULT_DIST);
}
