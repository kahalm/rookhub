// node --test scripts/prerender-landing.test.mjs — Bausteine von prerender-landing.mjs gegen die echte index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLandingHtml, loadContent, robotsDevTxt, robotsTxt, sitemapXml } from './prerender-landing.mjs';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
// Die Quell-index.html hat dieselben Anker wie die gebaute (der Build hängt nur Bundles an).
const INDEX = readFileSync(join(APP_DIR, 'src', 'index.html'), 'utf8');
const c = await loadContent();

test('deutsche Startseite: Sprache, Titel, Text im HTML, ohne noindex, mit canonical und hreflang', () => {
  const html = buildLandingHtml(INDEX, c, 'de');
  assert.match(html, /<html lang="de">/);
  assert.match(html, /<title>RookHub – Schachtraining/);
  assert.doesNotMatch(html, /noindex/);
  assert.match(html, /<link rel="canonical" href="https:\/\/rookhub\.oberschmid\.homes\/">/);
  assert.match(html, /hreflang="en" href="https:\/\/rookhub\.oberschmid\.homes\/en"/);
  assert.match(html, /hreflang="x-default" href="https:\/\/rookhub\.oberschmid\.homes\/"/);
  assert.match(html, /<app-root><div class="rh-landing-static">/);
  assert.match(html, /<h1>RookHub – dein Schachtraining an einem Ort<\/h1>/);
  assert.match(html, /href="\/register"/);
  assert.match(html, /href="\/login"/);
  assert.match(html, /<script src="landing-gate.js"><\/script>\n<\/head>/);
  // Genau EINE Beschreibung und je og:-Eigenschaft genau ein Tag (die Vorgaben der Shell sind ersetzt).
  assert.equal(html.match(/name="description"/g).length, 1);
  assert.equal(html.match(/property="og:title"/g).length, 1);
  assert.equal(html.match(/property="og:image"/g).length, 1);
  assert.match(html, /property="og:image" content="https:\/\/rookhub\.oberschmid\.homes\/og-image\.png"/);
});

test('englische Startseite unter /en', () => {
  const html = buildLandingHtml(INDEX, c, 'en');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/rookhub\.oberschmid\.homes\/en">/);
  assert.match(html, /<h1>RookHub – your chess training in one place<\/h1>/);
  assert.match(html, /hreflang="de" lang="de">Deutsche Fassung/);
});

test('bricht ab, wenn ein Anker der index.html fehlt (statt still eine halbe Seite zu bauen)', () => {
  assert.throws(() => buildLandingHtml(INDEX.replace('<app-root></app-root>', '<app-root>x</app-root>'), c, 'de'), /app-root/);
  assert.throws(() => buildLandingHtml(INDEX.replace('<meta name="robots" content="noindex">', ''), c, 'de'), /noindex/);
});

test('robots.txt: nur die Startseite und Darstellungsdateien erlaubt, Rest gesperrt, Sitemap verlinkt', () => {
  const txt = robotsTxt(c);
  for (const line of ['Allow: /$', 'Allow: /en$', 'Allow: /*.js$', 'Allow: /*.css$', 'Disallow: /api/', 'Disallow: /admin', 'Disallow: /']) {
    assert.ok(txt.split('\n').includes(line), line);
  }
  assert.match(txt, /^Sitemap: https:\/\/rookhub\.oberschmid\.homes\/sitemap\.xml$/m);
  // Vorschau-Abrufer behalten ihre Vorschauen geteilter Links.
  assert.match(txt, /User-agent: Twitterbot[\s\S]*?\nAllow: \/\n/);
  assert.equal(robotsDevTxt().split('\n').filter(l => l.startsWith('Disallow')).join(), 'Disallow: /');
});

test('sitemap.xml: genau die zwei öffentlichen Adressen mit Alternativen', () => {
  const xml = sitemapXml(c);
  assert.deepEqual([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]),
    ['https://rookhub.oberschmid.homes/', 'https://rookhub.oberschmid.homes/en']);
  assert.equal(xml.match(/hreflang="x-default"/g).length, 2);
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
});
