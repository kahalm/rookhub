FROM node:24-alpine AS build
WORKDIR /app
COPY app/package*.json ./
RUN npm ci
# Welches Projekt des Workspaces gebaut wird: `app` = RookHub, `turnier` = Turnierseite, `kidhub` = Kinderseite,
# `leaguehub` = Aufstellungs-Prognosen, `clubhub` = Kartei der Kinder und Jugendlichen.
# Alle teilen sich node_modules und den Quellbaum (Alias `@rh/*`), deshalb EIN Dockerfile.
# Steht VOR dem Modell-Schritt: dort entscheidet das Argument — ohne ARG davor waere $APP_PROJECT im RUN leer,
# die Bedingung nie wahr, und das RookHub-Image kaeme still ohne Modell aus dem Build.
ARG APP_PROJECT=app
# Maia-3-Modell fuer das Sparring im Analysebrett (45 MB, nicht im Repo): fetch.sh holt es per gepinntem Commit und
# bricht bei falscher Pruefsumme ab. Nur RookHub braucht es — die vier anderen Images holen nichts. Bewusst VOR
# `COPY app/ .`: so kommen die 45 MB bei einer Quelltext-Aenderung aus dem Layer-Cache, neu geladen wird nur, wenn
# sich fetch.sh (also der Pin) oder die Abhaengigkeiten darueber aendern. Eine lokal geholte Datei bleibt per
# .dockerignore draussen.
COPY app/maia-model/fetch.sh maia-model/fetch.sh
RUN if [ "$APP_PROJECT" = "app" ]; then sh maia-model/fetch.sh; fi
COPY app/ .
# Changelog als DATEN (Codereview F8-008): changelog-data.ts → generated/changelog/changelog.json, das angular.json im
# Projekt `app` nach /assets/changelog.json kopiert (nicht eingecheckt, deshalb hier vor dem Build erzeugt). Bricht bei
# einem Syntax-/Formfehler im Changelog ab. Die anderen Projekte kopieren die Datei nicht — der Schritt ist dort billig.
RUN node scripts/changelog-json.mjs
RUN npx ng build ${APP_PROJECT} --configuration=production
# Öffentliche Startseite vorrendern (1.095.0/1.097.0): landing.html/landing-de.html (für `/` und `/de`), die Detailseiten
# feature-*.html/feature-de-*.html, robots.txt,
# robots-dev.txt, sitemap.xml — nur RookHub; die Schwesterseiten behalten ihr bisheriges Verhalten.
RUN if [ "$APP_PROJECT" = "app" ]; then node scripts/prerender-landing.mjs; fi

FROM nginx:alpine
# Commit-SHA des Builds (vom CI als --build-arg gesetzt) → als /build-info.json ausgeliefert,
# damit die Admin-CI-Seite den GitHub-Actions-Run des LAUFENDEN Builds markieren kann.
ARG GIT_SHA=unknown
# Ref des Builds (Branch für :dev, Tag-Name für :latest) — die Admin-CI-Seite markiert damit
# genau EINEN Run: bei :dev den master-Push-Run, bei :prod den Tag-Run (gleiche SHA, zwei Runs).
ARG GIT_REF=
ARG APP_PROJECT=app
# Dieselbe nginx-Konfiguration fuer alle Seiten: gleicher /api-Proxy, gleicher Kachel-Cache,
# gleiche Header. Unterschiedlich ist nur, WELCHES Bundle im html-Verzeichnis landet; was davon je
# Seite abweicht (Kacheln, Link-Vorschau), entscheidet nginx.conf am Host.
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/${APP_PROJECT}/browser /usr/share/nginx/html
# Eigener Name/Logo je Server (docs/ops-eigener-name.md): läuft als Einstiegsskript des nginx-Images, nur für RookHub.
COPY --chmod=755 branding.sh /docker-entrypoint.d/40-branding.sh
RUN if [ "$APP_PROJECT" != "app" ]; then rm /docker-entrypoint.d/40-branding.sh; fi
# Haertung (Codereview I1-013): ausgelieferte Bundles (html/) und die Server-Konfiguration (conf.d/) bleiben ROOT-eigen
# und fuer den Laufzeitnutzer nur lesbar — vorher gehoerten sie per chown dem nginx-Nutzer, und eine Schwachstelle mit
# Schreibrecht im nginx-Prozess haette main-*.js aller Besucher oder default.conf dauerhaft veraendern koennen.
# Schreiben darf nginx nur: /var/cache/nginx (Temp-Dateien, Kachel-Cache), /var/log/nginx (zeigt auf stdout/stderr)
# und die PID-Datei unter /tmp. Die Einstiegsskripte des nginx-Images aendern default.conf dann nicht mehr
# („can not modify …“ im Start-Log, harmlos: unsere Konfiguration lauscht selbst auf 8080).
RUN printf '{"sha":"%s","ref":"%s"}' "$GIT_SHA" "$GIT_REF" > /usr/share/nginx/html/build-info.json && \
    sed -i 's|/run/nginx.pid|/tmp/nginx.pid|' /etc/nginx/nginx.conf && \
    chown -R root:root /usr/share/nginx/html /etc/nginx/conf.d && \
    chmod -R a+rX,go-w /usr/share/nginx/html /etc/nginx/conf.d && \
    chown -R nginx:nginx /var/cache/nginx /var/log/nginx
EXPOSE 8080
USER nginx
