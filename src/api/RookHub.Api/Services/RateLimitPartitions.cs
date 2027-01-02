using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using RookHub.Api.Logging;

namespace RookHub.Api.Services;

/// <summary>
/// Partitionen des Rate-Limiters, die nach ZWECK getrennt sind (Program.cs registriert sie unter ihrem Namen).
///
/// <para><b>Warum:</b> Vorher hingen 21 anonyme Endpunkte in 11 Controllern an EINER Policy „anonymous-puzzle"
/// (30 Anfragen/min je IP). Benannte Limiter partitionieren nach (Policy, Schlüssel) — also teilten sich KidHub, die
/// anonymen Endless-/Puzzle-Stände, die Punktepartie und der Client-Log EIN Fenster je Adresse. Eine Schulklasse oder
/// Vereinsgruppe hinter EINER NAT-Adresse, die KidHub öffnet (levels + courses je Kind), sah ab dem 16. Kind das
/// Fehlerbild; ein zweiter anonymer Endless-Spieler im selben Netz verlor still seine Server-Stände.</para>
///
/// <para><b>Wie:</b> <see cref="KidsRead"/> (die für alle gleichen Lese-Endpunkte der Kinderseite) je IP mit deutlich
/// höherem Deckel und aus dem globalen Topf (<see cref="GlobalPermitPerMinute"/>) genommen — die Policy ist dort selbst die Obergrenze je Adresse.
/// <see cref="AnonymousRead"/>/<see cref="AnonymousWrite"/> zählen je Konto, sonst je Adresse + gültiger
/// <c>X-Visitor-Id</c> (die RookHub-App schickt sie auf jedem /api-Aufruf); die Obergrenze je Adresse bleibt der globale
/// Limiter, denn die Visitor-Id ist frei wählbar. KidHub schickt bewusst KEINE Visitor-Id und zählt deshalb je Adresse.</para>
/// </summary>
public static class RateLimitPartitions
{
    /// <summary>Policy-Name der Kinderseiten-Lesezugriffe; der globale Limiter nimmt ihn aus (siehe <see cref="Global"/>).</summary>
    public const string KidsReadPolicy = "kids-read";

    /// <summary>Policy-Name der EPUB-Einträge (der EPUB-Leser holt ein Buch Eintrag für Eintrag: Kapitel, Bilder, CSS,
    /// Schriften — ein Kapitel mit 50 Diagrammbildern sind 50+ Anfragen auf einmal); der globale Limiter nimmt ihn aus.</summary>
    public const string EbookEntriesPolicy = "ebook-entries";
    /// <summary>Datei und Titelbild der E-Book-Bibliothek (0.781.1): pdf.js lädt große Bücher in vielen Bereichsanfragen
    /// (64-KB-Stücke), die Übersicht 24 Titelbilder je Seite — im globalen Topf (damals 100) sperrte ein einziges Buch die Adresse
    /// eine Minute lang für ALLES („Could not load“).</summary>
    public const string EbookFilePolicy = "ebook-file";

    /// <summary>Video-Archiv (1.178.0): Upload-Stücke von RepCheck, je KONTO. 120 Stücke à 8 MiB je Minute ≈ 16 MB/s —
    /// weit über dem, was die Erweiterung schickt, aber ein Deckel gegen eine Endlosschleife.</summary>
    public const string ExtensionVideoPolicy = "extension-video";
    public const int ExtensionVideoPermitPerMinute = 120;

    public static RateLimitPartition<string> ExtensionVideo(HttpContext ctx, int scale) =>
        FixedWindow("video:" + (ctx.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? ClientIp(ctx)),
            ExtensionVideoPermitPerMinute * scale);
    public const int EbookFilePermitPerMinute = 1500;

    /// <summary>Globaler Deckel je Adresse (1.036.1: 100 → 300). Ein einzelner angemeldeter Nutzer, der zwischen RookHub
    /// und LeagueHub wechselt (Vereinspartien, Zusammenfassungen, Analyse), schickte allein aus dem RookHub-Frontend 87
    /// /api-Anfragen in einer Minute — die anderen Hubs zählen auf derselben API mit, und 100 schnitt ihn ab („Gerade kamen
    /// zu viele Anfragen“, Prod 27.11.2026).</summary>
    public const int GlobalPermitPerMinute = 300;

