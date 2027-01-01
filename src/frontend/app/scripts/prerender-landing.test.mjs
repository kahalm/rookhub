// node --test scripts/prerender-landing.test.mjs — Bausteine von prerender-landing.mjs gegen die echte index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  PARTNER_SITE, buildFeatureHtml, buildLandingHtml, contentHash, featureFile, jsonLdScript, loadContent, readLastmod, robotsDevTxt,
  robotsTxt, sitemapXml,
} from './prerender-landing.mjs';

/** Alle JSON-LD-Blöcke einer Seite, geparst. */
function jsonLdBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(m => {
    assert.doesNotMatch(m[1], /</);
    return JSON.parse(m[1]);
  });
}

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
// Die Quell-index.html hat dieselben Anker wie die gebaute (der Build hängt nur Bundles an).
const INDEX = readFileSync(join(APP_DIR, 'src', 'index.html'), 'utf8');
const c = await loadContent();

test('englische Startseite unter / (Hauptadresse seit 1.097.0): Sprache, Titel, Text im HTML, ohne noindex, canonical, hreflang', () => {
  const html = buildLandingHtml(INDEX, c, 'en');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>RookHub – chess training/);
  assert.doesNotMatch(html, /noindex/);
  assert.match(html, /<link rel="canonical" href="https:\/\/rookhub\.org\/">/);
  assert.match(html, /hreflang="de" href="https:\/\/rookhub\.org\/de"/);
  assert.match(html, /hreflang="x-default" href="https:\/\/rookhub\.org\/"/);
  assert.match(html, /<app-root><div class="rh-landing-static">/);
  assert.match(html, /<h1>RookHub – your chess training in one place<\/h1>/);
  assert.match(html, /href="\/register"/);
  assert.match(html, /href="\/login"/);
  assert.match(html, /href="\/features\/woodpecker"/);
  assert.match(html, /hreflang="de" lang="de">Deutsche Fassung/);
  assert.match(html, /<script src="landing-gate.js"><\/script>\n<\/head>/);
  // Genau EINE Beschreibung und je og:-Eigenschaft genau ein Tag (die Vorgaben der Shell sind ersetzt).
  assert.equal(html.match(/name="description"/g).length, 1);
  assert.equal(html.match(/property="og:title"/g).length, 1);
  assert.equal(html.match(/property="og:image"/g).length, 1);
  assert.match(html, /property="og:image" content="https:\/\/rookhub\.org\/og-image\.png"/);
  // Der Sprachhinweis entsteht nur per JavaScript — nie im vorgerenderten HTML.
  assert.doesNotMatch(html, /rh-lang-hint/);
});

