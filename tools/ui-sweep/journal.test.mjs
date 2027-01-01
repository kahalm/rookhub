// node --test tools/ui-sweep  — Laufprotokoll (shots.jsonl) und Fortsetzen eines abgebrochenen Laufs (--resume).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JOURNAL, appendShot, loadJournal, resumeState, sealLines, shotKey } from './journal.mjs';

function tmpRun() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-sweep-journal-'));
  fs.mkdirSync(path.join(dir, 'shots'));
  return dir;
}
const rec = (id, viewport, extra = {}) => ({ id, auth: 'user', viewport, theme: 'dark', lang: 'de', file: `shots/${id}__user__${viewport}__dark.png`, findings: [], ...extra });
const touch = (dir, r) => fs.writeFileSync(path.join(dir, r.file), 'x');

test('shotKey unterscheidet Seite, Konto, Breite, Design und Sprache', () => {
  const a = rec('rookhub__start', 'mobile');
  assert.equal(shotKey(a), 'rookhub__start|user|mobile|dark|de');
  assert.notEqual(shotKey(a), shotKey({ ...a, theme: 'light' }));
  assert.notEqual(shotKey(a), shotKey({ ...a, lang: 'en' }));
  assert.notEqual(shotKey(a), shotKey({ ...a, id: 'rookhub__start--menue' }));
});

test('ohne Protokoll ist nichts fertig', () => {
  const dir = tmpRun();
  assert.deepEqual(loadJournal(dir), []);
});

test('fertige Aufnahmen kommen mit ihren Befunden zurück', () => {
  const dir = tmpRun();
  const a = rec('rookhub__start', 'mobile', { findings: [{ kind: 'overflow' }] });
  const b = rec('rookhub__start', 'wide');
  for (const r of [a, b]) { touch(dir, r); appendShot(dir, r); }
  assert.deepEqual(loadJournal(dir), [a, b]);
});

test('halbe letzte Zeile, Fehler und fehlendes Bild gelten als nicht fertig', () => {
  const dir = tmpRun();
  const ok = rec('rookhub__start', 'mobile');
  const failed = rec('rookhub__puzzles', 'mobile', { error: 'Target closed' });
  const noPicture = rec('rookhub__courses', 'mobile');
  touch(dir, ok); touch(dir, failed);
  for (const r of [ok, failed, noPicture]) appendShot(dir, r);
  fs.appendFileSync(path.join(dir, JOURNAL), '{"id":"rookhub__games","auth":"us');
  assert.deepEqual(loadJournal(dir), [ok]);
});

test('nach einer halben letzten Zeile geht die nächste Aufnahme nicht verloren', () => {
  const dir = tmpRun();
  const a = rec('rookhub__start', 'mobile'); const b = rec('rookhub__start', 'wide');
  touch(dir, a); touch(dir, b);
  appendShot(dir, a);
  fs.appendFileSync(path.join(dir, JOURNAL), '{"id":"rookhub__games","auth":"us');
  sealLines(path.join(dir, JOURNAL));
  sealLines(path.join(dir, JOURNAL));
  appendShot(dir, b);
  assert.deepEqual(loadJournal(dir), [a, b]);
  assert.equal(fs.readFileSync(path.join(dir, JOURNAL), 'utf8').split('\n').length, 4);
});

test('steht eine Aufnahme zweimal im Protokoll, gilt die letzte Zeile', () => {
  const dir = tmpRun();
  const first = rec('rookhub__start', 'mobile', { findings: [{ kind: 'spinner' }] });
  const second = rec('rookhub__start', 'mobile');
  touch(dir, first);
  appendShot(dir, first); appendShot(dir, second);
  assert.deepEqual(loadJournal(dir), [second]);
});

test('resumeState: nur der Rest wird aufgenommen, entfernte Seiten fallen weg', () => {
  const jobs = [rec('rookhub__start', 'mobile'), rec('rookhub__start', 'wide'), rec('rookhub__puzzles', 'mobile')];
  const journal = [rec('rookhub__start', 'mobile'), rec('rookhub__alt', 'mobile')];
  const { kept, todo } = resumeState(jobs, journal);
  assert.deepEqual(kept.map(shotKey), ['rookhub__start|user|mobile|dark|de']);
  assert.deepEqual(todo.map(shotKey), ['rookhub__start|user|wide|dark|de', 'rookhub__puzzles|user|mobile|dark|de']);
});