    /// <summary>Rechte-Abfrage (GET /api/auth/permissions) je Konto: jede sichtbare Oberfläche fragt beim Start, bei der
    /// Rückkehr in den Tab und alle 2 min — beim schnellen Wechseln zwischen den Hubs reichten 30 nicht.</summary>
    public const int AuthPermissionsPermitPerMinute = 90;
    /// <summary>Geteilte Anmeldung (POST /api/auth/rh-session, rh-session/end) je Adresse: jeder App-Start ohne Anmeldung
    /// fragt hier — eine Schulklasse hinter einer Adresse und Hub-Wechsel desselben Nutzers.</summary>
    public const int AuthSessionPermitPerMinute = 180;

    /// <summary>Policy-Name der Anmelde-Übergabe zwischen den Oberflächen (POST /api/auth/handoff und
    /// rh-session/handoff).</summary>
    public const string AuthHandoffPolicy = "auth-handoff";
    /// <summary>Übergaben je Konto (Code holen, nur angemeldet) bzw. je Adresse (Code einlösen, ohne Anmeldung) und Minute.
    /// Vorher hingen beide am Login-Fenster „auth“ (10/min je Adresse): jeder Hub-Wechsel kostete zwei davon, und ein
    /// Nutzer, der zwischen RookHub und LeagueHub hin- und herspringt, sperrte sich nach fünf Sprüngen Login und Übergabe.
    /// Gegen Raten braucht es das strenge Fenster hier nicht: Code holen verlangt eine gültige Sitzung (eine Impersonation
    /// bekommt seit 1.074.0 einen Code, der sie mitträgt — wieder nur eine Impersonation mit Restzeit), der Code hat 256 Bit Zufall, lebt 60 s, ist einmal einlösbar und verlangt beim Einlösen zusätzlich
    /// das geteilte Cookie desselben Kontos (F1-008; bei einer Impersonation das des Admins).</summary>
    public const int AuthHandoffPermitPerMinute = 180;
    /// <summary>Eine Klasse von 30 Kindern braucht beim Start rund 90 (levels, courses, ggf. language-hint), danach je
    /// Stufenstart eine bis zwei — 240 lässt auch zwei Gruppen hinter derselben Adresse Luft.</summary>
    public const int KidsReadPermitPerMinute = 240;
    public const int AnonymousReadPermitPerMinute = 60;
    /// <summary>EPUB-Einträge je Adresse: mehrere diagrammreiche Kapitel und das Vermessen (alle Kapitel einmal) in einer
    /// Minute. Jede Anfrage braucht trotzdem einen gültigen Ausweis und besteht die Sichtbarkeitsprüfung.</summary>
    public const int EbookEntriesPermitPerMinute = 600;
    /// <summary>Unverändert zum früheren Topf — jetzt aber je Spieler statt je Adresse (Endless speichert alle 3 s).</summary>
    public const int AnonymousWritePermitPerMinute = 30;
    /// <summary>Die übrigen offenen Endpunkte (Client-Log, Bot-Statistik, Token-Test, Bestandssuche, Extension-Senke).</summary>
    public const int AnonymousMiscPermitPerMinute = 30;

    /// <summary>Policy-Name der Anmeldung bei RCT mit dem RookHub-Konto (<c>api/rct-connect</c>).</summary>
    public const string RctConnectPolicy = "rct-connect";
    /// <summary>Alle RCT-Nutzer kommen über EINE Adresse (die RCT-API): je Anmeldung ein Aufruf, dazu je aktivem Nutzer
    /// alle fünf Minuten eine Rechteabfrage — 240 reicht für über 1000 gleichzeitig aktive.</summary>
    public const int RctConnectPermitPerMinute = 240;

    /// <summary>Trainingszeit aus RCT: ein Hintergrunddienst meldet alle paar Minuten in Stapeln.</summary>
    public const string RctTrainingPolicy = "rct-training";
    public const int RctTrainingPermitPerMinute = 30;