test('deutsche Startseite unter /de', () => {
  const html = buildLandingHtml(INDEX, c, 'de');
  assert.match(html, /<html lang="de">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/rookhub\.org\/de">/);
  assert.match(html, /hreflang="x-default" href="https:\/\/rookhub\.org\/"/);
  assert.match(html, /<h1>RookHub – dein Schachtraining an einem Ort<\/h1>/);
  assert.match(html, /href="\/de\/features\/worksheets"/);
  assert.match(html, /hreflang="en" lang="en">English version/);
  assert.doesNotMatch(html, /E-Book/i);
});

test('Detailseite Live-Bretter verlinkt die Turnierseite nach dem Umzugsschalter', async () => {
  const site = await import(pathToFileURL(PARTNER_SITE).href);
  assert.equal(c.tournamentUrl, site.tournamentSiteUrl('rookhub.org', site.ORG_SISTERS_LIVE));
  for (const live of [false, true]) {
    const tournamentUrl = site.tournamentSiteUrl('rookhub.org', live);
    assert.equal(tournamentUrl, live ? 'https://tournament.rookhub.org' : 'https://tournament.oberschmid.homes');
    assert.ok(buildFeatureHtml(INDEX, { ...c, tournamentUrl }, 'de', 'live-boards').includes(`href="${tournamentUrl}"`));
  }
});

test('Detailseiten: Text, canonical, hreflang-Paar, FAQPage als JSON-LD (nicht ausführbar), Dateinamen', () => {
  for (const lang of c.LANDING_LANGS) {
    for (const slug of c.FEATURE_SLUGS) {
      const html = buildFeatureHtml(INDEX, c, lang, slug);
      const t = c.FEATURE_PAGES[lang][slug];
      const self = `https://rookhub.org${lang === 'de' ? '/de' : ''}/features/${slug}`;
      assert.match(html, new RegExp(`<html lang="${lang}">`));
      assert.ok(html.includes(`<link rel="canonical" href="${self}">`), `${lang}/${slug} canonical`);
      assert.ok(html.includes(`hreflang="en" href="https://rookhub.org/features/${slug}"`));
      assert.ok(html.includes(`hreflang="de" href="https://rookhub.org/de/features/${slug}"`));
      assert.ok(html.includes(`hreflang="x-default" href="https://rookhub.org/features/${slug}"`));
      assert.doesNotMatch(html, /noindex/);
      assert.ok(html.includes('<app-root><div class="rh-landing-static">'));
      assert.ok(html.includes(`<h1>${t.heading}</h1>`), `${lang}/${slug} h1`);
      const ld = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s);
      assert.ok(ld, `${lang}/${slug} JSON-LD`);
      const data = JSON.parse(ld[1]);
      assert.equal(data['@type'], 'FAQPage');
      assert.equal(data.mainEntity.length, t.faq.length);
      // Ein `<` im Datenblock könnte ihn beenden — es steht nur als \u003c drin.
      assert.doesNotMatch(ld[1], /</);
      assert.equal(html.match(/<script(?![^>]*src=)(?![^>]*application\/ld\+json)[^>]*>/g), null, 'kein Inline-Skript');
      // Brotkrumen (SEO 1.184.0): Startseite der Sprache → diese Seite.
      const crumbs = jsonLdBlocks(html).find(b => b['@type'] === 'BreadcrumbList');
      assert.ok(crumbs, `${lang}/${slug} BreadcrumbList`);
      assert.deepEqual(crumbs.itemListElement.map(i => i.item),
        [`https://rookhub.org${lang === 'de' ? '/de' : '/'}`, self]);
      assert.equal(crumbs.itemListElement[1].name, t.name);
    }
  }
  assert.equal(featureFile('en', 'woodpecker'), 'feature-woodpecker.html');
  assert.equal(featureFile('de', 'woodpecker'), 'feature-de-woodpecker.html');
});

test('Startseite: WebSite + WebApplication als JSON-LD (SEO 1.184.0), keine Organisation mit Personendaten', () => {
  for (const lang of c.LANDING_LANGS) {
    const html = buildLandingHtml(INDEX, c, lang);
    const blocks = jsonLdBlocks(html);
    assert.equal(blocks.length, 1);
    const graph = blocks[0]['@graph'];
    const site = graph.find(n => n['@type'] === 'WebSite');
    const app = graph.find(n => n['@type'] === 'WebApplication');
    assert.equal(site.url, 'https://rookhub.org/');
    assert.equal(site.name, 'RookHub');
    assert.equal(app.url, lang === 'de' ? 'https://rookhub.org/de' : 'https://rookhub.org/');
    assert.equal(app.inLanguage, lang);
    assert.deepEqual(app.featureList, c.LANDING[lang].features.map(f => f.title));
    assert.equal(app.offers.price, '0');
    assert.ok(!graph.some(n => n['@type'] === 'Organization' || n['@type'] === 'Person'));
    assert.doesNotMatch(JSON.stringify(blocks), /E-Book|oberschm\.id/i);
    assert.equal(html.match(/<script(?![^>]*src=)(?![^>]*application\/ld\+json)[^>]*>/g), null, 'kein Inline-Skript');
  }
});

test('lastmod: Stand der Texte passt zum Fingerabdruck (sonst landing-lastmod.json nachziehen)', () => {
  const { date, hash } = readLastmod();
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(contentHash(c), hash,
    `Öffentliche Texte geändert: in scripts/landing-lastmod.json "date" auf den Tag der Änderung und "hash" auf "${contentHash(c)}" setzen`);
});

test('JSON-LD maskiert <', () => {
  assert.equal(jsonLdScript({ a: '</script>' }), '  <script type="application/ld+json">{"a":"\\u003c/script>"}</script>');
});

test('bricht ab, wenn ein Anker der index.html fehlt (statt still eine halbe Seite zu bauen)', () => {
  assert.throws(() => buildLandingHtml(INDEX.replace('<app-root></app-root>', '<app-root>x</app-root>'), c, 'de'), /app-root/);
  assert.throws(() => buildLandingHtml(INDEX.replace('<meta name="robots" content="noindex">', ''), c, 'de'), /noindex/);
});

