// node --test tools/ui-sweep/similar-pages.test.mjs — jede Route einer Gleichartig-Gruppe steht im Katalog.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES, routeId } from './routes.mjs';
import { SIMILAR_PAGES } from './similar-pages.mjs';

test('Gleichartige Seiten: jede Id steht im Katalog, jede Gruppe hat ≥ 2 Seiten und Prüfpunkte', () => {
  const ids = new Set(ROUTES.map(routeId));
  for (const g of SIMILAR_PAGES) {
    assert.ok(g.routes.length >= 2, `${g.id}: weniger als zwei Seiten`);
    assert.ok(g.compare.length > 0, `${g.id}: keine Prüfpunkte`);
    for (const r of g.routes) assert.ok(ids.has(r), `${g.id}: ${r} fehlt in routes.mjs`);
    if (g.model) assert.ok(g.routes.includes(g.model), `${g.id}: Vorbild ${g.model} gehört nicht zur Gruppe`);
    for (const r of Object.keys(g.onlyRole ?? {})) assert.ok(g.routes.includes(r), `${g.id}: onlyRole ${r} gehört nicht zur Gruppe`);
  }
});

test('Übersichten Kurse/Repertoires: Banner und (!)-Markierung stehen in den Prüfpunkten', () => {
  const g = SIMILAR_PAGES.find(x => x.id === 'uebersichten-kurse-repertoires');
  assert.ok(g);
  assert.ok(g.compare.some(c => c.includes('app-reprocess-banner')));
  assert.ok(g.compare.some(c => c.includes('app-stale-badge')));
  assert.ok(g.compare.some(c => c.startsWith('Abschnittsköpfe')));
  assert.ok(g.compare.some(c => c.startsWith('Unterzeile der Karte')));
});

test('Seitenkopf der Übersichten: Kurse als Vorbild, Trainerstunden nur als Admin', () => {
  const g = SIMILAR_PAGES.find(x => x.id === 'uebersichten-seitenkopf');
  assert.ok(g);
  assert.equal(g.model, 'rookhub__courses');
  assert.deepEqual(g.onlyRole, { 'rookhub__training-videos': 'admin' });
  assert.equal(g.compare.length, 5);
});