    /// <summary>Policy-Name der nutzer-ausgeloesten Crawler-Auftraege (Crawl, Spieler-Details, Vereine nachtragen,
    /// Runden-Monitor einschalten).</summary>
    public const string CrawlerRequestPolicy = "user-crawl";
    /// <summary>Die Crawler-Warteschlange (500 Plaetze) und der chess-results-Takt gehoeren allen — auch den
    /// Hintergrunddiensten (Runden-Monitor, Abo-Abgleich, Turnierverlauf). Vorher galt fuer diese Endpunkte nur der
    /// globale Deckel von 100/min je Adresse: ein einziges Konto fuellte die Warteschlange in rund fuenf Minuten
    /// (Codereview A5-004). Ein Turnier oeffnen, aktualisieren, Vereine nachtragen, Monitor einschalten sind je ein
    /// Auftrag — 10 je Minute bleibt weit darueber.</summary>
    public const int CrawlerRequestPermitPerMinute = 10;

    /// <summary>Nachricht an das Admin-Team je Konto (POST /api/messages/reply, dazu Meldung und Quellen-Hinweis im
    /// Turnierverzeichnis — gleicher Kanal, gemeinsamer Topf) — jede klingelte bei ALLEN Admins.</summary>
    public const int UserMessagePermitPerMinute = 10;
    /// <summary>„Spielzeit aktualisieren" (POST /api/training-goals/sync-play) je Konto. Nacheinander bremst schon die
    /// Sperrfrist in PlayTimeService; das hier fängt parallele Anfragen ab, die alle vor dem ersten gespeicherten Abruf
    /// ankommen.</summary>
    public const int SyncPlayPermitPerMinute = 3;

    /// <summary>Policy-Name der Lückensuche einer Rekonstruktion (<c>…/gap</c>, <c>…/gap/propose</c>).</summary>
    public const string ReconstructionGapPolicy = "reconstruction-gap";
    /// <summary>Lückensuchen je Konto und Minute. Jede rechnet bis zum Budget des <see cref="GapSolver"/> im Request-Thread;
    /// vorher galt nur der globale Deckel von 100/min je Adresse — ein frei registriertes Konto hielt so rund hundert
    /// Suchen gleichzeitig am Laufen (Codereview 2026-09-29, N5-001). Ein Mensch klickt „Lücke schließen" einmal je Lücke;
    /// die Gleichzeitigkeit über alle Konten deckelt zusätzlich <see cref="GapSearchGate"/>.</summary>
    public const int ReconstructionGapPermitPerMinute = 6;

    /// <summary>Policy-Name der Repertoire-Analyse der Erweiterung (<c>POST /api/extension/analyze-game</c>).</summary>
    public const string ExtensionAnalyzePolicy = "extension-analyze";
    /// <summary>Analysen je Konto und Minute. RepCheck fragt einmal je angesehener Partie (und beim Knopf
    /// „Aktualisieren"); vorher galt nur der globale Deckel von 100/min je Adresse, und jede Anfrage durfte das
    /// Positions-Set des Kontos neu bauen lassen (Codereview 2026-09-29, N8-005).</summary>
    public const int ExtensionAnalyzePermitPerMinute = 30;

    /// <summary>Policy-Name des Baummodus und der Ähnlichkeitssuche im Repertoire (<c>position-tree</c>,
    /// <c>similar-positions</c>) und der Kommentare zur Stellung (<c>position-comments</c>).</summary>
    public const string RepertoireScanPolicy = "repertoire-scan";
    /// <summary>Anfragen je Konto und Minute (alle drei Endpunkte teilen EIN Fenster). Jede spielt alle lesbaren
    /// Repertoire-Linien nach (bis zum Zeitbudget der Dienste); vorher galt nur der globale Deckel von 100/min je
    /// Adresse (Codereview 2026-09-29, N7-001). Bewusst ÜBER diesem Deckel: das Panel lädt im Baum- und im
    /// Ähnlich-Modus bei JEDEM Schritt durch eine Partie neu (Pfeiltasten in Analyse, PGN-Viewer, geteilter
    /// Partie) — 30/min zeigte beim gemächlichen Durchklicken schon nach einer halben Minute Fehler. Die Rechenzeit
    /// deckelt <see cref="RepertoireScanConcurrentPerAccount"/>, nicht das Fenster. Die Stellungssuche
    /// (<c>position-lookup</c>) liest aus dem gecachten Index und bleibt ganz draußen.</summary>
    public const int RepertoireScanPermitPerMinute = 120;
    /// <summary>Gleichzeitig laufende Scans je Konto. Begrenzt die CPU besser als jedes Fenster: höchstens zwei
    /// Durchläufe à Zeitbudget (8 s) je Konto statt bis zu „Fenster × 8 s" parallel.</summary>
    public const int RepertoireScanConcurrentPerAccount = 2;
    /// <summary>Wartende Scans je Konto, wenn beide Plätze belegt sind. Es wartet nur der NEUESTE
    /// (<see cref="QueueProcessingOrder.NewestFirst"/>): kommt ein weiterer, bekommt der ältere Wartende 429 — das
    /// Panel hat dessen Antwort ohnehin schon verworfen (Durchklicken), die jüngste Stellung kommt aber durch.</summary>
    public const int RepertoireScanQueuePerAccount = 1;

