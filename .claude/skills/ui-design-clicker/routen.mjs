#!/usr/bin/env node
// Seiten je Bereich aus dem Katalog des UI-Sweeps: node routen.mjs [bereich …]
import { ROUTES, areaOf } from '../../../tools/ui-sweep/routes.mjs';

const wanted = process.argv.slice(2);
const byArea = Map.groupBy(ROUTES, areaOf);

if (!wanted.length) {
  for (const [area, routes] of byArea) console.log(`${String(routes.length).padStart(4)}  ${area}`);
}
for (const area of wanted) {
  const routes = byArea.get(area);
  if (!routes) {
    console.error(`Unbekannter Bereich: ${area}. Es gibt: ${[...byArea.keys()].join(', ')}`);
    process.exit(1);
  }
  console.log(`# ${area} (${routes.length} Seiten; {…} = Id aus den Testdaten, im Browser über die Liste öffnen)`);
  for (const r of routes) console.log([r.app, r.auth, r.url, r.label].filter(Boolean).join('\t'));
}
