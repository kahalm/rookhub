// Tests der Skripte dieses Skills (pruefkette.sh, selbstpruefung.sh, basislauf.sh, laufwerte.py). Ohne Netz, ohne Browser,
// ohne ng: ein kleines git-Repo in einem Temp-Ordner, darin Attrappen für sweep.sh, npx, curl, free, pgrep
// und docker.
// Aufruf: node --test .claude/skills/ui-design-check/skripte.test.mjs (CI: Job test-scripts)

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HIER, '../../..');
const SKRIPTE = ['pruefkette.sh', 'selbstpruefung.sh', 'basislauf.sh'];
const ENV = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8' };

const lauf = (datei, args = [], opt = {}) => {
  const r = spawnSync(datei, args, { encoding: 'utf8', env: ENV, ...opt });
  return { rc: r.status, aus: r.stdout + r.stderr, zeilen: r.stdout.trimEnd().split('\n') };
};
const skill = (name, args, opt) => lauf(path.join(HIER, name), args, opt);

// ------------------------------------------------------------------------------------------------ Attrappen
const SWEEP_ATTRAPPE = `#!/usr/bin/env bash
cd "$(dirname "$0")"
[ "$1" != --base-url ] || { echo http://dev.test; exit 0; }
echo "$*" >> "$FAKE/sweep"
[ ! -e "$FAKE/sweep-rot" ] || { echo 'GET /api/x?t=geheimesToken'; exit 1; }
[ ! -e "$FAKE/boox-rot" ] || [[ "$*" != *'--viewport boox'* ]] || exit 1
[ ! -e "$FAKE/sweep-langsam" ] || { sleep 2; echo ende >> "$FAKE/sweep-ende"; }
[ ! -e "$FAKE/danach-voll" ] || echo 3000 > "$FAKE/frei"
ordner='' mit=null bericht=report.json
while [ $# -gt 0 ]; do
  case "$1" in
    --name) ordner="20270101_0000_$2" ;;
    --resume) ordner="$2" ;;
    --compare) [ "$2" = none ] || mit="\\"$2\\"" ;;
    --lang) [ ! -e "$FAKE/report-en.json" ] || bericht=report-en.json ;;
  esac
  shift
done
mkdir -p "runs/$ordner/shots"
sed "s/\\"MIT\\"/$mit/" "$FAKE/$bericht" > "runs/$ordner/report.json"   # comparedWith wie der echte Sweep
echo 'GET /api/x?t=geheimesToken'
echo 'Fertig in 1s: 1 Aufnahmen'
echo "Übersicht: $PWD/runs/$ordner/index.html"
`;
const NPX_ATTRAPPE = `#!/usr/bin/env bash
echo "$*" >> "$FAKE/npx"
[ ! -e "$FAKE/bau-langsam" ] || { sleep 2; echo ende >> "$FAKE/bau-ende"; }
if [ "$1 $2" = 'ng build' ] && [ -e "$FAKE/bau-rot" ]; then
  echo '✘ [ERROR] TS2322: Type string is not assignable to type number.'
  echo '    src/app/kaputt.ts:12:4:'
  exit 1
fi
[ "$1 $2" != 'ng test' ] || echo 'TOTAL: 7 SUCCESS'
`;

// Protokoll: $FAKE/api.log, erste Zeile mit Zeitstempel: $FAKE/api.aeltestes.
const DOCKER_ATTRAPPE = `#!/usr/bin/env bash
echo "$*" >> "$FAKE/docker"
case "$*" in
  'logs --timestamps'*) cat "$FAKE/api.aeltestes" ;;
  logs*) [ ! -e "$FAKE/docker-rot" ] || exit 1; cat "$FAKE/api.log" ;;
esac
`;

const AUFNAHME = { id: 'rookhub__help', auth: 'anon', viewport: 'mobile', theme: 'dark', file: 'shots/rookhub__help__anon__mobile__dark.png',
  findings: [], failedRequests: [], console: [] };
const ANFRAGE_TOKEN = 'GET /api/videos/file?token=abcDEF123 → 404';

const SWEEP_PROZESSE = ['node sweep.mjs --local --route x', '/usr/bin/node /x/tools/ui-sweep/sweep.mjs'];
const KEIN_SWEEP = ['vim sweep.mjs', 'pgrep -fa sweep.mjs', 'bash -c node sweep.mjs', 'node compare.mjs'];
const warte = ms => new Promise(r => setTimeout(r, ms));
const bis = async (pruefe, was) => {
  for (let i = 0; i < 200; i++) { if (pruefe()) return; await warte(50); }
  assert.fail(`nicht eingetreten: ${was}`);
};

function umgebung(t, { aufnahmen = [AUFNAHME], frei = 20000, sweepLaeuft = false, version = '1.2.3' } = {}) {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-design-check-'));
  t.after(() => fs.rmSync(wurzel, { recursive: true, force: true }));
  const repo = path.join(wurzel, 'repo'), fake = path.join(wurzel, 'fake'), pruef = path.join(wurzel, 'pruef');
  const datei = (ort, inhalt, modus = 0o644) => {
    fs.mkdirSync(path.dirname(ort), { recursive: true });
    fs.writeFileSync(ort, inhalt, { mode: modus });
  };
  const ziel = path.join(repo, '.claude/skills/ui-design-check');
  fs.mkdirSync(ziel, { recursive: true });
  for (const n of [...SKRIPTE, 'gemeinsam.sh', 'laufwerte.py', 'triage.py']) fs.copyFileSync(path.join(HIER, n), path.join(ziel, n));
  datei(path.join(ziel, 'eins.test.mjs'), '');
  const app = path.join(repo, 'src/frontend/app');
  datei(path.join(app, 'scripts/a.test.mjs'), '');
  datei(path.join(app, 'scripts/b.test.mjs'), '');
  for (const n of ['eslint-ratchet', 'stylelint-ratchet', 'changelog-json']) datei(path.join(app, `scripts/${n}.mjs`), '');
  datei(path.join(app, 'src/app/seite.ts'), 'eins');
  datei(path.join(app, 'src/environments/changelog.ts'), '1');
  datei(path.join(app, 'src/environments/changelog-data.ts'), '1');
  datei(path.join(repo, 'src/api/x.cs'), '');
  datei(path.join(repo, '.gitignore'), 'runs/\ndist/\n');
  datei(path.join(repo, 'tools/ui-sweep/sweep.sh'), SWEEP_ATTRAPPE, 0o755);
  datei(path.join(repo, 'tools/ui-sweep/x.test.mjs'), '');
  datei(path.join(fake, 'report.json'), JSON.stringify({ shots: aufnahmen }));
  datei(path.join(fake, 'changelog.json'), JSON.stringify([{ version }, { version: '1.0.0' }]));
  datei(path.join(fake, 'bin/npx'), NPX_ATTRAPPE, 0o755);
  datei(path.join(fake, 'frei'), String(frei));
  datei(path.join(fake, 'bin/free'), '#!/bin/sh\necho "Mem: 40000 1 1 1 1 $(cat "$FAKE/frei")"\n', 0o755);
  // Prüft das Muster wirklich, gegen Befehlszeilen, die wie ein Sweep aussehen, aber keiner sind, und auf Wunsch gegen einen echten.
  datei(path.join(fake, 'prozesse'), [...KEIN_SWEEP, ...(sweepLaeuft ? [SWEEP_PROZESSE[0]] : [])].join('\n') + '\n');
  datei(path.join(fake, 'bin/pgrep'), '#!/bin/sh\nexec grep -qE -- "$2" "$FAKE/prozesse"\n', 0o755);
  datei(path.join(fake, 'bin/docker'), DOCKER_ATTRAPPE, 0o755);
  datei(path.join(fake, 'api.log'), 'info: nichts\n');
  datei(path.join(fake, 'api.aeltestes'), '2026-01-01T00:00:00.000000000Z info: Start\n');
  datei(path.join(fake, 'bin/curl'), '#!/bin/sh\ncase "$*" in *http_code*) printf 404 ;; *) cat "$FAKE/changelog.json" ;; esac\n', 0o755);
  const env = { ...ENV, PATH: `${fake}/bin:${ENV.PATH}`, FAKE: fake, UI_REVIEW_DIR: pruef, UI_WARTE_TAKT: '0.1', UI_WARTE_MAX: '1',
    UI_VERSION_TAKT: '0.1', UI_VERSION_MAX: '1', UI_SPEICHER_MAX: '1',
    GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
  const git = (...a) => { const r = lauf('git', ['-C', repo, ...a], { env }); assert.equal(r.rc, 0, r.aus); };
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'eins'); git('update-ref', 'refs/remotes/origin/master', 'HEAD');
  return {
    repo, fake, pruef, app, git, datei, runs: path.join(repo, 'tools/ui-sweep/runs'),
    start: (name, args, mehr = {}) => lauf(path.join(ziel, name), args, { env: { ...env, ...mehr } }),
    // Im Hintergrund starten, nach „bereit“ mit dem Signal beenden; gibt Exitcode bzw. Signal.
    // „mehr“: zusätzliche Umgebung. Wer auf einen Zwischenstand wartet („wartet_auf“), hält ihn damit lange genug offen:
    // mit UI_VERSION_MAX=1 endet das Warten am nächsten Sekundenwechsel, unter Last vor dem ersten Blick des Tests.
    abwuergen: async (name, args, signal, bereit, mehr = {}) => {
      const k = spawn(path.join(ziel, name), args, { env: { ...env, ...mehr }, stdio: 'ignore' });
      const ende = new Promise(r => k.on('exit', (code, sig) => r(code ?? sig)));
      await bis(bereit, `${name} ${args.join(' ')}`);
      k.kill(signal);
      return ende;
    },
    werte: (...args) => lauf('python3', [path.join(ziel, 'laufwerte.py'), ...args], { env }),
    aufrufe: name => { const d = path.join(fake, name); return fs.existsSync(d) ? fs.readFileSync(d, 'utf8').trim().split('\n') : []; },
    status: () => JSON.parse(fs.readFileSync(path.join(pruef, 'basislauf-status.json'), 'utf8')),
    // Nach einem KILL hält ein verwaistes Kind (sleep, curl) die Sperre noch einen Takt lang.
    sperreFrei: name => lauf('flock', ['-n', path.join(pruef, 'sperren', name), 'true'], { env }).rc === 0,
    basis: () => { const d = path.join(pruef, 'baseline-run'); return fs.existsSync(d) ? fs.readFileSync(d, 'utf8').trim() : null; },
  };
}

