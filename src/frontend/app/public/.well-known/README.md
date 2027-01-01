# Digital Asset Links (`assetlinks.json`)

Verknüpft die Android-**TWA** (Trusted Web Activity, Google Play) mit der Domain
`rookhub.org` (Apps vor 1.3.0: `rookhub.oberschmid.homes`) und entfernt die Browser-URL-Leiste in der App.

Dieselbe Datei liefert auch die **Turnierseite** aus (`tournament.rookhub.org`, alt `tournament.oberschmid.homes`): ihr Build
kopiert `public/` mit. Die App führt beide Turnier-Hosts in `additionalTrustedOrigins`
(`twa/twa-manifest.json`) — beides zusammen öffnet die Turnierseite in der App ohne Leiste.

- Ab App 1.3.0 ist `host` rookhub.org; die alte Adresse steht in `additionalTrustedOrigins` (ältere Apps laufen dort weiter).
- Wird unter `https://rookhub.org/.well-known/assetlinks.json` und auf der alten Adresse (dasselbe Image) ausgeliefert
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
