// Karma-Konfiguration für `ng test`.
//
// Headless-Browser: In CI/Container/Headless-Dev-Umgebungen ist meist kein
// system-weites Chrome installiert (und `apt install chromium` braucht root).
// Deshalb suchen wir die von Puppeteer gecachte `chrome-headless-shell`
// (~/.cache/puppeteer/...) und setzen sie als CHROME_BIN — sofern nicht bereits
// extern gesetzt. So läuft `ng test` ohne sudo und ohne manuelles CHROME_BIN.
//
// Wenn weder CHROME_BIN noch eine Cache-Shell vorhanden ist, fällt karma auf
// das normale Chrome-Lookup zurück (lokale Entwickler mit installiertem Chrome).
const { existsSync, readdirSync, writeFileSync } = require('fs');
const { join } = require('path');

function findPuppeteerHeadlessShell() {
  const home = process.env.HOME || process.env.USERPROFILE || '';
  const base = join(home, '.cache', 'puppeteer', 'chrome-headless-shell');
  if (!existsSync(base)) return null;
  // Höchste vorhandene Version zuerst (lexikografisch absteigend reicht hier).
  for (const version of readdirSync(base).sort().reverse()) {
    const bin = join(base, version, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
    if (existsSync(bin)) return bin;
  }
  return null;
}

if (!process.env.CHROME_BIN) {
  const shell = findPuppeteerHeadlessShell();
  if (shell) process.env.CHROME_BIN = shell;
}

// Feste Fenstergröße für JEDEN Headless-Chrome-Lauf. Layout- und Treffertest-Specs (`testing/tile-hit.ts`, Breiten,
// Media-Queries ab 769/900/2400 px) messen gegen den Viewport. Die Größe stand bis 1.075.x nur am eigenen Launcher
// `ChromeHeadlessNoSandbox` (CI); wer lokal `--browsers=ChromeHeadless` übergab, bekam Chromes Vorgabe 800×600 —
// dann fielen 31–47 Specs aus (Dashboard-Kacheln, Kartenlisten, rh-tile, Statistik-Heatmap, E-Book-Trenner …), je
// nach Lauf und Reihenfolge andere (gemessen 01.12.2026). Darum ersetzt dieses Inline-Plugin den Standard-Launcher
// `ChromeHeadless` durch dieselbe Klasse plus `--window-size`, sofern der Aufrufer keine eigene Größe mitgibt; der
// eigene Launcher erbt über `base: 'ChromeHeadless'` dieselbe Regel. `testing/test-viewport.spec.ts` meldet einen
// Lauf in falscher Fenstergröße als EINEN klaren Fehler.
const TEST_WINDOW_SIZE = '--window-size=1400,900';
const StockChromeHeadless = require('karma-chrome-launcher')['launcher:ChromeHeadless'][1];
function SizedChromeHeadless(baseBrowserDecorator, args) {
  const flags = (args && args.flags) || [];
  const sized = flags.some(f => String(f).startsWith('--window-size=')) ? args : { ...args, flags: [...flags, TEST_WINDOW_SIZE] };
  StockChromeHeadless.call(this, baseBrowserDecorator, sized);
}
SizedChromeHeadless.prototype = StockChromeHeadless.prototype;
SizedChromeHeadless.$inject = StockChromeHeadless.$inject;

// Drei Schalter aus der Umgebung für die Suche nach zufällig ausfallenden Tests (`flaky-tests.yml`, docs/ci.md); ohne sie
// ändert sich nichts.
//  KARMA_SEED=123        feste „zufällige“ Reihenfolge — damit lässt sich ein roter Lauf wiederholen
//  KARMA_DELAY_MS=1500   Stylesheets und Schriften kommen so viel später: findet Tests, die vor der Schrift messen
//  KARMA_RESULT=pfad     Ergebnis des Laufs als JSON (rote Tests mit Meldung)
const SEED = process.env.KARMA_SEED || null;
const DELAY_MS = Number(process.env.KARMA_DELAY_MS) || 0;

function delayMiddleware() {
  return (req, _res, next) => /\.(css|woff2?|ttf)(\?|$)/.test(req.url) ? setTimeout(next, DELAY_MS) : next();
}

function ResultReporter(baseReporterDecorator) {
  baseReporterDecorator(this);
  const failed = [];
  this.onSpecComplete = (_browser, result) => {
    if (!result.success && !result.skipped) {
      failed.push({ test: [...result.suite, result.description].join(' '), message: String(result.log[0] || '').split('\n')[0] });
    }
  };
  this.onRunComplete = (_browsers, r) => writeFileSync(process.env.KARMA_RESULT, JSON.stringify({
    seed: SEED, delayMs: DELAY_MS, passed: r.success, failed, aborted: !!(r.error || r.disconnected),
  }));
}
ResultReporter.$inject = ['baseReporterDecorator'];

module.exports = function (config) {
  config.set({
    basePath: '',
    frameworks: ['jasmine', '@angular-devkit/build-angular'],
    plugins: [
      require('karma-jasmine'),
      require('karma-chrome-launcher'),
      // nach karma-chrome-launcher: der spätere Eintrag gewinnt (di-Injector), siehe oben.
      { 'launcher:ChromeHeadless': ['type', SizedChromeHeadless] },
      require('karma-jasmine-html-reporter'),
      require('karma-coverage'),
      require('@angular-devkit/build-angular/plugins/karma'),
      { 'reporter:result': ['type', ResultReporter], 'middleware:delay': ['factory', delayMiddleware] },
    ],
    reporters: ['progress', 'kjhtml', ...(process.env.KARMA_RESULT ? ['result'] : [])],
    beforeMiddleware: DELAY_MS ? ['delay'] : [],
    client: { jasmine: SEED ? { random: true, seed: SEED } : {} },
    // Quelltexte aller Projekte ausliefern, aber NICHT einbinden: i18n-usage.spec.ts liest sie über
    // window.__karma__.files + fetch und findet so Sprachschlüssel, die kein Code mehr holt (Codereview F8-011).
    files: [
      { pattern: 'src*/**/*.@(ts|html|scss)', included: false, served: true, watched: false, nocache: true },
    ],
    browsers: ['ChromeHeadlessNoSandbox'],
    customLaunchers: {
      // --no-sandbox: nötig, wenn als root / ohne User-Namespaces im Container
      // gestartet (sonst startet Chrome gar nicht). Schadet lokal nicht.
      ChromeHeadlessNoSandbox: {
        base: 'ChromeHeadless',
        // --window-size: Layout-Specs messen gegen den Viewport (Media-Queries, vh/vw). Ohne feste
        // Größe war der CI-Browser schmaler als 768 px und lief in die Handy-Regeln, lokal nicht —
        // derselbe Spec grün hier, rot dort (2026-09-23, shared-game.component.spec).
        flags: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', TEST_WINDOW_SIZE],
      },
    },
    restartOnFileChange: true,
    // Ausgelastete Maschine (Engines, Builds anderer Sitzungen; Last 20–40 gemessen 01.12.2026): der Browser antwortete
    // nicht binnen der Vorgabe von 5 s auf den Socket-Ping, Karma trennte und brach den Lauf mittendrin ab
    // („Disconnected … ping timeout“). Kein Test-Timeout — nur die Verbindung zwischen Karma und Browser.
    pingTimeout: 30000,
    browserDisconnectTimeout: 30000,
  });
};
