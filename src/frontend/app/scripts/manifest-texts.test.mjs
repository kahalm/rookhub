// node --test scripts/manifest-texts.test.mjs — sichtbare Texte der App-Manifeste (Installationsdialog, App-Liste).
// Karma liefert die public-Ordner nicht als Quelltext aus, em-dash.spec.ts sieht sie deshalb nicht (docs/DESIGN.md 6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const app = fileURLToPath(new URL('..', import.meta.url));
const manifests = readdirSync(app)
  .filter(d => /^public(-[a-z]+)?$/.test(d))
  .flatMap(d => readdirSync(join(app, d)).filter(f => f.endsWith('.webmanifest')).map(f => join(d, f)));

test('Manifeste: Gedankenstrich „ – “, nie „—“', () => {
  assert.ok(manifests.length >= 3, `nur ${manifests.length} Manifeste gefunden – Pfad kaputt?`);
  const bad = [];
  for (const file of manifests) {
    JSON.parse(readFileSync(join(app, file), 'utf8'), (key, value) => {
      if (typeof value === 'string' && value.includes('—')) bad.push(`${file} ${key}: ${value}`);
      return value;
    });
  }
  assert.deepEqual(bad, []);
});
