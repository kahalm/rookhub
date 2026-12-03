// node --test scripts/prerender-landing.test.mjs — Bausteine von prerender-landing.mjs gegen die echte index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildFeatureHtml, buildLandingHtml, featureFile, jsonLdScript, loadContent, robotsDevTxt, robotsTxt, sitemapXml,
} from './prerender-landing.mjs';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
// Die Quell-index.html hat dieselben Anker wie die gebaute (der Build hängt nur Bundles an).
const INDEX = readFileSync(join(APP_DIR, 'src', 'index.html'), 'utf8');
const c = await loadContent();

test('englische Startseite unter / (Hauptadresse seit 1.097.0): Sprache, Titel, Text im HTML, ohne noindex, canonical, hreflang', () => {
  const html = buildLandingHtml(INDEX, c, 'en');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>RookHub – chess training/);
  assert.doesNotMatch(html, /noindex/);
  assert.match(html, /<link rel="canonical" href="https:\/\/rookhub\.oberschmid\.homes\/">/);
  assert.match(html, /hreflang="de" href="https:\/\/rookhub\.oberschmid\.homes\/de"/);
  assert.match(html, /hreflang="x-default" href="https:\/\/rookhub\.oberschmid\.homes\/"/);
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
  assert.match(html, /property="og:image" content="https:\/\/rookhub\.oberschmid\.homes\/og-image\.png"/);
  // Der Sprachhinweis entsteht nur per JavaScript — nie im vorgerenderten HTML.
  assert.doesNotMatch(html, /rh-lang-hint/);
});

test('deutsche Startseite unter /de', () => {
  const html = buildLandingHtml(INDEX, c, 'de');
  assert.match(html, /<html lang="de">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/rookhub\.oberschmid\.homes\/de">/);
  assert.match(html, /hreflang="x-default" href="https:\/\/rookhub\.oberschmid\.homes\/"/);
  assert.match(html, /<h1>RookHub – dein Schachtraining an einem Ort<\/h1>/);
  assert.match(html, /href="\/de\/features\/worksheets"/);
  assert.match(html, /hreflang="en" lang="en">English version/);
  assert.doesNotMatch(html, /E-Book/i);
});

test('Detailseiten: Text, canonical, hreflang-Paar, FAQPage als JSON-LD (nicht ausführbar), Dateinamen', () => {
  for (const lang of c.LANDING_LANGS) {
    for (const slug of c.FEATURE_SLUGS) {
      const html = buildFeatureHtml(INDEX, c, lang, slug);
      const t = c.FEATURE_PAGES[lang][slug];
      const self = `https://rookhub.oberschmid.homes${lang === 'de' ? '/de' : ''}/features/${slug}`;
      assert.match(html, new RegExp(`<html lang="${lang}">`));
      assert.ok(html.includes(`<link rel="canonical" href="${self}">`), `${lang}/${slug} canonical`);
      assert.ok(html.includes(`hreflang="en" href="https://rookhub.oberschmid.homes/features/${slug}"`));
      assert.ok(html.includes(`hreflang="de" href="https://rookhub.oberschmid.homes/de/features/${slug}"`));
      assert.ok(html.includes(`hreflang="x-default" href="https://rookhub.oberschmid.homes/features/${slug}"`));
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
    }
  }
  assert.equal(featureFile('en', 'woodpecker'), 'feature-woodpecker.html');
  assert.equal(featureFile('de', 'woodpecker'), 'feature-de-woodpecker.html');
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
  assert.match(txt, /^Sitemap: https:\/\/rookhub\.oberschmid\.homes\/sitemap\.xml$/m);
  // Vorschau-Abrufer behalten ihre Vorschauen geteilter Links.
  assert.match(txt, /User-agent: Twitterbot[\s\S]*?\nAllow: \/\n/);
  assert.equal(robotsDevTxt().split('\n').filter(l => l.startsWith('Disallow')).join(), 'Disallow: /');
});

test('sitemap.xml: Startseite + alle Detailseiten je Sprache, jede mit hreflang-Paar und x-default', () => {
  const xml = sitemapXml(c);
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  const base = 'https://rookhub.oberschmid.homes';
  const expected = [base + '/', base + '/de'];
  for (const slug of c.FEATURE_SLUGS) expected.push(`${base}/features/${slug}`, `${base}/de/features/${slug}`);
  assert.deepEqual(locs, expected);
  assert.equal(xml.match(/hreflang="x-default"/g).length, expected.length);
  assert.ok(!locs.some(l => l.endsWith('/en')));
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
});
