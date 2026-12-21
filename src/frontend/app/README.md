# Frontend

Angular-Workspace mit fünf Anwendungen, die sich `node_modules` und den Quellcode unter `src/app/` teilen (Alias `@rh/*`):

| Projekt | Quelle | Oberfläche |
|---|---|---|
| `app` | `src/` | RookHub |
| `turnier` | `src-turnier/` | Turnierseite |
| `kidhub` | `src-kidhub/` | KidHub, die Kinderseite |
| `leaguehub` | `src-leaguehub/` | LeagueHub, Ligen und Vereinspartien |
| `clubhub` | `src-clubhub/` | ClubHub, Vereinskartei |

## Starten

Braucht Node.js 24 und eine laufende API auf Port 5001, am einfachsten den Dev-Stack aus dem [README im Hauptordner](../../../README.md).

```bash
npm ci
npm start -- app --proxy-config proxy.conf.json    # http://localhost:4200, /api geht an die API
```

Für eine andere Oberfläche `app` durch ihren Projektnamen ersetzen.

## Tests, Linter und Build

Den Projektnamen immer angeben, sonst läuft nur ein Teil der Tests:

```bash
npx ng test app --watch=false                                                    # ein Projekt
npx ng test app --watch=false --include='src/app/features/games/**/*.spec.ts'    # nur ein Bereich
npm run lint:ratchet && npm run lint:css:ratchet                                 # keine neuen Linter-Meldungen
npm run build -- app                                                             # Ergebnis in dist/app/browser/
```

Wer etwas unter `src/app/` ändert, testet auch die anderen Oberflächen, die es benutzen. Findet Karma keinen Browser, `CHROME_BIN` auf Chrome oder Chromium setzen.

## Mehr dazu

- Mitmachen, Ablauf und Texte in mehreren Sprachen: [CONTRIBUTING.md](../../../CONTRIBUTING.md)
- Aufbau, Regeln und Fallen im Frontend: [src/frontend/CLAUDE.md](../CLAUDE.md)
- Gestaltung (verbindlich): [docs/DESIGN.md](../../../docs/DESIGN.md)
