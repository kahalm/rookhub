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
  }
});

test('Übersichten Kurse/Repertoires: Banner und (!)-Markierung stehen in den Prüfpunkten', () => {
  const g = SIMILAR_PAGES.find(x => x.id === 'uebersichten-kurse-repertoires');
  assert.ok(g);
  assert.ok(g.compare.some(c => c.includes('app-reprocess-banner')));
  assert.ok(g.compare.some(c => c.includes('app-stale-badge')));
});
