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
//   landing.html, landing-en.html   nginx liefert sie für `/` und `/en` (nginx.conf: location = / und = /en)
//   robots.txt, robots-dev.txt      robots-dev.txt sperrt alles (nginx wählt sie für *-dev-Hosts)
//   sitemap.xml                     nur die öffentlichen Adressen
// Nicht im Service Worker: navigiert eine installierte App auf „/“, liefert der Worker die index.html, und Angular zeigt
// dieselbe Startseite.
//
// Aufruf (aus src/frontend/app):  node scripts/prerender-landing.mjs [distDir]
// Die Bausteine sind exportiert und in scripts/prerender-landing.test.mjs per `node --test` geprüft.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CONTENT = join(APP_DIR, 'src', 'app', 'features', 'landing', 'landing-content.ts');
export const DEFAULT_DIST = join(APP_DIR, 'dist', 'app', 'browser');

/** Ausgabedatei je Sprache. */
export const LANDING_FILE = { de: 'landing.html', en: 'landing-en.html' };

export async function loadContent() {
  return import(pathToFileURL(CONTENT).href);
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

/** Kopf der Startseite: Beschreibung, canonical, hreflang, Open Graph / Twitter Card und das Vorab-Skript. */
export function landingHead(c, lang) {
  const t = c.LANDING[lang];
  const url = c.landingUrl(lang);
  const image = c.LANDING_SITE_URL + '/og-image.png';
  const alternates = c.LANDING_LANGS
    .map(l => `  <link rel="alternate" hreflang="${l}" href="${esc(c.landingUrl(l))}">`)
    .concat(`  <link rel="alternate" hreflang="x-default" href="${esc(c.landingUrl('de'))}">`);
  return [
    `  <meta name="description" content="${esc(t.description)}">`,
    `  <link rel="canonical" href="${esc(url)}">`,
    ...alternates,
    '  <meta property="og:type" content="website">',
    '  <meta property="og:site_name" content="RookHub">',
    `  <meta property="og:title" content="${esc(t.pageTitle)}">`,
    `  <meta property="og:description" content="${esc(t.description)}">`,
    `  <meta property="og:url" content="${esc(url)}">`,
    `  <meta property="og:locale" content="${lang === 'de' ? 'de_AT' : 'en_GB'}">`,
    `  <meta property="og:image" content="${esc(image)}">`,
    '  <meta property="og:image:width" content="1200">',
    '  <meta property="og:image:height" content="630">',
    `  <meta property="og:image:alt" content="${esc(t.imageAlt)}">`,
    '  <meta name="twitter:card" content="summary_large_image">',
    `  <meta name="twitter:title" content="${esc(t.pageTitle)}">`,
    `  <meta name="twitter:description" content="${esc(t.description)}">`,
    `  <meta name="twitter:image" content="${esc(image)}">`,
    '  <script src="landing-gate.js"></script>',
    '',
  ].join('\n');
}

/**
 * Baut aus der GEBAUTEN index.html die Startseite einer Sprache: Sprache, Titel, Kopf und der Inhalt in <app-root>.
 * Entfernt die Vorgaben der App-Shell (noindex, Beschreibung, og:/twitter:-Tags), die nur für die übrigen Seiten gelten.
 */
export function buildLandingHtml(indexHtml, c, lang) {
  let html = indexHtml;
  html = replaceOnce(html, /<html lang="[^"]*">/, `<html lang="${lang}">`, '<html lang>');
  html = replaceOnce(html, /<title>[^<]*<\/title>/, `<title>${esc(c.LANDING[lang].pageTitle)}</title>`, '<title>');
  html = replaceOnce(html, /[ \t]*<meta name="robots" content="noindex">\r?\n?/, '', 'meta robots noindex');
  html = replaceOnce(html, /[ \t]*<meta name="description"[^>]*>\r?\n?/, '', 'meta description');
  html = html.replace(/[ \t]*<meta\s+(?:property|name)="(?:og|twitter):[^"]*"[^>]*>\r?\n?/g, '');
  html = replaceOnce(html, /<\/head>/, landingHead(c, lang) + '</head>', '</head>');
  html = replaceOnce(html, /<app-root><\/app-root>/, `<app-root>${c.renderLandingStatic(lang)}</app-root>`, '<app-root></app-root>');
  return html;
}

/**
 * robots.txt der öffentlichen Seite: nur die Startseite (beide Sprachen) und was der Browser zum Darstellen braucht
 * (Bundles, Schriften, Symbole, Sprachdateien) — alles andere, auch /api und /admin, ist gesperrt. Google wertet die
 * LÄNGSTE passende Regel, bei Gleichstand gewinnt Allow; `$` = Ende der Adresse.
 * Die Vorschau-Abrufer der Messenger bekommen eine eigene Gruppe ohne Sperre: geteilte Links (Partie, Puzzle …) zeigen
 * weiter ihre Vorschau, wie vor der robots.txt (die Seiten selbst tragen noindex).
 */
export function robotsTxt(c) {
  return [
    '# RookHub: public is only the start page (/ and /en). Everything else is behind the login.',
    'User-agent: *',
    'Allow: /$',
    'Allow: /en$',
    'Allow: /*.js$',
    'Allow: /*.css$',
    'Allow: /fonts/',
    'Allow: /icons/',
    'Allow: /i18n/',
    'Allow: /favicon.ico',
    'Allow: /manifest.webmanifest',
    'Allow: /og-image.png',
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

/** Sitemap mit den öffentlichen Adressen, je Sprache mit ihren Alternativen (hreflang). */
export function sitemapXml(c) {
  const alt = c.LANDING_LANGS
    .map(l => `    <xhtml:link rel="alternate" hreflang="${l}" href="${esc(c.landingUrl(l))}"/>`)
    .concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${esc(c.landingUrl('de'))}"/>`)
    .join('\n');
  const urls = c.LANDING_LANGS.map(l => `  <url>\n    <loc>${esc(c.landingUrl(l))}</loc>\n${alt}\n  </url>`).join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
    + urls + '\n</urlset>\n';
}

export async function main(distDir = DEFAULT_DIST) {
  const c = await loadContent();
  const index = readFileSync(join(distDir, 'index.html'), 'utf8');
  for (const lang of c.LANDING_LANGS) {
    writeFileSync(join(distDir, LANDING_FILE[lang]), buildLandingHtml(index, c, lang));
  }
  writeFileSync(join(distDir, 'robots.txt'), robotsTxt(c));
  writeFileSync(join(distDir, 'robots-dev.txt'), robotsDevTxt());
  writeFileSync(join(distDir, 'sitemap.xml'), sitemapXml(c));
  console.log(`prerender-landing: ${Object.values(LANDING_FILE).join(', ')}, robots.txt, robots-dev.txt, sitemap.xml → ${distDir}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main(process.argv[2] ?? DEFAULT_DIST);
}
