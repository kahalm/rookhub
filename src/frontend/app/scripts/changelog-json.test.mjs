// node --test scripts/changelog-json.test.mjs — Changelog als Daten (Codereview F8-008).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseChangelog, serializeChangelog, SOURCE, validateChangelog } from './changelog-json.mjs';

const SAMPLE = `// Kopf
import { ChangelogEntry } from './changelog';

export const CHANGELOG: ChangelogEntry[] = [
  { version: "0.2.0", date: "2026-10-26", changes: [
    { en: "New „thing“.", de: "Neues „Ding“." },
  ]},
  { version: "0.1.0", date: "2026-10-25", changes: [
    { en: "First", de: "Erstes" },
  ]},
];
`;

test('liest das Array-Literal hinter Typ-Import und Typangabe', () => {
  const entries = parseChangelog(SAMPLE);
  assert.deepEqual(entries.map((e) => e.version), ['0.2.0', '0.1.0']);
  assert.equal(entries[0].changes[0].de, 'Neues „Ding“.');
  assert.deepEqual(validateChangelog(entries), []);
});

test('ein gerades Anfuehrungszeichen im Prosatext ist ein Syntaxfehler (wie vorher im ng build)', () => {
  assert.throws(() => parseChangelog(SAMPLE.replace('Neues „Ding“.', 'Neues "Ding".')), SyntaxError);
});

test('ohne „export const CHANGELOG: ChangelogEntry[] =“ bricht es ab, statt etwas Falsches zu liefern', () => {
  assert.throws(() => parseChangelog('export const X = [];'), /nicht gefunden/);
});

test('Formfehler werden je Eintrag gemeldet', () => {
  const errors = validateChangelog([
    { version: '1.2', date: '2026-10-26', changes: [{ en: 'a', de: 'b' }] },
    { version: '1.2.3', date: '26.10.2026', changes: [{ en: 'a' }] },
    { version: '1.2.4', date: '2026-10-26', changes: [] },
  ]);
  assert.equal(errors.length, 4);
  assert.match(errors[0], /version/);
  assert.match(errors[1], /date/);
  assert.match(errors[2], /en\/de/);
  assert.match(errors[3], /changes/);
  assert.deepEqual(validateChangelog({}), ['CHANGELOG ist kein Array']);
});

test('Ausgabe ist gueltiges JSON mit genau den Feldern von ChangelogEntry, eine Version je Zeile', () => {
  const entries = parseChangelog(SAMPLE);
  entries[0].extra = 'weg';
  const text = serializeChangelog(entries);
  assert.equal(text.split('\n').length, 2 + entries.length + 1);
  const back = JSON.parse(text);
  assert.deepEqual(Object.keys(back[0]), ['version', 'date', 'changes']);
  assert.deepEqual(back[1], { version: '0.1.0', date: '2026-10-25', changes: [{ en: 'First', de: 'Erstes' }] });
});

test('der echte Bestand (changelog-data.ts) ist lesbar und formgerecht', () => {
  const entries = parseChangelog(readFileSync(SOURCE, 'utf8'));
  assert.ok(entries.length > 100);
  assert.deepEqual(validateChangelog(entries), []);
});

// d16-rk-en-gedankenstrich-gemischt: DESIGN.md 6 — Gedankenstrich „ – “, nie „—“. Gilt für neue Einträge, alte bleiben, wie sie sind.
const DASH_RULE_AFTER = '1.248.0';
const versionNumber = (v) => v.split('.').reduce((n, part) => n * 10000 + Number(part), 0);
const emDashVersions = (entries) => entries
  .filter((e) => versionNumber(e.version) > versionNumber(DASH_RULE_AFTER) && e.changes.some((c) => /—/.test(c.en + c.de)))
  .map((e) => e.version);

test('neue Einträge (ab 1.248.1) nehmen den Halbgeviertstrich „ – “, nie „—“', () => {
  const entry = (version, en) => ({ version, changes: [{ en, de: 'Neu – gut' }] });
  assert.deepEqual(emDashVersions([entry('1.249.0', 'New — good'), entry('1.248.1', 'New – good'), entry('1.248.0', 'Old — stays'),
    entry('0.999.9', 'Old — stays')]), ['1.249.0']);
  assert.deepEqual(emDashVersions(parseChangelog(readFileSync(SOURCE, 'utf8'))), []);
});

// d16-rk-changelog-en-dialogue: DESIGN.md 6 (Glossar) — englisch „dialog“, nie „dialogue“.
test('englische Einträge schreiben „dialog“, nie „dialogue“', () => {
  const entries = parseChangelog(readFileSync(SOURCE, 'utf8'));
  const hits = entries.filter(e => e.changes.some(c => /\bdialogues?\b/i.test(c.en))).map(e => e.version);
  assert.deepEqual(hits, []);
});
