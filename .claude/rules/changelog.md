---
paths:
  - "**/environments/changelog.ts"
  - "**/environments/changelog-data.ts"
---

# Changelog und Version

> Nur Maintainer (Erkennung: `CLAUDE.md`, „Welche Regeln gelten?“). Beitragende ändern diese beiden Dateien nicht.

- Im Prosatext NUR typografische Anführungszeichen `„…“` — ein gerades `"` beendet den JS-String, `ng build` (CI) wird rot,
  `ng test` merkt es nicht. Nach jedem Edit hier: `cd src/frontend/app && npx ng build app`.
- Nach 0.999.x folgt **1.000.0** (nicht 1.0.0), die Minor-Stelle bleibt dreistellig (1.001.0, 1.002.0 …; Nutzerentscheidung 2026-11-09).
- `APP_VERSION` erst unmittelbar vor dem Commit vergeben, nach frischem `git fetch` — die andere Kopie verbraucht
  sonst dieselbe Nummer.
- Rebase-Konflikte hier nach INHALT auflösen (beide Einträge behalten, eigene Version über die fremde heben),
  nie blind „ours“/„theirs“.
- `changelog-data.ts` ist ~6 000 Zeilen Verlauf — nur den Kopf lesen (`head -60`), nie die ganze Datei.
- Ausgeliefert wird das Changelog als `/assets/changelog.json` (Build-Schritt `scripts/changelog-json.mjs`,
  Codereview F8-008) — an der Pflege ändert das nichts; `changelog-data.ts` nie importieren (`docs/ci.md`).