    /// <summary>Policy-Name der lesenden Endpunkte der Seite „Pläne“ (<c>/api/repertoires/{id}/plans…</c>).</summary>
    public const string RepertoirePlansPolicy = "repertoire-plans";
    /// <summary>Wartende Anfragen der Seite je Konto; Fenster und Gleichzeitigkeit wie <see cref="RepertoireScanPolicy"/> (jede liest
    /// und spielt die PGN neu), aber eigener Topf und längere Schlange: ein Kapitel braucht zwei bis drei Antworten zugleich
    /// (Auswertung, festgehaltene Regeln, Zugvergleich) — mit einem Wartenden bekäme schon ein schneller Kapitelwechsel 429.
    /// Voll wird die Schlange nur von überholten Kapiteln, und dann fliegt die älteste Anfrage heraus.</summary>
    public const int RepertoirePlansQueuePerAccount = 6;

    /// <summary>Policy-Name des Nachschlagens gespeicherter Bewertungen im Gesamtbaum (<c>POST /api/position-evaluations/lookup</c>).</summary>
    public const string PositionEvaluationLookupPolicy = "position-evaluation-lookup";
    /// <summary>Anfragen je Konto und Minute. Jede sucht bis zu 100 Stellungen einzeln in den Partie-Analysen; der globale Deckel je Adresse
    /// ließe 30 000 Suchen je Minute zu. Der Browser fragt je Stellung einmal und erst, wenn sie kurz steht; nach einer Absage
    /// rechnet er selbst.</summary>
    public const int PositionEvaluationLookupPermitPerMinute = 30;

