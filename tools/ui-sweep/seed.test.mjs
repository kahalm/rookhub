// node --test tools/ui-sweep/*.test.mjs — Auswahl der Testdaten (ohne Netz).
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrepRepertoire, pickRepertoire } from './seed.mjs';

const prep = { id: 9, name: 'Prep: Carlsen, Magnus 2026', kind: 'Opening' };
const black = { id: 2, name: 'Schwarz: Caro-Kann (ui-sweep)', kind: 'Opening' };
const white = { id: 3, name: 'Weiß: Italienisch + Alapin', kind: 'Opening' };

test('Vorbereitung wird am Namen erkannt', () => {
  assert.ok(isPrepRepertoire(prep));
  assert.ok(!isPrepRepertoire({ name: 'Preparation' }));
  assert.ok(!isPrepRepertoire(white));
});

test('repertoireId: nie eine Vorbereitung, das vom letzten Lauf zuerst, sonst Weiß, sonst das erste', () => {
  assert.equal(pickRepertoire([prep, black, white]).id, 3);
  assert.equal(pickRepertoire([prep, black, white], '2').id, 2);
  assert.equal(pickRepertoire([prep, black, white], 9).id, 3, 'eine gemerkte Vorbereitung zählt nicht');
  assert.equal(pickRepertoire([prep, black], 77).id, 2);
  assert.equal(pickRepertoire([prep]), undefined);
});
