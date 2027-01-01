# RookHub als Android-App (TWA für Google Play)

RookHub ist eine installierbare PWA. Für Google Play wird sie als **TWA**
(Trusted Web Activity, via [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap))
verpackt — eine schlanke Android-App, die `https://rookhub.org`
ohne Browser-Leiste full-screen lädt.

Quelle der Wahrheit sind die Manifest-Dateien:
- **`twa-manifest.json`** — Produktion (`rookhub.org`, Play-Store-App).
- **`twa-manifest.dev.json`** — Dev-Variante (`rookhub-dev.oberschmid.homes`,
  separater `packageId` `…rookhub.dev`, parallel zur Prod-App installierbar).

**Zwei Adressen (1.189.0):** ab App 1.3.0 (Versionscode 5) ist `host` `rookhub.org` (Entscheidung des Users, 31.12.2026). Für installierte Apps ist das ein
neuer Ursprung: nach dem Update einmal neu anmelden, Offline-Inhalte neu laden, Push neu erlauben. Die alte Adresse
`rookhub.oberschmid.homes` steht in `additionalTrustedOrigins`; ältere Apps laufen dort weiter.

Das generierte Gradle-Projekt wird **nicht** committet (siehe `.gitignore`) —
`bubblewrap update` erzeugt es aus dem jeweiligen Manifest. Beide Varianten signieren
mit demselben Keystore; `src/frontend/app/public/.well-known/assetlinks.json` listet
beide Package-Ids mit demselben SHA-256-Fingerprint, sodass die Datei sowohl von
Prod- als auch Dev-Host serviert beide Apps freigibt.

**Turnierseite in der App ohne Adressleiste** (seit App 1.1.0 / Versionscode 2): die TWA vertraut
nur Ursprüngen, die sie kennt — ein Sprung auf die Turnierseite (`tournament.rookhub.org`, alt
`tournament.oberschmid.homes`, Dev `turnier-dev.oberschmid.homes`) lief vorher als Custom Tab mit URL-Leiste. Deshalb
stehen die Turnier-Hosts in `additionalTrustedOrigins`, ab 1.3.0 auch der neue (die Webseite springt erst dorthin, wenn
`ORG_SISTERS_LIVE` in `core/partner-site.ts` an ist). LeagueHub, KidHub und ClubHub stehen nicht drin: dort bleibt die Leiste. Die zweite Hälfte liefert die Turnierseite selbst:
ihr Build kopiert `public/` mit (angular.json, Projekt `turnier`), also dieselbe
`/.well-known/assetlinks.json`. **Wer `public/` aus den Turnier-Assets nimmt, bekommt die Leiste
zurück.** Wirkt erst mit einer neu gebauten APK — die Webseite allein ändert daran nichts.

**App 1.3.0 erst bauen**, wenn `https://tournament.rookhub.org/.well-known/assetlinks.json` mit 200 antwortet und den
Fingerabdruck der App nennt (`TODO.md` B24, Schritt 5): Android prüft die Ursprünge bei der Installation, ein noch nicht
erreichbarer Host bliebe unbestätigt. Muss die App vorher hinaus, bis dahin den Eintrag in `additionalTrustedOrigins` samt der
Prüfung in `DeploymentConfigTests` weglassen.

## Voraussetzungen (einmalig)
1. **Upload-Keystore erstellen** (geheim halten, NICHT committen):
   ```bash
   keytool -genkeypair -v -keystore android.keystore -alias rookhub \
     -keyalg RSA -keysize 2048 -validity 10000
   ```
2. **Play App Signing** beim ersten Upload aktivieren (Google verwaltet den finalen
   Signaturschlüssel; du lädst mit dem Upload-Key hoch).
3. **Digital Asset Links schließen:** den **SHA-256-Fingerprint** (aus der Play Console
   unter *Release → Setup → App signing*, bzw. `keytool -list -v -keystore android.keystore`)
   in `../src/frontend/app/public/.well-known/assetlinks.json` eintragen und ausrollen.

## Lokaler Build
```bash
npm install -g @bubblewrap/cli
cd twa

# Prod-Build (Standard — twa-manifest.json):
bubblewrap update
bubblewrap build              # → app-release-bundle.aab + app-release-signed.apk

# Dev-Build (rookhub-dev.oberschmid.homes):
cp twa-manifest.dev.json twa-manifest.json
bubblewrap update
bubblewrap build
# Danach ggf. twa-manifest.json via `git checkout` wiederherstellen,
# damit der Prod-Manifest committed/lesbar bleibt.
```
Bubblewrap lädt JDK + Android-SDK bei Bedarf selbst nach (`~/.bubblewrap`).

## CI-Build
`.github/workflows/android-twa.yml` ist via *Run workflow* manuell auslösbar und
fragt eine **Variant**-Auswahl ab:
- `prod` → `twa-manifest.json` (Default; Play-Store-App).
- `dev` → `twa-manifest.dev.json` (Dev-Backend, separate Package-Id, parallel
  zur Prod-App auf demselben Telefon installierbar).

Artefakt im Job: `rookhub-android-prod` bzw. `rookhub-android-dev`
(enthält `app-release-bundle.aab` + `app-release-signed.apk`).

Drei Jobs, damit der Schlüssel nie neben fremdem Code liegt: `build` (Bubblewrap aus
`twa/bubblewrap/package-lock.json` per `npm ci --ignore-scripts`, baut mit `--skipSigning`,
keine Secrets, nur Leserecht) → `sign` (nur `apksigner`/`jarsigner` aus SDK und JDK des Runners,
die Secrets gibt es nur hier, nur Leserecht) → `release` (nur prod, Schreibrecht, keine Secrets).
Alle Actions sind per Commit-SHA festgenagelt. Bubblewrap anheben: Version in
`twa/bubblewrap/package.json`, dort `npm install --package-lock-only --ignore-scripts`, und die
Build-Tools-Version im Workflow (build- UND sign-Job) mitziehen.

Benötigte **Repository-Secrets** (für beide Varianten gleich, da derselbe Keystore):
- `ANDROID_KEYSTORE_BASE64` — `base64 -w0 android.keystore`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_PASSWORD`

## Alternative ohne lokales Tooling
[PWABuilder.com](https://www.pwabuilder.com/) → URL eingeben → Android-Paket (AAB) +
`assetlinks.json` generieren lassen.

## Play-Veröffentlichung (Kurz)
1. AAB in der Play Console hochladen (interner Test).
2. Store-Eintrag: Beschreibung, Icon 512, Feature-Graphic 1024×500, Screenshots.
3. **Datenschutz-URL**: `https://rookhub.org/privacy`.
4. Data-Safety-Formular ausfüllen (siehe Datenschutzerklärung).
5. Neue Privat-Accounts: 12 Tester / 14 Tage Closed-Test vor Production.