    public static RateLimitPartition<string> PositionEvaluationLookup(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), PositionEvaluationLookupPermitPerMinute * scale);

    /// <summary>Policy-Name der Fehlergefahr einer Stellung (<c>POST /api/position-character</c> und <c>…/line</c>).</summary>
    public const string PositionCharacterPolicy = "position-character";
    /// <summary>Anfragen je Konto und Minute (beide Endpunkte teilen EIN Fenster). Jede wartet auf Maia (65–90 ms, beim Vergleich bis zu
    /// zehnmal), und Maia rechnet für alle Konten nacheinander, auch für die Fehler-Erklärungen. Der Gesamtbaum fragt je Stellung
    /// höchstens zweimal und erst ab Tiefe 14.</summary>
    public const int PositionCharacterPermitPerMinute = 40;

    public static RateLimitPartition<string> PositionCharacter(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), PositionCharacterPermitPerMinute * scale);

    /// <summary>Policy-Name der sozialen Glocken-Auslöser: Freundschaftsanfrage und Challenge
    /// (<c>POST /api/friends/request/{userId}</c>, <c>POST /api/challenges</c>).</summary>
    public const string UserSocialPolicy = "user-social";
    /// <summary>Anfragen je Konto und Minute (beide Endpunkte teilen EIN Fenster). Jede legte beim Empfänger eine Glocke
    /// samt Web-Push-Auftrag an; vorher galt nur der globale Deckel von 100/min je Adresse — Senden, Zurückziehen, Senden
    /// ergab rund 50 Glocken je Minute gegen ein beliebiges Konto (Codereview 2026-09-29, N9-003). Ein Mensch schickt
    /// nach dem Lösen ein Puzzle weiter oder stellt eine Anfrage — 10 je Minute bleibt weit darüber.</summary>
    public const int UserSocialPermitPerMinute = 10;

    /// <remarks>Volle Adresse als Schlüssel, NICHT <see cref="IpBucket.Key"/> (/64 bei IPv6), obwohl sich IpBucket „die EINE
    /// Fassung“ nennt (R1-009). Heute ohne Wirkung: NPM läuft mit <c>DISABLE_IPV6=1</c>, der Host hat keine globale
    /// IPv6-Adresse. Wird IPv6 eingeschaltet, rotiert ein Anschluss innerhalb seines /64 und bekäme je Adresse ein frisches
    /// Fenster — dann hier, in <c>RateLimitingSetup.PerIpFixedWindow</c> und im <c>RateLimitRejectionHandler</c> auf
    /// IpBucket umstellen.</remarks>
    public static string ClientIp(HttpContext ctx) => ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown";

    /// <summary>Globaler Deckel je Adresse — außer für Endpunkte, deren eigene Policy schon die Obergrenze je Adresse
    /// ist (<see cref="KidsReadPolicy"/>, <see cref="EbookEntriesPolicy"/>, <see cref="EbookFilePolicy"/>); sonst schnitte
    /// der globale Topf sie doch wieder bei <see cref="GlobalPermitPerMinute"/> ab bzw. zehrte eine Schulklasse ihn für die
    /// übrige App auf.</summary>
    public static RateLimitPartition<string> Global(HttpContext ctx, int scale) =>
        HasOwnIpCeiling(ctx)
            ? RateLimitPartition.GetNoLimiter(KidsReadPolicy)
            : FixedWindow(ClientIp(ctx), GlobalPermitPerMinute * scale);

    /// <summary>Trägt der angesteuerte Endpunkt eine Policy mit eigenem Deckel je Adresse (<see cref="KidsReadPolicy"/>,
    /// <see cref="EbookEntriesPolicy"/>)? (Das Routing läuft vor dem Rate-Limiter, der Endpunkt ist hier also schon bekannt.)</summary>
    public static bool HasOwnIpCeiling(HttpContext ctx) =>
        ctx.GetEndpoint()?.Metadata.GetMetadata<EnableRateLimitingAttribute>()?.PolicyName is KidsReadPolicy or EbookEntriesPolicy or EbookFilePolicy
            or AnalysisRoomOpPolicy;

    public static RateLimitPartition<string> KidsRead(HttpContext ctx, int scale) =>
        FixedWindow("ip:" + ClientIp(ctx), KidsReadPermitPerMinute * scale);

    public static RateLimitPartition<string> EbookEntries(HttpContext ctx, int scale) =>
        FixedWindow("ip:" + ClientIp(ctx), EbookEntriesPermitPerMinute * scale);

    public static RateLimitPartition<string> EbookFile(HttpContext ctx, int scale) =>
        FixedWindow("file:" + ClientIp(ctx), EbookFilePermitPerMinute * scale);

    public static RateLimitPartition<string> AnonymousRead(HttpContext ctx, int scale) =>
        FixedWindow(UserVisitorOrIp(ctx), AnonymousReadPermitPerMinute * scale);

    public static RateLimitPartition<string> AnonymousWrite(HttpContext ctx, int scale) =>
        FixedWindow(UserVisitorOrIp(ctx), AnonymousWritePermitPerMinute * scale);

    public static RateLimitPartition<string> AnonymousMisc(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), AnonymousMiscPermitPerMinute * scale);

    /// <summary>Crawler-Auftraege je Konto (alle Endpunkte mit <see cref="CrawlerRequestPolicy"/> teilen EIN Fenster);
    /// ohne Anmeldung — die Endpunkte verlangen sie — je Adresse.</summary>
    public static RateLimitPartition<string> CrawlerRequest(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), CrawlerRequestPermitPerMinute * scale);

    public static RateLimitPartition<string> UserMessage(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), UserMessagePermitPerMinute * scale);

    /// <summary>
    /// Turnierkalender lesen (Suche, Karte, Monat, Eintrag, Orte) — seit 0.643.0 auch OHNE Anmeldung. Je Konto, ohne
    /// Anmeldung je Adresse; 120 je Minute trägt ein zügiges Verschieben der Karte (jede Bewegung eine Abfrage), hält
    /// aber ein Abgrasen des ganzen Kalenders von einer Adresse aus klein.
    /// </summary>
    public const int DirectoryReadPermitPerMinute = 120;

    public const string DirectoryReadPolicy = "directory-read";

    /// <summary>Geteilte Live-Ansicht anlegen/ändern (1.029.0, auch ohne Konto): ein Besitzer, der Bretter umstellt, schreibt
    /// entprellt — 30 je Minute je Konto bzw. Adresse trägt das, hält aber ein Vollschreiben der Tabelle klein.</summary>
    public const string LiveViewWritePolicy = "live-view-write";
    public const int LiveViewWritePermitPerMinute = 30;

    public static RateLimitPartition<string> LiveViewWrite(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), LiveViewWritePermitPerMinute * scale);

    /// <summary>Analyseraum anlegen (1.079.0, auch ohne Konto): wie die geteilte Live-Ansicht 30 je Minute je Konto bzw. Adresse.</summary>
    public const string AnalysisRoomCreatePolicy = "analysis-room-create";
    public const int AnalysisRoomCreatePermitPerMinute = 30;

    public static RateLimitPartition<string> AnalysisRoomCreate(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), AnalysisRoomCreatePermitPerMinute * scale);

    /// <summary>Operationen im Analyseraum (Züge, Navigation, Stelle): ein Vereins-WLAN mit 15 Kindern hinter EINER Adresse,
    /// jedes zieht und klickt durch den Baum — deshalb je Adresse ein eigener, hoher Deckel und aus dem globalen Topf
    /// genommen (wie die Kinderseite, siehe <see cref="HasOwnIpCeiling"/>). Die Stelle meldet der Browser höchstens alle 1,5 s.</summary>
    public const string AnalysisRoomOpPolicy = "analysis-room-op";
    public const int AnalysisRoomOpPermitPerMinute = 1200;

    public static RateLimitPartition<string> AnalysisRoomOp(HttpContext ctx, int scale) =>
        FixedWindow("room:" + ClientIp(ctx), AnalysisRoomOpPermitPerMinute * scale);

    /// <summary>Code eines Bildschirms einlösen (Präsentation): so wenige Versuche je Konto, dass Raten nichts bringt.</summary>
    public const string PresentationPairPolicy = "presentation-pair";
    public const int PresentationPairPermitPerMinute = 10;

    public static RateLimitPartition<string> PresentationPair(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), PresentationPairPermitPerMinute * scale);

    public static RateLimitPartition<string> DirectoryRead(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), DirectoryReadPermitPerMinute * scale);

    public static RateLimitPartition<string> SyncPlay(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), SyncPlayPermitPerMinute * scale);

    public static RateLimitPartition<string> ReconstructionGap(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), ReconstructionGapPermitPerMinute * scale);

    public static RateLimitPartition<string> ExtensionAnalyze(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), ExtensionAnalyzePermitPerMinute * scale);

    /// <summary>Fenster UND Gleichzeitigkeit je Konto (<see cref="WindowAndConcurrencyLimiter"/>).</summary>
    public static RateLimitPartition<string> RepertoireScan(HttpContext ctx, int scale) =>
        RateLimitPartition.Get(UserOrIp(ctx), _ => new WindowAndConcurrencyLimiter(
            RepertoireScanPermitPerMinute * scale, TimeSpan.FromMinutes(1),
            RepertoireScanConcurrentPerAccount * scale, RepertoireScanQueuePerAccount));

    /// <summary>Fenster UND Gleichzeitigkeit je Konto, siehe <see cref="RepertoirePlansQueuePerAccount"/>.</summary>
    public static RateLimitPartition<string> RepertoirePlans(HttpContext ctx, int scale) =>
        RateLimitPartition.Get(UserOrIp(ctx), _ => new WindowAndConcurrencyLimiter(
            RepertoireScanPermitPerMinute * scale, TimeSpan.FromMinutes(1),
            RepertoireScanConcurrentPerAccount * scale, RepertoirePlansQueuePerAccount));

    /// <summary>Eine Partie aus dem Explorer (<c>GET /api/explorer-games/{source}/{id}</c>): je Konto bzw. Adresse. Ohne Konto sind die
    /// Abrufe bei Lichess enger gefasst — sie laufen für alle nacheinander über einen Anschluss.</summary>
    public const string ExplorerGamePolicy = "explorer-game";
    public const int ExplorerGamePermitPerMinute = 60;
    public const int ExplorerGameAnonymousLichessPermitPerMinute = 15;

    public static RateLimitPartition<string> ExplorerGame(HttpContext ctx, int scale)
    {
        var anonymousLichess = UserKey(ctx) is null
            && string.Equals(ctx.Request.RouteValues["source"] as string, Library.ExplorerGameLibrary.Lichess, StringComparison.OrdinalIgnoreCase);
        return anonymousLichess
            ? FixedWindow("lichess:" + UserOrIp(ctx), ExplorerGameAnonymousLichessPermitPerMinute * scale)
            : FixedWindow(UserOrIp(ctx), ExplorerGamePermitPerMinute * scale);
    }

    /// <summary>Policy-Name der Zugfolgen-Suche (<c>GET /api/explorer/paths</c>, LeagueHub-Zugeditor).</summary>
    public const string ExplorerPathsPolicy = "explorer-paths";
    /// <summary>Suchen je Konto und Minute. Jede fragt bis zu 400 Stellungen beim lokalen Explorer ab und rechnet bis zu
    /// 20 s; ein Mensch klickt „Zugfolgen vorschlagen" einmal je Stellung.</summary>
    public const int ExplorerPathsPermitPerMinute = 10;

    public static RateLimitPartition<string> ExplorerPaths(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), ExplorerPathsPermitPerMinute * scale);

    /// <summary>Anmelde-Übergabe: Code holen je Konto, Code einlösen (ohne Anmeldung) je Adresse.</summary>
    public static RateLimitPartition<string> AuthHandoff(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), AuthHandoffPermitPerMinute * scale);

    /// <summary>Anmeldung bei RCT: Code holen je Konto, einlösen und Rechteabfrage (nur die RCT-API) je Adresse.</summary>
    public static RateLimitPartition<string> RctConnect(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), RctConnectPermitPerMinute * scale);

    public static RateLimitPartition<string> RctTraining(HttpContext ctx, int scale) =>
        FixedWindow("rct-training:" + ClientIp(ctx), RctTrainingPermitPerMinute * scale);

    public static RateLimitPartition<string> UserSocial(HttpContext ctx, int scale) =>
        FixedWindow(UserOrIp(ctx), UserSocialPermitPerMinute * scale);

    /// <summary>Angemeldet: je Konto. Sonst je Adresse — ohne Visitor-Id, weil diese Endpunkte teuer sind
    /// (semantische Suche) oder keine Visitor-Id kennen (Bot, Extension, Provider-Preflight).</summary>
    public static string UserOrIp(HttpContext ctx) =>
        UserKey(ctx) ?? "ip:" + ClientIp(ctx);

    /// <summary>Angemeldet: je Konto. Sonst je Adresse + gültiger <c>X-Visitor-Id</c> (gleiche strenge Form wie die
    /// Anon-Session-Id, sonst ignoriert), ohne Header je Adresse.</summary>
    public static string UserVisitorOrIp(HttpContext ctx)
    {
        if (UserKey(ctx) is { } user) return user;
        var ip = "ip:" + ClientIp(ctx);
        var visitor = VisitorIdResolver.Resolve(false, null,
            ctx.Request.Headers[VisitorIdResolver.HeaderName].FirstOrDefault());
        return visitor is null ? ip : ip + "|" + visitor;
    }

    private static string? UserKey(HttpContext ctx) =>
        ctx.User.FindFirst(ClaimTypes.NameIdentifier)?.Value is { Length: > 0 } id ? "u:" + id : null;

    public static RateLimitPartition<string> FixedWindow(string key, int permit) =>
        RateLimitPartition.GetFixedWindowLimiter(
            partitionKey: key,
            factory: _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = permit,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            });
}
