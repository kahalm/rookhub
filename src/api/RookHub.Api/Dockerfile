FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
# Maia-3 (45 MB, 1.003.0) für die natürlichen Züge der Fehler-Erklärungen (MaiaService): gepinnt und per sha256 geprüft,
# derselbe Pin wie im Frontend. VOR allem anderen, damit die Schicht bei Quelltext-Änderungen aus dem Cache kommt.
COPY maia-model/fetch.sh maia-model/fetch.sh
RUN sh maia-model/fetch.sh
COPY RookHub.Api.csproj .
RUN dotnet restore
COPY . .
# Nur die nativen Bibliotheken behalten, die dieses Image laden kann: SkiaSharp 4 und OnnxRuntime bringen auch die für
# Windows (samt 300 MB .pdb), macOS, Android und iOS mit — ohne das Aufräumen hätte /app 1,1 GB.
RUN dotnet publish -c Release -o /app \
    && find /app/runtimes -mindepth 1 -maxdepth 1 ! -name linux-x64 ! -name linux-arm64 -exec rm -rf {} +

FROM mcr.microsoft.com/dotnet/aspnet:10.0

# curl für den Docker-Healthcheck (GET /health); stockfish für den Tipp-Generator
# (StockfishAnalyzer, nur Import-/Reprocess-Pfad); poppler-utils (pdftoppm, pdfinfo) und djvulibre-bin (ddjvu)
# für die Titelbilder und Seitenzahlen der E-Book-Bibliothek (EbookCoverRenderer, 0.764.0).
# ffmpeg (1.178.0) fügt im Video-Archiv die hochgeladenen Bild-/Tonspuren ohne Neukodierung zu mp4 zusammen
# (UserVideoFinalizer, -c copy) und misst die Länge (ffprobe).
# --no-install-recommends hält das Image schlank.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl stockfish poppler-utils djvulibre-bin ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Ubuntu-24.04-Basis (.NET 10) hat kein adduser mehr — useradd nutzen
RUN useradd --no-create-home appuser

WORKDIR /app
# Das Modell vor der Anwendung: eigene Schicht, ändert sich nur mit dem Pin (Pfad = Maia:ModelPath-Vorgabe).
COPY --from=build /src/maia-model/maia3_simplified.onnx /app/maia/maia3_simplified.onnx
COPY --from=build /app .
EXPOSE 8080

# DataProtection-Keyring auf gemountetem Volume (/keys) ablegen; Verzeichnis muss
# dem non-root appuser gehoeren, damit die Keys schreibbar sind.
RUN mkdir -p /keys && chown appuser /keys

# Commit + Ref des Builds (vom CI als --build-arg gesetzt, dasselbe Paar wie beim Frontend). Die API
# meldet damit ihren eigenen Stand an die Admin-CI-Seite (GithubActionsService.OwnApiBuild) — vorher
# kannte die nur den Frontend-Commit. Bewusst am ENDE: alles darueber bleibt je Commit dieselbe Schicht.
ARG GIT_SHA=unknown
ARG GIT_REF=
ENV BUILD_GIT_SHA=$GIT_SHA \
    BUILD_GIT_REF=$GIT_REF

USER appuser
ENTRYPOINT ["dotnet", "RookHub.Api.dll"]