// ------------------------------------------------------------------------------------------------ Form und Aufruf
test('alle Skripte sind gültiges bash und ausführbar', () => {
  for (const n of [...SKRIPTE, 'gemeinsam.sh']) assert.equal(lauf('bash', ['-n', path.join(HIER, n)]).aus, '', n);
  for (const n of SKRIPTE) assert.ok(fs.statSync(path.join(HIER, n)).mode & 0o100, n);
});

test('--help zeigt Aufruf und Exitcodes', () => {
  for (const n of SKRIPTE) {
    const r = skill(n, ['--help']);
    assert.equal(r.rc, 0);
    assert.match(r.aus, new RegExp(`Aufruf: ${n}`));
    assert.match(r.aus, /Exitcodes: 0/);
    assert.doesNotMatch(r.aus, /set -uo/);
  }
});

test('SKILL.md nennt nur Skripte, Optionen und Schritte, die es gibt', () => {
  const text = fs.readFileSync(path.join(HIER, 'SKILL.md'), 'utf8');
  let geprueft = 0;
  for (const n of SKRIPTE) {
    const hilfe = skill(n, ['--help']).aus;
    for (const m of text.matchAll(new RegExp(n.replace('.', '[.]') + '( [^`#\\n]*)', 'g'))) {
      for (const o of m[1].match(/--[a-z][a-z-]*/g) ?? []) {
        geprueft++;
        assert.ok(hilfe.includes(o), n + ' ' + o);
      }
    }
  }
  assert.ok(geprueft > 10, 'Aufrufe nicht gefunden');
  const schritte = skill('pruefkette.sh', ['--liste']).zeilen;
  for (const m of text.matchAll(/(?:--nur |^\| .* \| `)([a-z-]+(?:,[a-z-]+)+)/gm)) {
    for (const s of m[1].split(',')) assert.ok(schritte.includes(s) || s === 'test-', s);
  }
  for (const m of text.matchAll(/\$SKILL\/([a-z-]+[.](?:sh|py|mjs))/g)) assert.ok(fs.existsSync(path.join(HIER, m[1])), m[1]);
});

test('falscher Aufruf gibt Exitcode 2', () => {
  for (const [n, ...args] of [
    ['pruefkette.sh', '--nur', 'node-tests,gibt-es-nicht'], ['pruefkette.sh', '--nur'], ['pruefkette.sh', '--quatsch'],
    ['pruefkette.sh', '--nur', 'test-app-ci', '--trocken'],
    ['selbstpruefung.sh'], ['selbstpruefung.sh', '--route', 'help'], ['selbstpruefung.sh', '--area', 'kurse'],
    ['selbstpruefung.sh', '--route', 'rookhub__help', '--area', 'kurse'], ['selbstpruefung.sh', '--route', 'rookhub__help', '--projekt', 'quatsch'],
    ['selbstpruefung.sh', '--route', 'rookhub__help', '--vorher', 'gibt-es-nicht'],
    ['basislauf.sh'], ['basislauf.sh', '--version', 'neu'], ['basislauf.sh', '--version', '1.2.3', '--umfang', 'halb'],
  ]) assert.equal(skill(n, args).rc, 2, [n, ...args].join(' '));
});

// ------------------------------------------------------------------------------------------------ pruefkette.sh
test('pruefkette --liste nennt alle Schritte in fester Reihenfolge', () => {
  const projekte = ['app', 'turnier', 'kidhub', 'leaguehub', 'clubhub'];
  assert.deepEqual(skill('pruefkette.sh', ['--liste']).zeilen, ['node-tests', 'ratschen', 'changelog-json', 'build-app', 'build-hubs',
    ...projekte.map(p => `test-${p}`), ...projekte.map(p => `test-${p}-ci`), 'sweep-tests', 'backend']);
});

// Die Kette ersetzt lokal die CI-Jobs: bekommt die CI einen Schritt dazu, muss die Kette ihn auch haben. Verglichen wird mit
// den Befehlen, die --trocken zeigt (ein Kommentar im Skript zählt also nicht), ohne Anführungszeichen.
test('jeder Befehl der CI-Jobs build-frontend und build-frontend-hubs steht in der Kette', () => {
  const yml = fs.readFileSync(path.join(REPO, '.github/workflows/test.yml'), 'utf8').split('\n');
  const befehle = [];
  for (const job of ['build-frontend', 'build-frontend-hubs']) {
    const von = yml.indexOf(`  ${job}:`);
    assert.ok(von > 0, `Job ${job} fehlt`);
    const bis = yml.findIndex((z, i) => i > von && /^ {2}[^ ]/.test(z));
    const zeilen = yml.slice(von, bis < 0 ? undefined : bis);
    for (let i = 0; i < zeilen.length; i++) {
      const m = /^( *)(?:- )?run: (.*)$/.exec(zeilen[i]);
      if (!m) continue;
      if (!/^[|>]/.test(m[2])) { befehle.push(m[2].trim()); continue; }
      while (i + 1 < zeilen.length && (/^ *$/.test(zeilen[i + 1]) || zeilen[i + 1].search(/[^ ]/) > m[1].length)) {
        const z = zeilen[++i].trim();
        if (z && !z.startsWith('#')) befehle.push(z);
      }
    }
  }
  const schlicht = s => s.replace(' --summary "$GITHUB_STEP_SUMMARY"', '').replace(/["'\\]/g, '');
  const kette = new Set(skill('pruefkette.sh', ['--trocken']).zeilen.map(z => schlicht(z.trim())));
  const noetig = befehle.filter(b => b !== 'npm ci' && !b.startsWith('echo "CHROME_BIN='));
  assert.ok(noetig.length >= 25, `nur ${noetig.length} Befehle in den CI-Jobs gefunden`);
  assert.deepEqual(noetig.filter(b => !kette.has(schlicht(b))), [], 'fehlen in pruefkette.sh');
});

test('pruefkette --trocken: zweiter Chrome, Backend nur bei Änderungen', t => {
  const u = umgebung(t);
  let r = u.start('pruefkette.sh', ['--trocken']);
  assert.match(r.aus, /^test-app-ci \(übersprungen: CHROME_BIN_CI/m);
  assert.match(r.aus, /^backend \(übersprungen: keine Änderung/m);
  r = u.start('pruefkette.sh', ['--trocken'], { CHROME_BIN_CI: '/bin/sh' });
  assert.match(r.aus, /^ {2}env CHROME_BIN=\/bin\/sh npx ng test kidhub --watch=false --browsers=ChromeHeadlessNoSandbox$/m);
  u.datei(path.join(u.repo, 'src/api/neu.cs'), '');
  assert.match(u.start('pruefkette.sh', ['--trocken']).aus, /^backend$/m);
  assert.match(u.start('pruefkette.sh', ['--trocken', '--ohne-backend']).aus, /^backend \(übersprungen: --ohne-backend\)$/m);
  fs.rmSync(path.join(u.repo, 'src/api/neu.cs'));
  u.datei(path.join(u.repo, '.claude/skills/ui-design-check/neu.md'), '');
  assert.match(u.start('pruefkette.sh', ['--trocken']).aus, /^backend \(übersprungen/m);
  u.datei(path.join(u.app, 'src-leaguehub/leaguehub.scss'), '');   // HubFontHashTests liest sie
  assert.match(u.start('pruefkette.sh', ['--trocken']).aus, /^backend$/m);
  assert.ok(!fs.existsSync(u.pruef), '--trocken legt nichts an');
});

test('pruefkette läuft nach einem roten Schritt weiter und nennt am Ende alle roten', t => {
  const u = umgebung(t);
  u.datei(path.join(u.app, 'scripts/a.test.mjs'), 'process.exit(1)');
  u.datei(path.join(u.app, 'scripts/eslint-ratchet.mjs'), 'process.exit(3)');
  const log = path.join(u.pruef, 'kette');
  const r = u.start('pruefkette.sh', ['--nur', 'test-kidhub,ratschen,node-tests,changelog-json', '--log', log]);
  assert.equal(r.rc, 1, r.aus);
  const status = fs.readFileSync(path.join(log, 'status'), 'utf8').trim().split('\n');
  assert.match(status[0], /^Teillauf .*node-tests,ratschen,changelog-json,test-kidhub$/);
  assert.match(status[1], /^node-tests \| 1 \| \d+ s \| pass 1 fail 1; rot: node --test scripts\/a[.]test[.]mjs$/);
  assert.match(status[2], /^ratschen \| 3 \| .*rot: node scripts\/eslint-ratchet[.]mjs$/);
  assert.match(status[3], /^changelog-json \| 0 /);
  assert.match(status[4], /^test-kidhub \| 0 \| .*TOTAL: 7 SUCCESS$/);
  assert.equal(status.at(-1), 'ROT: node-tests,ratschen');
  assert.match(fs.readFileSync(path.join(log, 'ratschen.log'), 'utf8'), /stylelint-ratchet/);
  assert.equal(u.start('pruefkette.sh', ['--pruefe-stand', log]).rc, 1, 'ein roter Lauf belegt nichts');
});

test('pruefkette vermerkt Übersprungenes und verweigert einen belegten Protokollordner', t => {
  const u = umgebung(t);
  const log = path.join(u.pruef, 'kette');
  const r = u.start('pruefkette.sh', ['--log', log]);   // build-app ist rot: in der Attrappe gibt es kein prerender-landing.mjs
  assert.equal(r.rc, 1);
  assert.equal(r.zeilen.at(-1), 'ROT: build-app');
  assert.match(r.zeilen.at(-2), /^Übersprungen: test-app-ci,.*,backend$/);
  assert.equal(u.aufrufe('npx').filter(z => z.startsWith('ng test')).length, 5);
  assert.equal(u.start('pruefkette.sh', ['--log', log]).rc, 2);
});

// Attrappen, mit denen die ganze Kette grün wird: Vorrendern schreibt, was die Prüfungen danach verlangen; dotnet geht gut aus.
function gruene_kette(u) {
  const d = {
    'landing.html': 'your chess training in one place', 'landing-de.html': 'RookHub – dein Schachtraining an einem Ort',
    'feature-woodpecker.html': 'application/ld+json', 'feature-de-live-boards.html': 'application/ld+json',
    'sitemap.xml': '<loc>https://rookhub.org/de/features/woodpecker</loc>\n<loc>https://rookhub.org/</loc>', 'robots.txt': 'Disallow: /\n',
    'assets/changelog.json': '[]',
    'ngsw.json': JSON.stringify({ assetGroups: [{ name: 'a', urls: ['/assets/changelog.json'], installMode: 'lazy', updateMode: 'lazy' }] }),
  };
  u.datei(path.join(u.app, 'scripts/prerender-landing.mjs'), `import fs from 'node:fs';
fs.mkdirSync('dist/app/browser/assets', { recursive: true });
for (const [n, t] of Object.entries(${JSON.stringify(d)})) fs.writeFileSync('dist/app/browser/' + n, t);
`);
  u.datei(path.join(u.fake, 'bin/dotnet'), '#!/bin/sh\necho "Passed!  - Failed:     0, Passed:     3, Skipped: 0"\n', 0o755);
  u.datei(path.join(u.repo, 'tests/RookHub.Api.Tests/x.cs'), '');
  u.git('add', '-A'); u.git('commit', '-qm', 'kette');
  return u;
}

test('ein Teillauf belegt den Stand nur zusammen mit dem Lauf davor, und nur für unveränderte Schritte', t => {
  const u = gruene_kette(umgebung(t));
  const ordner = n => path.join(u.pruef, n);
  const kette = (...a) => u.start('pruefkette.sh', a);
  assert.equal(kette('--nur', 'changelog-json', '--log', ordner('allein')).rc, 0);
  const r = kette('--pruefe-stand', ordner('allein'));
  assert.equal(r.rc, 1, 'ein einzelner Schritt ist kein Beleg');
  assert.match(r.aus, /test-app: nicht gelaufen/);

  assert.equal(kette('--log', ordner('ganz')).rc, 0);
  assert.equal(kette('--pruefe-stand', ordner('ganz')).rc, 0);
  // Korrektur an geteiltem Code, danach nur node-tests: die übrigen Schritte haben sie nicht gesehen.
  fs.writeFileSync(path.join(u.app, 'src/app/seite.ts'), 'korrigiert');
  assert.equal(kette('--nur', 'node-tests', '--nach', ordner('ganz'), '--log', ordner('eins')).rc, 0);
  const offen = kette('--pruefe-stand', ordner('eins'));
  assert.equal(offen.rc, 1);
  const rest = /--nur ([a-z,-]+) --nach/.exec(offen.aus)[1];
  assert.equal(rest, 'ratschen,changelog-json,build-app,build-hubs,test-app,test-turnier,test-kidhub,test-leaguehub,test-clubhub,sweep-tests,backend');
  assert.equal(kette('--nur', rest, '--nach', ordner('eins'), '--log', ordner('zwei')).rc, 0);
  assert.equal(kette('--pruefe-stand', ordner('zwei')).rc, 0);
  // Nur eine Oberfläche geändert: die übrigen behalten ihr Ergebnis.
  u.datei(path.join(u.app, 'src-kidhub/app/neu.ts'), '');
  assert.equal(/--nur ([a-z,-]+) --nach/.exec(kette('--pruefe-stand', ordner('zwei')).aus)[1],
    'node-tests,ratschen,changelog-json,build-hubs,test-app,test-kidhub,sweep-tests,backend');
  // Ein roter Schritt bleibt rot, bis er wiederholt ist.
  fs.rmSync(path.join(u.app, 'src-kidhub'), { recursive: true });
  const ratsche = path.join(u.app, 'scripts/eslint-ratchet.mjs');
  fs.writeFileSync(ratsche, 'process.exit(1)');
  assert.equal(kette('--nur', 'ratschen', '--nach', ordner('zwei'), '--log', ordner('drei')).rc, 1);
  fs.writeFileSync(ratsche, '');
  assert.match(kette('--pruefe-stand', ordner('drei')).aus, /^ratschen: zuletzt rot/m);
  // --ohne-backend ist kein Beleg, und --nach braucht --nur und einen Lauf.
  assert.equal(kette('--ohne-backend', '--log', ordner('ohne')).rc, 0);
  assert.match(kette('--pruefe-stand', ordner('ohne')).aus, /^backend: nicht gelaufen/m);
  assert.equal(kette('--nach', ordner('ganz')).rc, 2);
  assert.equal(kette('--nur', 'node-tests', '--nach', ordner('gibt-es-nicht')).rc, 2);
});

test('--pruefe-stand: gleich bei Changelog und Commit, anders bei Quelldatei und neuer Datei', t => {
  const u = gruene_kette(umgebung(t));
  const seite = path.join(u.app, 'src/app/seite.ts'), log = path.join(u.pruef, 'kette');
  const pruefe = () => u.start('pruefkette.sh', ['--pruefe-stand', log]);
  assert.equal(pruefe().rc, 1, 'ohne Lauf');
  const r0 = u.start('pruefkette.sh', ['--log', log]);
  assert.equal(r0.rc, 0, r0.aus);
  assert.equal(pruefe().rc, 0, pruefe().aus);
  assert.match(pruefe().aus, /Übersprungen: test-app-ci,/);
  fs.writeFileSync(path.join(u.app, 'src/environments/changelog.ts'), '2');
  fs.writeFileSync(path.join(u.app, 'src/environments/changelog-data.ts'), '2');
  assert.equal(pruefe().rc, 0, pruefe().aus);   // Version und Changelog zählen nicht
  const index = fs.readFileSync(path.join(u.repo, '.git/index'));
  pruefe();
  assert.deepEqual(fs.readFileSync(path.join(u.repo, '.git/index')), index, 'der Index des Repos bleibt unberührt');
  u.git('commit', '-qam', 'zwei');
  assert.equal(pruefe().rc, 0, 'derselbe Inhalt, nur committet');
  fs.writeFileSync(seite, 'zwei');
  const r = pruefe();
  assert.equal(r.rc, 1);
  assert.match(r.aus, /abweichende Dateien: 1 \(src\/frontend\/app\/src\/app\/seite[.]ts\)/);
  fs.writeFileSync(seite, 'eins');
  assert.equal(pruefe().rc, 0);
  u.datei(path.join(u.app, 'src/app/neu.ts'), '');
  assert.equal(pruefe().rc, 1, 'neue Datei');
});

// ------------------------------------------------------------------------------------------------ selbstpruefung.sh
test('selbstpruefung --trocken: Projekte aus den Routen, Optionen ohne und mit --global', t => {
  const u = umgebung(t);
  let z = u.start('selbstpruefung.sh', ['--route', 'rookhub__help,rookhub__courses,kidhub__start', '--trocken']).zeilen;
  assert.deepEqual(z.filter(x => x.startsWith('bauen')), ['bauen: npx ng build app', 'bauen: npx ng build kidhub']);
  assert.match(z[2], /^aufnehmen: [.]\/sweep[.]sh --local --route rookhub__help,rookhub__courses,kidhub__start --app rookhub,kidhub --viewport mobile,laptop --theme dark,light --auth anon,user,admin --compare none --name selbst-\d{6}$/);
  const vorher = path.join(u.runs, 'voll'), boox = path.join(u.runs, 'boox');
  u.datei(path.join(vorher, 'shots/a__anon__mobile__dark.png'), '');
  u.datei(path.join(boox, 'shots/a__anon__boox__eink__s200.png'), '');
  z = u.start('selbstpruefung.sh', ['--area', 'kurse', '--projekt', 'app', '--global', '--vorher', boox, '--vorher', 'voll', '--trocken']).zeilen
    .filter(x => x.startsWith('aufnehmen'));
  assert.equal(z.length, 2);
  assert.match(z[0], /--area kurse --app rookhub --viewport mobile,tablet,laptop,wide --theme dark,light --auth anon,user,admin,empty,trainer --compare voll /);
  assert.match(z[1], /--viewport boox --theme eink --ui-scale 200 --auth anon,user --compare boox --name selbst-boox-/);
  assert.deepEqual(u.aufrufe('sweep'), []);
});

test('selbstpruefung: Leerraum in --route, und jede Id braucht ein Projekt, egal in welcher Reihenfolge', t => {
  const u = umgebung(t);
  const r = u.start('selbstpruefung.sh', ['--route', ' rookhub__help, kidhub__start ,,', '--trocken']);
  assert.deepEqual(r.zeilen.slice(0, 2), ['bauen: npx ng build app', 'bauen: npx ng build kidhub']);
  assert.match(r.zeilen[2], /--route rookhub__help,kidhub__start --app rookhub,kidhub /);
  for (const route of ['help,rookhub__x', 'rookhub__x,help', ' , ']) {
    assert.equal(u.start('selbstpruefung.sh', ['--route', route, '--trocken']).rc, 2, route);
  }
  assert.match(u.start('selbstpruefung.sh', ['--route', 'rookhub__x,help', '--projekt', 'turnier', '--trocken']).aus, /--app turnier,rookhub /);
});

test('selbstpruefung: eine verlangte Route ohne Aufnahme ist rot und wird genannt', t => {
  const u = umgebung(t);
  const r = u.start('selbstpruefung.sh', ['--route', 'rookhub__help,rookhub__gibtsnicht']);
  assert.equal(r.rc, 1);
  assert.match(r.zeilen.at(-1), /^SELBSTPRUEFUNG ROT grund=route-fehlt lauf=/);
  assert.match(r.aus, /KEINE Aufnahme von „rookhub__gibtsnicht“/);
  assert.doesNotMatch(r.aus, /von „rookhub__help“/);
  const bericht = { shots: [AUFNAHME], unresolved: [{ id: 'rookhub__g-token (anon)', missing: ['gameShareToken'] }], noDataSkipped: 2 };
  fs.writeFileSync(path.join(u.fake, 'report.json'), JSON.stringify(bericht));
  assert.match(u.start('selbstpruefung.sh', ['--route', 'rookhub__help']).aus, /rookhub__g-token \(anon\): gameShareToken[^]*ausgelassen: 2/);
});

test('von außen beendet: Bau und Sweep enden mit, die Sperre wird nicht vorher frei', async t => {
  const u = umgebung(t);
  const args = ['--route', 'rookhub__help'];
  u.datei(path.join(u.fake, 'bau-langsam'), '');
  assert.equal(await u.abwuergen('selbstpruefung.sh', args, 'SIGTERM', () => u.aufrufe('npx').length === 1), 143);
  // Mit SIGKILL läuft der Bau weiter; der nächste Aufruf wartet, bis auch er fertig ist.
  await u.abwuergen('selbstpruefung.sh', args, 'SIGKILL', () => u.aufrufe('npx').length === 2);
  const r = u.start('selbstpruefung.sh', args);
  assert.equal(r.rc, 0, r.aus);
  assert.match(r.aus, /Ein anderer Bau oder Testlauf ist dran/);
  assert.equal(u.aufrufe('bau-ende').length, 2, 'der mit TERM beendete Bau lief weiter');
  fs.rmSync(path.join(u.fake, 'bau-langsam'));
  u.datei(path.join(u.fake, 'sweep-langsam'), '');
  const vorher = u.aufrufe('sweep').length;
  assert.equal(await u.abwuergen('selbstpruefung.sh', args, 'SIGTERM', () => u.aufrufe('sweep').length > vorher), 143);
  await warte(2200);
  assert.deepEqual(u.aufrufe('sweep-ende'), []);
});

test('.angular/cache ist nach Bau und Testschritt weg', t => {
  const u = umgebung(t);
  const cache = path.join(u.app, '.angular/cache');
  for (const [name, args] of [['selbstpruefung.sh', ['--route', 'rookhub__help']], ['pruefkette.sh', ['--nur', 'test-kidhub']]]) {
    u.datei(path.join(cache, 'x'), '');
    assert.equal(u.start(name, args).rc, 0);
    assert.ok(!fs.existsSync(cache), name);
  }
});

test('ein fremder Sweep wird an seiner Befehlszeile erkannt, ein Editor oder pgrep selbst nicht', () => {
  const muster = /pgrep -f '([^']+)'/.exec(fs.readFileSync(path.join(HIER, 'gemeinsam.sh'), 'utf8'))[1];
  const trifft = z => lauf('grep', ['-qE', '--', muster], { input: z + '\n' }).rc === 0;
  for (const z of SWEEP_PROZESSE) assert.ok(trifft(z), z);
  for (const z of KEIN_SWEEP) assert.ok(!trifft(z), z);
});

test('selbstpruefung: baut, nimmt auf, stellt Vorher und Nachher nebeneinander', t => {
  const u = umgebung(t);
  u.datei(path.join(u.runs, 'alt', AUFNAHME.file), '');
  const r = u.start('selbstpruefung.sh', ['--route', 'rookhub__help', '--vorher', 'alt']);
  assert.equal(r.rc, 0, r.aus);
  assert.deepEqual(u.aufrufe('npx'), ['ng build app']);
  const ordner = /^SELBSTPRUEFUNG OK lauf=(.+)$/.exec(r.zeilen.at(-1))[1];
  assert.ok(r.zeilen.includes(['-', path.join(ordner, AUFNAHME.file), path.join(u.runs, 'alt', AUFNAHME.file)].join('\t')), r.aus);
  assert.doesNotMatch(r.aus, /geheimesToken/, 'das Sweep-Protokoll gehört nicht auf die Konsole');
});

test('selbstpruefung baut nicht, wenn ein späterer Bau schon gut ausging', t => {
  const u = umgebung(t);
  u.start('selbstpruefung.sh', ['--route', 'rookhub__help']);
  const [kopie] = fs.readdirSync(path.join(u.pruef, 'bau'));
  const gut = path.join(u.pruef, 'bau', kopie, 'app.gut');
  u.start('selbstpruefung.sh', ['--route', 'rookhub__help']);
  assert.equal(u.aufrufe('npx').length, 2, 'ein Bau VOR dem Aufruf enthält die eigenen Änderungen nicht sicher');
  fs.writeFileSync(gut, String(BigInt(Date.now() + 3_600_000) * 1_000_000n));
  assert.match(u.start('selbstpruefung.sh', ['--route', 'rookhub__help']).aus, /Bau app: nicht nötig/);
  assert.equal(u.aufrufe('npx').length, 2);
});

test('selbstpruefung: eigener Exitcode je Fehlerart', t => {
  const arten = [
    [{ aufnahmen: [{ ...AUFNAHME, failedRequests: [ANFRAGE_TOKEN] }] }, 1, /^SELBSTPRUEFUNG ROT grund=befunde lauf=/],
    [{ aufnahmen: [] }, 1, /grund=keine-aufnahme/],
    [{ rot: 'bau-rot' }, 3, /grund=bau-app$/],
    [{ frei: 3000 }, 4, /grund=speicher$/],
    [{ sweepLaeuft: true }, 5, /grund=fremder-sweep$/],
    [{ rot: 'sweep-rot' }, 6, /grund=sweep$/],
  ];
  for (const [fall, rc, letzte] of arten) {
    const u = umgebung(t, fall);
    if (fall.rot) u.datei(path.join(u.fake, fall.rot), '');
    const r = u.start('selbstpruefung.sh', ['--route', 'rookhub__help']);
    assert.equal(r.rc, rc, r.aus);
    assert.match(r.zeilen.at(-1), letzte);
    if (rc === 3) assert.match(r.aus, /src\/app\/kaputt[.]ts:12:4/);
    assert.doesNotMatch(r.aus, /abcDEF123|geheimesToken/);
  }
});

// ------------------------------------------------------------------------------------------------ basislauf.sh
test('Eintrage-Regel: nur mit Bericht und leeren Blöcken 1 und 2, der alte Wert wird gesichert', t => {
  const u = umgebung(t);
  const ordner = path.join(u.runs, '20270101_0000_neu');
  fs.mkdirSync(u.pruef);
  const schreibe = (triage, bericht = { shots: [AUFNAHME] }) => {
    fs.rmSync(ordner, { recursive: true, force: true });
    fs.mkdirSync(path.join(ordner, 'review'), { recursive: true });
    if (bericht) fs.writeFileSync(path.join(ordner, 'report.json'), JSON.stringify(bericht));
    if (triage) fs.writeFileSync(path.join(ordner, 'review/triage.json'), JSON.stringify(triage));
  };
  const leer = { server: [], client: [], werkzeug: [], 'falz-knapp': [], design: [], apiExceptions: [] };
  const punkt = [{ key: 'GET /api/x → 500', count: 1 }];
  fs.writeFileSync(path.join(u.pruef, 'baseline-run'), 'alt\n');
  for (const [was, triage, bericht] of [
    ['Block 1', { ...leer, server: punkt }], ['Block 2', { ...leer, client: punkt }],
    ['API-Exception', { ...leer, apiExceptions: [{ exception: 'XException', where: 'at y', count: 1 }] }],
    ['ohne Bericht', leer, null], ['ohne Sortierung', null], ['ohne Aufnahmen', leer, { shots: [] }],
    ['nachgebauter Bericht', leer, { shots: [AUFNAHME], reconstructed: true }],
  ]) {
    schreibe(triage, bericht);
    assert.equal(u.werte('basis', ordner, u.pruef).rc, 1, was);
    assert.equal(u.basis(), 'alt', was);
  }
  schreibe({ ...leer, werkzeug: punkt, design: punkt });
  assert.equal(u.werte('basis', ordner, u.pruef, '--probe').rc, 1, 'ein Probelauf ersetzt keine Basis');
  assert.equal(u.basis(), 'alt');
  for (let i = 0; i < 2; i++) {   // zweimal: der gesicherte alte Wert darf nicht vom neuen überschrieben werden
    assert.equal(u.werte('basis', ordner, u.pruef).rc, 0);
    assert.equal(u.basis(), '20270101_0000_neu');
    assert.equal(fs.readFileSync(path.join(u.pruef, 'baseline-run.vorher'), 'utf8'), 'alt\n');
  }
});

test('ein Lauf mit weniger Umfang ersetzt die Basis nicht', t => {
  const u = umgebung(t);
  const lege = (name, auth) => {
    u.datei(path.join(u.runs, name, 'report.json'), JSON.stringify({ shots: [AUFNAHME], matrix: { viewport: ['mobile'], theme: ['dark'], auth } }));
    u.datei(path.join(u.runs, name, 'review/triage.json'), '{}');
  };
  lege('20270101_0000_voll', ['anon', 'user', 'admin', 'empty', 'trainer']);
  lege('20270102_0000_klein', ['anon', 'user', 'admin']);
  u.datei(path.join(u.pruef, 'baseline-run'), '20270101_0000_voll\n');
  const r = u.werte('basis', path.join(u.runs, '20270102_0000_klein'), u.pruef);
  assert.equal(r.rc, 1);
  assert.match(r.aus, /weniger Umfang .*auth: empty, trainer/);
  assert.equal(u.basis(), '20270101_0000_voll');
  // basislauf.sh sagt es schon vor dem Lauf.
  const b = u.start('basislauf.sh', ['--version', '1.2.3']);
  assert.equal(b.rc, 2);
  assert.match(b.aus, /--umfang voll/);
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3', '--umfang', 'voll', '--trocken']).rc, 0);
  lege('20270103_0000_voll2', ['anon', 'user', 'admin', 'empty', 'trainer']);
  assert.equal(u.werte('basis', path.join(u.runs, '20270103_0000_voll2'), u.pruef).rc, 0);
});

test('Statusdatei und Konsole zeigen keine Zugriffs-Token', () => {
  const py = `import sys; sys.path.insert(0, sys.argv[1]); import laufwerte\nfor z in sys.stdin: print(laufwerte.ohne_token(z.rstrip('\\n')))`;
  const maske = zeilen => lauf('python3', ['-B', '-c', py, HIER], { input: zeilen.join('\n') + '\n' }).zeilen;
  assert.deepEqual(maske([
    'GET /api/x?accessToken=abc123def456ghi789jkl012&seite=2 → 404', 'GET /api/share/a8k2m9x7q4w1e5r6t3y0abcd → 404',
    'GET https://dev.test/api/stream?ticket=abcdefgh12345 → 401', 'GET /api/analysis-rooms/aBcDeFgHiJ/stream → 410',
    'GET /api/analysis-rooms/#a8k2m9x7q → 404', 'GET /api/league/s/kurztoken/club → 404', 'Seitenfehler: /live/abcdefghij',
    'GET /api/neu/a8k2m9x7q4 → 404',
  ]), [
    'GET /api/x?accessToken=…&seite=… → 404', 'GET /api/share/… → 404',
    'GET https://dev.test/api/stream?ticket=… → 401', 'GET /api/analysis-rooms/…/stream → 410',
    'GET /api/analysis-rooms/… → 404', 'GET /api/league/s/…/club → 404', 'Seitenfehler: /live/…',
    'GET /api/neu/… → 404',
  ]);
  // Was man zum Zuordnen braucht, bleibt lesbar.
  const klar = ['GET /api/repertoires/#/lines → 500', 'state-step: rookhub__guess-guessId--zug2-gespielt: kein Knopf',
    'at RookHub.Api.Services.Games.GameAnalysisService.Run(Int32 id) in /src/api/Services/Base64Url.cs:line 12', 'GET /api/games/shared/# → 404'];
  assert.deepEqual(maske(klar), klar);
});

test('basislauf --trocken: Läufe je Umfang, ohne Fundlauf ohne Bildvergleich', t => {
  const u = umgebung(t);
  const nimm = (...a) => u.start('basislauf.sh', ['--version', '1.2.3', '--trocken', ...a]).zeilen.filter(z => z.startsWith('aufnehmen'));
  assert.deepEqual(nimm(), ['aufnehmen: ./sweep.sh --auth anon,user,admin --compare none --name basis-1.2.3']);
  assert.deepEqual(nimm('--umfang', 'voll', '--name', 'd'), [
    'aufnehmen: ./sweep.sh --viewport mobile,tablet,laptop,wide --theme dark,light --auth anon,user,admin,empty,trainer --compare none --name d',
    'aufnehmen: ./sweep.sh --viewport boox --theme eink --ui-scale 200 --auth anon,user --compare none --name d-boox',
    'aufnehmen: ./sweep.sh --lang en --auth anon,user --compare none --name d-en',
  ]);
  assert.ok(!fs.existsSync(u.pruef));
});

// ---- Bildvergleich und Vormerken. Aufnahmen: Name ohne .png → Status des Bildvergleichs.
const verglichen = (bilder, mehr = {}) => JSON.stringify({ comparedWith: 'MIT', ...mehr,
  shots: Object.entries(bilder).map(([n, status]) => ({ ...AUFNAHME, file: 'shots/' + n + '.png', diff: status && { status } })) });
const png = (...namen) => namen.map(n => n + '.png');
const FUND = ['20261231_0000_fund', '20261231_0100_fund-boox', '20261231_0200_fund-en'];

function mit_laeufen(t) {
  const u = umgebung(t);
  const lege = (name, matrix) => u.datei(path.join(u.runs, name, 'report.json'), JSON.stringify({ shots: [AUFNAHME], matrix }))
    ?? fs.mkdirSync(path.join(u.runs, name, 'shots'), { recursive: true });
  lege(FUND[0], { viewport: ['mobile'], lang: ['de'] });
  lege(FUND[1], { viewport: ['boox'], lang: ['de'] });
  lege(FUND[2], { viewport: ['mobile'], lang: ['en'] });
  const liste = path.join(u.pruef, 'screened.json');
  return {
    ...u, liste,
    gesichtet: () => JSON.parse(fs.readFileSync(liste, 'utf8')),
    sichte: (...namen) => u.datei(liste, JSON.stringify(png(...namen))),
    // Nachprüflauf mit Paketen, wie select.py sie schreibt; fertig gesichtet ist er erst mit candidates.json (merge.py).
    nachpruefung: (name, datei, fertig, ...namen) => {
      lege(name, { viewport: ['mobile'], lang: ['de'] });
      u.datei(path.join(u.runs, name, 'review', datei), JSON.stringify([{ batch: 1, shots: png(...namen).map(n => ({ file: 'shots/' + n })) }]));
      if (fertig) u.datei(path.join(u.runs, name, 'review/candidates.json'), '[]');
    },
    select: lauf_ => lauf('python3', [path.join(HIER, 'select.py'), lauf_], { env: { ...ENV, UI_REVIEW_DIR: u.pruef } }),
  };
}

test('entsichten: nur neue und geänderte, nicht nachgesichtete Aufnahmen; Sicherung nur vom Stand davor', t => {
  const u = mit_laeufen(t);
  const status = path.join(u.pruef, 'basislauf-status.json');
  const basis = path.join(u.runs, 'basis'), boox = path.join(u.runs, 'basis-boox');
  u.sichte('gleich', 'geaendert', 'neu', 'nachgesichtet', 'fremd', 'b__boox__eink__s200');
  const vorher = fs.readFileSync(u.liste, 'utf8');
  u.datei(path.join(basis, 'report.json'), verglichen({ gleich: 'same', geaendert: 'changed', neu: 'new', nachgesichtet: 'changed', 'nie-gesehen': 'new' }));
  u.datei(path.join(boox, 'report.json'), verglichen({ b__boox__eink__s200: 'changed' }));
  u.datei(status, JSON.stringify({ laeufe: [{ art: 'haupt' }, { art: 'boox' }] }));
  u.nachpruefung('np', 'batches-zwei.json', true, 'nachgesichtet', 'gleich');
  const r = u.werte('entsichten', status, 'haupt', basis, 'true', path.join(u.runs, 'np'));
  assert.equal(r.rc, 0, r.aus);
  assert.deepEqual(u.gesichtet(), png('gleich', 'nachgesichtet', 'fremd', 'b__boox__eink__s200'));
  assert.equal(fs.readFileSync(u.liste + '.vorher', 'utf8'), vorher);
  assert.deepEqual(u.status().laeufe[0].bildvergleich, { mit: 'MIT', new: 2, changed: 2, same: 1, nachgesichtet: 1, vorgemerkt: 3 });
  // select.py nimmt genau sie, obwohl sie gegenüber der neuen Basis gleich sind.
  const naechster = path.join(u.runs, 'naechster');
  u.datei(path.join(naechster, 'report.json'), verglichen({ gleich: 'same', geaendert: 'same', neu: 'same', nachgesichtet: 'same', 'nie-gesehen': 'same' }));
  const s = u.select(naechster);
  assert.equal(s.rc, 0, s.aus);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(naechster, 'review/batches.json'), 'utf8'))[0].shots.map(x => path.basename(x.file)),
    png('geaendert', 'neu', 'nie-gesehen'));
  // Der zweite Lauf desselben Basislaufs überschreibt die Sicherung nicht.
  assert.equal(u.werte('entsichten', status, 'boox', boox, 'true').rc, 0);
  assert.deepEqual(u.gesichtet(), png('gleich', 'nachgesichtet', 'fremd'));
  assert.equal(fs.readFileSync(u.liste + '.vorher', 'utf8'), vorher);
  // Fortgesetzt: was seither gesichtet wurde, wird nicht noch einmal vorgemerkt.
  u.sichte('geaendert');
  assert.equal(u.werte('entsichten', status, 'haupt', basis, 'true').rc, 0);
  assert.deepEqual(u.gesichtet(), png('geaendert'));
});

test('entsichten: ohne oder mit unvollständigem Bildvergleich und ohne eingetragene Basis bleibt die Liste, wie sie ist', t => {
  for (const [bericht, eingetragen, hinweis] of [
    [verglichen({ a: 'changed' }, { comparedWith: null }), 'true', /ohne Bildvergleich/],
    [verglichen({ a: 'changed', b: null }), 'true', /nicht vollständig/],
    [verglichen({ a: 'changed', b: 'same' }), 'false', null],
  ]) {
    const u = mit_laeufen(t);
    const status = path.join(u.pruef, 'basislauf-status.json'), basis = path.join(u.runs, 'basis');
    u.sichte('a', 'b');
    u.datei(path.join(basis, 'report.json'), bericht);
    u.datei(status, JSON.stringify({ laeufe: [{ art: 'haupt' }] }));
    assert.equal(u.werte('entsichten', status, 'haupt', basis, eingetragen).rc, 0);
    assert.deepEqual(u.gesichtet(), png('a', 'b'));
    assert.ok(!fs.existsSync(u.liste + '.vorher'));
    const s = u.status();
    if (hinweis) assert.match(s.hinweise.join(), hinweis);
    else assert.deepEqual(s.laeufe[0].bildvergleich, { mit: 'MIT', new: 0, changed: 1, same: 1, nachgesichtet: 0, vorgemerkt: null });
  }
});

test('basislauf: vergleicht jeden Lauf mit dem Fundlauf seiner Art und merkt vor, was niemand gesehen hat', t => {
  const u = mit_laeufen(t);
  u.sichte('a', 'b', 'c', 'd', 'a__en');
  u.datei(path.join(u.fake, 'report.json'), verglichen({ a: 'same', b: 'changed', c: 'changed', d: 'new' }));
  u.datei(path.join(u.fake, 'report-en.json'), verglichen({ a__en: 'changed' }));
  u.nachpruefung('np', 'batches.json', true, 'b');
  u.nachpruefung('np-halb', 'batches.json', false, 'c');
  // Reihenfolge egal, Ordnerpfad oder Name; die Art steht im Bericht.
  const r = u.start('basislauf.sh', [...VOLL, '--fundlauf', FUND[2], '--fundlauf', FUND[0], '--fundlauf', path.join(u.runs, FUND[1]) + '/',
    '--nachgeprueft', 'np', '--nachgeprueft', 'np-halb']);
  assert.equal(r.rc, 0, r.aus);
  assert.deepEqual(u.aufrufe('sweep').map(z => /--compare (\S+)/.exec(z)[1]), FUND);
  assert.deepEqual(u.status().laeufe.map(l => l.bildvergleich.mit), FUND);
  assert.deepEqual(u.gesichtet(), png('a', 'b'));
  assert.match(r.aus, /Bildvergleich mit 20261231_0000_fund: 1 neu, 2 geändert, 1 gleich; .* 1 schon nachgesichtet, 2 für den nächsten Durchgang vorgemerkt/);
  assert.match(u.status().hinweise.join(), /np-halb zählt nicht/);
  assert.equal(u.basis(), '20270101_0000_basis-1.2.3', 'geänderte Bilder verhindern das Eintragen nicht');
});

test('basislauf: nichts vorgemerkt ohne Fundlauf oder ohne eingetragene Basis, falscher Fundlauf ist ein falscher Aufruf', t => {
  let u = mit_laeufen(t);
  const bericht = verglichen({ a: 'changed' });
  u.sichte('a');
  u.datei(path.join(u.fake, 'report.json'), bericht);
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3']).rc, 0);
  assert.deepEqual(u.gesichtet(), png('a'));
  assert.match(u.status().hinweise.join(), /Lauf haupt: ohne Bildvergleich/);
  u = mit_laeufen(t);
  u.sichte('a');
  const kaputt = JSON.parse(bericht);
  kaputt.shots[0].failedRequests = [ANFRAGE_TOKEN];
  u.datei(path.join(u.fake, 'report.json'), JSON.stringify(kaputt));
  const r = u.start('basislauf.sh', ['--version', '1.2.3', '--fundlauf', FUND[0]]);
  assert.equal(r.rc, 1, r.aus);
  assert.deepEqual(u.gesichtet(), png('a'));
  assert.match(r.aus, /1 geändert.*vorgemerkt wird nichts/);
  u.nachpruefung('zweiter', 'batches.json', true);
  for (const falsch of [['--fundlauf', 'gibt-es-nicht'], ['--nachgeprueft', 'gibt-es-nicht'], ['--fundlauf', FUND[0], '--fundlauf', 'zweiter']]) {
    assert.equal(u.start('basislauf.sh', ['--version', '1.2.3', '--trocken', ...falsch]).rc, 2, falsch.join(' '));
  }
});

test('basislauf: scheitert das Vormerken, steht es im Status, und derselbe Aufruf holt nur das nach', t => {
  const u = mit_laeufen(t);
  u.datei(u.liste, '["a.png", ');
  u.datei(path.join(u.fake, 'report.json'), verglichen({ a: 'changed', b: 'same' }));
  const auftrag = ['--version', '1.2.3', '--fundlauf', FUND[0]];
  assert.equal(u.start('basislauf.sh', auftrag).rc, 0);
  assert.match(u.status().hinweise.join(), /Lauf haupt: Vormerken gescheitert/);
  assert.equal(fs.readFileSync(u.liste, 'utf8'), '["a.png", ');
  u.sichte('a', 'b');
  assert.equal(u.start('basislauf.sh', auftrag).rc, 0);
  assert.equal(u.aufrufe('sweep').length, 1);
  assert.deepEqual(u.gesichtet(), png('b'));
  assert.doesNotMatch(u.status().hinweise.join(), /Vormerken gescheitert/);
});

test('SKILL.md, Stufe 1: ein abgebrochener Boox- oder Englisch-Lauf der Basis wird nicht zum Vergleich genommen', t => {
  const u = mit_laeufen(t);
  const zeilen = fs.readFileSync(path.join(HIER, 'SKILL.md'), 'utf8').match(/B[BE]=\$\(ls .*/g);
  assert.equal(zeilen.length, 2);
  const nimm = () => lauf('bash', ['-c', ['B=20270101_0000_basis', ...zeilen, 'echo "$BB|$BE"'].join('\n')], { cwd: path.dirname(u.runs) }).aus.trim();
  u.datei(path.join(u.runs, '20270101_0100_basis-boox/shots.jsonl'), '');
  assert.equal(nimm(), '|');
  u.datei(path.join(u.runs, '20270101_0200_basis-boox/report.json'), '{}');
  u.datei(path.join(u.runs, '20270101_0300_basis-boox/shots.jsonl'), '');
  u.datei(path.join(u.runs, '20270101_0400_basis-en/report.json'), '{}');
  assert.equal(nimm(), '20270101_0200_basis-boox|20270101_0400_basis-en');
});

test('basislauf: voller Umfang trägt sich ein und schreibt den Status', t => {
  const u = umgebung(t);
  const r = u.start('basislauf.sh', ['--version', '1.2.3', '--umfang', 'voll']);
  assert.equal(r.rc, 0, r.aus);
  assert.equal(u.basis(), '20270101_0000_basis-1.2.3');
  const s = u.status();
  assert.deepEqual([s.version, s.eingetragen, s.laeufe.map(l => l.art)], ['1.2.3', true, ['haupt', 'boox', 'en']]);
  assert.ok(s.begonnen && s.beendet);
  assert.deepEqual(s.laeufe[0].bloecke, { server: 0, client: 0, werkzeug: 0, 'falz-knapp': 0, design: 0 });
  assert.match(s.hinweise.join(), /ohne API-Exceptions/);
  assert.match(r.zeilen.at(-1), /Basis eingetragen: ja/);
});

test('basislauf: Befunde in Block 2 halten die Basis fest, der Status enthält kein Token', t => {
  const u = umgebung(t, { aufnahmen: [{ ...AUFNAHME, failedRequests: [ANFRAGE_TOKEN], console: ['Fehler eyJhbGciOiJIUzI1NiJ9abcDEF'] }] });
  const r = u.start('basislauf.sh', ['--version', '1.2.3']);
  assert.equal(r.rc, 1, r.aus);
  assert.equal(u.basis(), null);
  assert.equal(u.status().eingetragen, false);
  assert.match(u.status().grund, /Block 2 Client: 2/);
  assert.equal(u.status().laeufe[0].punkte.client.length, 2);
  assert.doesNotMatch(r.aus + JSON.stringify(u.status()), /abcDEF|geheimesToken/);
});

test('basislauf: setzt einen abgebrochenen Lauf fort, nach einem neuen Deploy nicht', t => {
  const u = umgebung(t);
  const halb = path.join(u.runs, '20270101_0000_basis-1.2.3', 'shots.jsonl');
  u.datei(halb, '');
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3']).rc, 0);
  assert.match(u.aufrufe('sweep')[0], /--resume 20270101_0000_basis-1[.]2[.]3$/);
  // Abgebrochen nach dem Hauptlauf: er gilt, nur der Rest läuft.
  const datei = path.join(u.pruef, 'basislauf-status.json');
  fs.writeFileSync(datei, JSON.stringify({ ...u.status(), umfang: 'voll', beendet: null }));
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3', '--umfang', 'voll']).rc, 0);
  assert.deepEqual(u.aufrufe('sweep').slice(1).map(z => z.split(' ').at(-1)), ['basis-1.2.3-boox', 'basis-1.2.3-en']);
  // Dev zeigt inzwischen eine neuere Version: von vorn.
  fs.rmSync(path.join(path.dirname(halb), 'report.json'));
  fs.writeFileSync(path.join(u.fake, 'changelog.json'), JSON.stringify([{ version: '1.2.4' }, { version: '1.2.3' }]));
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3']).rc, 0);
  assert.match(u.aufrufe('sweep').at(-1), /--name basis-1[.]2[.]3$/);
  assert.match(u.status().hinweise.join(), /Dev zeigt schon 1[.]2[.]4/);
});

const VOLL = ['--version', '1.2.3', '--umfang', 'voll'];
const namen = u => u.aufrufe('sweep').map(z => z.split(' ').at(-1));

test('basislauf: Speicher fehlt nach dem Hauptlauf: Basis steht, derselbe Aufruf holt nur den Rest nach', t => {
  const u = umgebung(t);
  u.datei(path.join(u.fake, 'danach-voll'), '');
  assert.equal(u.start('basislauf.sh', VOLL).rc, 4);
  assert.equal(u.basis(), '20270101_0000_basis-1.2.3');
  assert.equal(u.status().eingetragen, true);
  assert.match(u.status().grund, /3000 MB.*Basis ist jetzt/);
  fs.rmSync(path.join(u.fake, 'danach-voll'));
  fs.writeFileSync(path.join(u.fake, 'frei'), '20000');
  const r = u.start('basislauf.sh', VOLL);
  assert.equal(r.rc, 0, r.aus);
  assert.deepEqual(namen(u), ['basis-1.2.3', 'basis-1.2.3-boox', 'basis-1.2.3-en']);
  assert.equal(u.status().laeufe.length, 3);
});

test('basislauf: ein gescheiterter Nebenlauf steht in Grund und Hinweisen und wird nachgeholt', t => {
  const u = umgebung(t);
  u.datei(path.join(u.fake, 'boox-rot'), '');
  const r = u.start('basislauf.sh', VOLL);
  assert.equal(r.rc, 0, r.aus);
  assert.match(u.status().grund, /Gescheitert: boox/);
  assert.match(u.status().hinweise.join(), /Lauf boox ist gescheitert/);
  fs.rmSync(path.join(u.fake, 'boox-rot'));
  assert.equal(u.start('basislauf.sh', VOLL).rc, 0);
  assert.deepEqual(namen(u).slice(3), ['basis-1.2.3-boox']);
  assert.doesNotMatch(u.status().grund, /Gescheitert/);
  assert.equal(u.status().unvollstaendig, false);
});

test('basislauf: API-Protokoll ab Laufbeginn, auch beim Fortsetzen, und Lücken als Hinweis', t => {
  const mit = { UI_SWEEP_API_CONTAINER: 'api' };
  const u = umgebung(t);
  u.datei(path.join(u.fake, 'api.log'), 'fail: x\nSystem.OutOfMemoryException: voll\n   at RookHub.Api.Services.X.Lade() in X.cs:line 3\n');
  u.datei(path.join(u.runs, '20270101_0000_basis-1.2.3', 'shots.jsonl'), '');
  let r = u.start('basislauf.sh', ['--version', '1.2.3'], mit);
  assert.equal(r.rc, 1, r.aus);
  assert.match(u.aufrufe('sweep')[0], /--resume/);
  assert.ok(u.aufrufe('docker').includes('logs --since 2027-01-01T00:00:00Z api'), u.aufrufe('docker').join('\n'));
  assert.equal(u.basis(), null, 'eine Exception in Block 1 hält die Basis fest');
  assert.doesNotMatch(u.status().hinweise.join(), /API|docker/);
  fs.writeFileSync(path.join(u.fake, 'api.log'), '');
  fs.writeFileSync(path.join(u.fake, 'api.aeltestes'), '2999-01-01T00:00:00.000000000Z info: Start\n');
  r = u.start('basislauf.sh', ['--version', '1.2.3'], mit);
  assert.equal(r.rc, 0, r.aus);
  assert.match(u.status().hinweise.join(), /beginnt erst 2999-01-01T00:00:00Z/);
  u.datei(path.join(u.fake, 'docker-rot'), '');
  u.start('basislauf.sh', ['--version', '1.2.3'], mit);
  assert.match(u.status().hinweise.join(), /docker logs ist gescheitert/);
});

test('basislauf: beim Warten beendet: der Status nennt es, ebenso einen nie gestarteten Basislauf', async t => {
  const u = umgebung(t);
  const kurz = () => u.werte('kurz', path.join(u.pruef, 'basislauf-status.json')).aus;
  assert.match(kurz(), /^Kein Basislauf verzeichnet/);
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3']).rc, 0);
  fs.writeFileSync(path.join(u.pruef, 'letzter-durchgang'), '1.2.3\n');
  assert.doesNotMatch(kurz(), /ACHTUNG/);
  fs.writeFileSync(path.join(u.pruef, 'letzter-durchgang'), '1.2.4\n');
  assert.match(kurz(), /ACHTUNG: Der letzte Durchgang endete mit 1[.]2[.]4/);
  await u.abwuergen('basislauf.sh', ['--version', '1.2.4'], 'SIGKILL', () => u.status().wartet_auf, { UI_VERSION_MAX: '60' });
  await bis(() => u.sperreFrei('basislauf'), 'Sperre des abgewürgten Basislaufs frei');
  assert.match(kurz(), /ACHTUNG: Ein Basislauf wartet auf Dev .*1[.]2[.]4/);
  assert.equal(u.status().version, '1.2.3', 'die Angaben zum Fortsetzen bleiben');
  fs.writeFileSync(path.join(u.fake, 'changelog.json'), JSON.stringify([{ version: '1.2.4' }]));
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.4']).rc, 0);
  assert.doesNotMatch(kurz(), /ACHTUNG/);
});

test('basislauf: TERM beendet den Sweep mit; ein verwaist fertig gewordener Lauf wird übernommen', async t => {
  const u = umgebung(t);
  u.datei(path.join(u.fake, 'sweep-langsam'), '');
  assert.equal(await u.abwuergen('basislauf.sh', ['--version', '1.2.3'], 'SIGTERM', () => u.aufrufe('sweep').length === 1), 143);
  await warte(2200);
  assert.deepEqual(u.aufrufe('sweep-ende'), []);
  assert.equal(u.status().beendet, null);
  // So sieht es nach SIGKILL aus: der Sweep schrieb seinen Bericht noch, verzeichnet hat ihn niemand.
  fs.writeFileSync(path.join(u.pruef, 'basislauf-status.json'), JSON.stringify({ ...u.status(), begonnen: '2026-12-31T23:59:30Z' }));
  u.datei(path.join(u.runs, '20270101_0000_basis-1.2.3', 'report.json'), JSON.stringify({ shots: [AUFNAHME] }));
  u.datei(path.join(u.runs, '20261230_0000_basis-1.2.3', 'report.json'), JSON.stringify({ shots: [] }));
  const r = u.start('basislauf.sh', ['--version', '1.2.3']);
  assert.equal(r.rc, 0, r.aus);
  assert.equal(u.aufrufe('sweep').length, 1, 'nicht noch einmal aufgenommen');
  assert.equal(u.basis(), '20270101_0000_basis-1.2.3');
});

test('basislauf: Version kommt nicht, Speicher fehlt, Sweep scheitert', t => {
  let u = umgebung(t, { version: '1.2.2' });
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3']).rc, 3);
  assert.match(u.status().grund, /Dev zeigt 1[.]2[.]3 nach/);
  u = umgebung(t, { frei: 3000 });
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3']).rc, 4);
  assert.deepEqual(u.aufrufe('sweep'), []);
  u = umgebung(t);
  u.datei(path.join(u.fake, 'sweep-rot'), '');
  const r = u.start('basislauf.sh', ['--version', '1.2.3']);
  assert.equal(r.rc, 1);
  assert.equal(u.basis(), null);
  assert.match(u.status().grund, /keinen Bericht/);
  assert.match(r.aus, /haupt: gescheitert/);
});

test('pruefkette: Tests dieses Skills laufen mit, Bausperre, und dist/ gilt danach nicht mehr als gut gebaut', async t => {
  const u = umgebung(t);
  const args = ['--route', 'rookhub__help'];
  assert.match(u.start('pruefkette.sh', ['--nur', 'sweep-tests', '--trocken']).aus, /x[.]test[.]mjs\n.*eins[.]test[.]mjs/);
  u.datei(path.join(u.app, 'scripts/a.test.mjs'), "import fs from 'node:fs'; fs.writeFileSync('src/app/waehrenddessen.ts', '');");
  assert.match(u.start('pruefkette.sh', ['--nur', 'node-tests']).aus, /^Achtung: der Baum wurde während des Laufs geändert/m);
  assert.equal(u.start('selbstpruefung.sh', args).rc, 0);
  const [kopie] = fs.readdirSync(path.join(u.pruef, 'bau'));
  u.datei(path.join(u.fake, 'bau-langsam'), '');
  const vorher = u.aufrufe('npx').length;
  await u.abwuergen('selbstpruefung.sh', args, 'SIGKILL', () => u.aufrufe('npx').length > vorher);
  assert.match(u.start('pruefkette.sh', ['--nur', 'test-kidhub', '--log', path.join(u.pruef, 'zweite')]).aus, /Ein anderer Bau oder Testlauf ist dran/);
  assert.ok(!fs.existsSync(path.join(u.pruef, 'bau', kopie)));
});

test('basislauf: Probelauf, älterer Lauf gleichen Namens, zweiter Aufruf daneben', async t => {
  const u = umgebung(t);
  u.datei(path.join(u.pruef, 'baseline-run'), 'alt\n');
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3', '--route', 'rookhub__help', '--name', 'probe']).rc, 1);
  assert.equal(u.basis(), 'alt', 'ein Probelauf ersetzt keine Basis');
  // Fertig, aber vor Beginn dieses Auftrags entstanden: gilt nicht.
  const auftrag = { name: 'basis-1.2.3', version: '1.2.3', dev_version: '1.2.3', umfang: 'standard', route: '', begonnen: '2026-12-31T00:00:00Z', beendet: null, laeufe: [] };
  fs.writeFileSync(path.join(u.pruef, 'basislauf-status.json'), JSON.stringify(auftrag));
  u.datei(path.join(u.runs, '20261230_0000_basis-1.2.3', 'report.json'), JSON.stringify({ shots: [AUFNAHME] }));
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3']).rc, 0);
  assert.equal(u.basis(), '20270101_0000_basis-1.2.3');
  let zweiter;
  await u.abwuergen('basislauf.sh', ['--version', '1.2.9'], 'SIGKILL', () => {
    if (u.status().wartet_auf) zweiter ??= u.start('basislauf.sh', ['--version', '1.2.3']).rc;
    return zweiter !== undefined;
  }, { UI_VERSION_MAX: '60' });
  assert.equal(zweiter, 5);
});

// CI 01.01.2027: der Test oben las die Statusdatei genau zwischen „rm“ und dem Neuschreiben (ENOENT).
test('basislauf: die Statusdatei wird ersetzt, nie gelöscht („--neu“ in einem Schreibvorgang)', t => {
  const u = umgebung(t);
  const datei = path.join(u.pruef, 'basislauf-status.json');
  u.datei(datei, JSON.stringify({ alt: 1, laeufe: [1] }));
  assert.equal(u.werte('status', datei, '--neu', 'version=1.2.3', 'laeufe:=[]').rc, 0);
  assert.deepEqual(u.status(), { version: '1.2.3', laeufe: [] });
  assert.equal(u.werte('status', datei, 'grund=x').rc, 0);
  assert.deepEqual(u.status(), { version: '1.2.3', laeufe: [], grund: 'x' });
  assert.doesNotMatch(fs.readFileSync(path.join(HIER, 'basislauf.sh'), 'utf8'), /\brm\b[^\n]*\$STATUS/);
  // Ein anderer Auftrag als der verzeichnete: der alte Status weicht dem neuen, die Datei fehlt dabei in keinem Augenblick.
  u.datei(datei, JSON.stringify({ name: 'basis-0.0.1', version: '0.0.1', umfang: 'standard', route: '', begonnen: '2026-12-31T00:00:00Z', beendet: null, laeufe: [], alt: 1 }));
  assert.equal(u.start('basislauf.sh', ['--version', '1.2.3']).rc, 0);
  assert.equal(u.status().version, '1.2.3');
  assert.equal(u.status().alt, undefined);
});

test('basislauf: Dev ohne Adresse, API nicht bereit, Container unbekannt, Dev wechselt während des Laufs', t => {
  let u = umgebung(t);
  const sweep = text => u.datei(path.join(u.repo, 'tools/ui-sweep/sweep.sh'), text);
  const start = (...a) => u.start('basislauf.sh', ['--version', '1.2.3'], ...a).rc;
  sweep('#!/bin/sh\n');
  assert.equal(start(), 3);
  assert.match(u.status().grund, /Adresse der Dev-Instanz/);
  u = umgebung(t);
  u.datei(path.join(u.fake, 'bin/curl'), '#!/bin/sh\ncase "$*" in *http_code*) printf 502 ;; *) cat "$FAKE/changelog.json" ;; esac\n');
  assert.equal(start(), 3, 'nginx zeigt die Version, die API dahinter antwortet noch nicht');
  u = umgebung(t);
  u.datei(path.join(u.fake, 'bin/docker'), '#!/bin/sh\nexit 1\n');
  sweep(SWEEP_ATTRAPPE + `echo '[{"version":"1.2.4"},{"version":"1.2.3"}]' > "$FAKE/changelog.json"\n`);
  assert.equal(start({ UI_SWEEP_API_CONTAINER: 'api' }), 0);
  assert.match(u.status().hinweise.join(), /docker kennt den Container.*Dev zeigt am Ende 1[.]2[.]4 statt 1[.]2[.]3/);
});