test('robots.txt: Startseite, Detailseiten, Bilder und Darstellungsdateien erlaubt, Rest gesperrt, Sitemap verlinkt', () => {
  const txt = robotsTxt(c);
  const lines = txt.split('\n');
  for (const line of ['Allow: /$', 'Allow: /de$', 'Allow: /features/', 'Allow: /de/features/', 'Allow: /landing/',
    'Allow: /*.js$', 'Allow: /*.css$', 'Disallow: /api/', 'Disallow: /admin', 'Disallow: /']) {
    assert.ok(lines.includes(line), line);
  }
  assert.ok(!lines.includes('Allow: /en$'), '/en ist nur noch eine Umleitung');
  assert.match(txt, /^Sitemap: https:\/\/rookhub\.org\/sitemap\.xml$/m);
  // Vorschau-Abrufer behalten ihre Vorschauen geteilter Links.
  assert.match(txt, /User-agent: Twitterbot[\s\S]*?\nAllow: \/\n/);
  assert.equal(robotsDevTxt().split('\n').filter(l => l.startsWith('Disallow')).join(), 'Disallow: /');
});

/** Darf der allgemeine Crawler (Gruppe „*“) den Pfad holen? Wie Google: die längste passende Regel, bei Gleichstand Allow. */
function crawlAllowed(txt, path) {
  const group = txt.slice(txt.indexOf('User-agent: *')).split('\n\n')[0];
  const rules = [...group.matchAll(/^(Allow|Disallow): (\S+)$/gm)].map(([, kind, pattern]) => {
    const end = pattern.endsWith('$');
    const body = (end ? pattern.slice(0, -1) : pattern).split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return { allow: kind === 'Allow', length: pattern.length, re: new RegExp('^' + body + (end ? '$' : '')) };
  }).filter(r => r.re.test(path));
  rules.sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow));
  return rules.length === 0 || rules[0].allow;
}

test('robots.txt erlaubt die Sitemap, jede Adresse darin und die Bilder der Seiten; Privates bleibt gesperrt', () => {
  const txt = robotsTxt(c);
  const sitemap = new URL(txt.match(/^Sitemap: (\S+)$/m)[1]).pathname;
  const locs = [...sitemapXml(c).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]).pathname);
  assert.ok(locs.length > 2);
  const images = [...JSON.stringify(c.FEATURE_IMAGES).matchAll(/\/?landing\/[a-z0-9-]+\.(?:webp|png)/g)].map(m => '/' + m[0].replace(/^\//, ''));
  assert.ok(images.length > 0, 'keine Bilder in FEATURE_IMAGES gefunden');
  for (const path of [sitemap, ...locs, ...images, '/og-image.png', '/favicon.ico', '/icons/icon.svg', '/icons/app-icon.svg', '/fonts/fonts.css',
    '/i18n/en.json', '/main-B7XQXTAP.js', '/styles-ETOR4GN4.css', '/landing-gate.js', '/manifest.webmanifest']) {
    assert.ok(crawlAllowed(txt, path), path + ' ist gesperrt');
  }
  for (const path of ['/admin', '/api/menu', '/login', '/profile', '/games', '/courses/252', '/my-videos', '/sitemap.xml.bak', '/de/games']) {
    assert.ok(!crawlAllowed(txt, path), path + ' ist erlaubt');
  }
  assert.ok(!crawlAllowed(robotsDevTxt(), sitemap), 'Testinstanz bleibt gesperrt');
});

test('sitemap.xml: Startseite + alle Detailseiten je Sprache, jede mit hreflang-Paar und x-default', () => {
  const xml = sitemapXml(c);
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  const base = 'https://rookhub.org';
  const expected = [base + '/', base + '/de'];
  for (const slug of c.FEATURE_SLUGS) expected.push(`${base}/features/${slug}`, `${base}/de/features/${slug}`);
  assert.deepEqual(locs, expected);
  assert.equal(xml.match(/hreflang="x-default"/g).length, expected.length);
  // lastmod je Adresse = Stand der Texte (nicht das Build-Datum).
  assert.equal(xml.match(new RegExp(`<lastmod>${readLastmod().date}</lastmod>`, 'g')).length, expected.length);
  assert.match(sitemapXml(c, '2026-01-02'), /<loc>[^<]+<\/loc>\n    <lastmod>2026-01-02<\/lastmod>/);
  assert.ok(!locs.some(l => l.endsWith('/en')));
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
});
