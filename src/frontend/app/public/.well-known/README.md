# Digital Asset Links (`assetlinks.json`)

Verknüpft die Android-**TWA** (Trusted Web Activity, Google Play) mit der Domain
`rookhub.oberschmid.homes` und entfernt die Browser-URL-Leiste in der App.

Dieselbe Datei liefert auch die **Turnierseite** aus (`tournament.oberschmid.homes`): ihr Build
kopiert `public/` mit. Die App führt den Turnier-Host in `additionalTrustedOrigins`
(`twa/twa-manifest.json`) — beides zusammen öffnet die Turnierseite in der App ohne Leiste.

- Dieselbe Datei liegt auch unter `https://rookhub.org/.well-known/assetlinks.json` (dasselbe Image). Die App bleibt auf der
  alten Adresse (`host`), sonst verlöre sie Anmeldung und Offline-Inhalte; rookhub.org steht in `additionalTrustedOrigins`.
- Wird unter `https://rookhub.oberschmid.homes/.well-known/assetlinks.json` ausgeliefert
  (Angular kopiert `public/.well-known/**` ins Web-Root; nginx setzt `application/json`).
- `package_name`: `homes.oberschmid.rookhub` (= Android `applicationId`, siehe TWA-Projekt).

## VOR dem Release ausfüllen
`sha256_cert_fingerprints` muss den **SHA-256 des App-Signaturschlüssels** enthalten.
Bei **Play App Signing** (empfohlen) steht der Wert in der Play Console unter
*Release → Setup → App signing* (Feld „SHA-256 certificate fingerprint“). Format:
`AA:BB:CC:…` (durch Doppelpunkte getrennt). Den Platzhalter
`REPLACE_WITH_PLAY_APP_SIGNING_SHA256` durch diesen Wert ersetzen.

Mehrere Fingerprints (z. B. Upload-Key + Play-App-Signing-Key) können als
Array-Einträge ergänzt werden.
