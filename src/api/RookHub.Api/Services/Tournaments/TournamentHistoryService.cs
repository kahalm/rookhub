using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.TournamentDirectory;
using static RookHub.Api.Services.TournamentDirectory.DirectoryText;

namespace RookHub.Api.Services.Tournaments;

/// <summary>
/// Der Turnierverlauf eines Spielers: welche Turniere er gespielt hat, welche noch kommen, und in
/// den gespielten Punkte, Platz und Performance-Rating.
///
/// <para><b>Zwei Quellen, zwei Kostenklassen.</b> Die chess-results-Spielersuche liefert in EINEM
/// Abruf ALLE Teilnahmen eines Spielers — vergangene und kuenftige, je Zeile mit Datum, Platz,
/// Rundenzahl, Teilnehmerzahl und (nur im Link versteckt) der Startnummer. Punkte,
/// Performance-Rating und Elo-Aenderung stehen dagegen nur auf der SPIELERKARTE, und die kostet
/// einen Abruf je Turnier. An einem echten Konto gemessen: 23 Turniere, 12 davon gespielt — also
/// ein Abruf fuer die Liste und zwoelf fuer die Ergebnisse, rund zwanzig Sekunden hinter dem
/// Rate-Limiter des Crawlers.</para>
///
/// <para><b>Daraus folgt die Aufteilung.</b> Die LISTE wird beim Aufruf geholt, wenn sie zu alt
/// ist (ein Abruf, gut eine Sekunde), und die Ansicht steht damit sofort — mit Platz und Termin,
/// also dem, was man beim Ueberfliegen sucht. Die KARTEN laufen im Hintergrund nach; ein
/// abgeschlossenes Turnier aendert sich nie wieder, der Zwischenspeicher gilt also fuer immer.
/// Die Antwort sagt, wie viele noch fehlen, damit die Seite sich selbst nachladen kann statt eine
/// halbe Tabelle als endgueltig auszugeben.</para>
///
/// <para><b>Ein kuenftiges Turnier bekommt keinen Kartenabruf.</b> Es hat noch kein Ergebnis (der
/// Player-info-Block ist leer), und der Platz in der Trefferliste steht auf „-". Die
/// Unterscheidung spart bei dem gemessenen Konto elf von 23 Abrufen.</para>
/// </summary>
public class TournamentHistoryService
{
    private readonly AppDbContext _db;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IBackgroundTaskQueue _queue;
    private readonly ILogger<TournamentHistoryService> _log;

    public TournamentHistoryService(
        AppDbContext db, IHttpClientFactory httpClientFactory, IBackgroundTaskQueue queue,
        ILogger<TournamentHistoryService> log)
    {
        _db = db;
        _httpClientFactory = httpClientFactory;
        _queue = queue;
        _log = log;
    }

    /// <summary>
    /// Wie lange die Trefferliste gilt. Ein Turnier kommt Wochen vor dem Termin in die Liste und
    /// verschwindet nie — stuendlich nachzufragen brachte nichts als Last bei chess-results.
    /// </summary>
    internal TimeSpan ListTtl { get; set; } = TimeSpan.FromHours(12);

    /// <summary>
    /// Fassung des Kartenabrufs. Erhoehen, sobald die Karte ein FELD mehr liefert, das der
    /// Bestand nicht hat — der naechtliche Durchgang holt dann jede aeltere Zeile genau EINMAL
    /// nach. Ohne diesen Zaehler bliebe ein spaeter ergaenztes Feld fuer alle bestehenden
    /// Turniere fuer immer leer (die Karte wird sonst nie wieder geholt).
    ///
    /// <para>1 = Punkte/Platz/Performance/Elo-Aenderung. 2 = zusaetzlich die gespielten Partien
    /// (2026-09-07). 3 = zusaetzlich nationale Wertung und Geburtsjahr (2026-11-28, fuer den
    /// Elo-Rechner im Turnierverlauf). 4 = die gespielten Partien ohne spielfreie Runden („not paired")
    /// und kampflose Partien (2026-12-16, Jahresrueckblick). 5 = diese Partien einzeln mit Rundentag
    /// (2026-12-16, Partien am Brett als Trainingszeit).</para>
    /// </summary>
    public const int CurrentCardVersion = 5;

    /// <summary>Fassung, mit der eine Karte vermerkt wird, deren Crawler noch nach der alten Regel zaehlt
    /// (<see cref="CrawlerPlayerCard.GamesRule"/>), die Partien nicht einzeln liefert oder deren Rundenplan gerade nicht erreichbar war — sie bleibt faellig, hoechstens einmal je <see cref="UpcomingCardTtl"/>.</summary>
    internal const int CardVersionOldGamesRule = 3;

    /// <summary>
    /// Fassung des Bedenkzeit-Abrufs. Erhoehen, wenn sich am Weg oder am Parser etwas aendert —
    /// der naechtliche Durchgang holt dann jede aeltere Zeile genau EINMAL nach.
    ///
    /// <para>1 = erster Wurf (der GET lieferte die Turnierdetails gar nicht, die Zeilen waeren
    /// alle „unbekannt" geblieben). 2 = mit dem Postback auf „Turnierdetails anzeigen" und der
    /// Klasse, die chess-results selbst nennt (2026-09-07).</para>
    /// </summary>
    public const int CurrentTimeControlVersion = 2;

    /// <summary>
    /// Ab welcher Zahl eine Performance eine AUSSAGE ist und kein Platzhalter.
    ///
    /// <para>chess-results schreibt in die Performance-Spalte eine <c>0</c>, wenn es sie nicht
    /// berechnet — bei Gegnern ohne Wertung, bei sehr wenigen Partien, bei 0 % oder 100 %. Als
    /// echte Zahl uebernommen zieht sie jeden Schnitt nach unten: am Dev-Konto vier Turniere, die
    /// Punkte und Elo-Aenderung tragen, aber eben keine Performance. Eine Wertungszahl unter 500
    /// gibt es in keiner Liste, die Grenze trennt also sauber.</para>
    /// </summary>
    public const int MinPlausiblePerformance = 500;

    /// <summary>
    /// Wie viele Spielerkarten je Aufruf in den Hintergrund gehen. Deckel, weil jede einen
    /// Seitenabruf kostet: bei einem frischen Konto sind zwoelf offen, bei einem Vielspieler
    /// hundert, und die sollen nicht in einem Rutsch gegen chess-results laufen.
    /// </summary>
    internal int MaxCardsPerRequest { get; set; } = 25;

    /// <summary>Ein Spieler, wie ihn diese Ansicht braucht.</summary>
    public sealed record PlayerIdentity(string Key, string LastName, string? FirstName, string? FideId, string? IdentNumber);

    /// <summary>
    /// Warum ein Konto keinen Verlauf hat. Ein Grund ist besser als eine leere Tabelle: „trage
    /// deinen Namen ins Profil ein" ist eine Handlungsanweisung, „keine Turniere" waere eine
    /// Falschaussage.
    /// </summary>
    public enum HistoryStatus
    {
        Ok = 0,
        /// <summary>Kein Nachname im Profil — die Spielersuche laesst sich nicht stellen.</summary>
        NoName = 1,
        /// <summary>chess-results war nicht erreichbar; der Zwischenspeicher (falls vorhanden) gilt weiter.</summary>
        SourceUnavailable = 2,
    }

    public sealed record PlayerHistory(
        int UserId,
        string DisplayName,
        HistoryStatus Status,
        List<PlayerTournamentResult> Results,
        int PendingResults,
        /// <summary>
        /// Bedenkzeit-Klasse je Turnier. Sie gehoert dem TURNIER und wird deshalb nicht an der
        /// Teilnahme gefuehrt — zwei Freunde im selben Open teilen sie sich.
        /// </summary>
        IReadOnlyDictionary<string, TournamentSpeed> Speeds,
        /// <summary>
        /// Die FIDE-Kennung des Spielers, sofern bekannt — die Ansicht verlinkt damit das
        /// FIDE-Profil. Dieselbe Kennung steckt ohnehin im Spielerschluessel.
        /// </summary>
        string? FideId = null);

    /// <summary>
    /// Der Verlauf mehrerer Konten. Mehrere, weil die Ansicht auf Freunde umschaltbar ist und
    /// „alle Freunde" sonst N Anfragen waere.
    /// </summary>
    public async Task<List<PlayerHistory>> GetAsync(
        IReadOnlyList<int> userIds, CancellationToken ct = default)
    {
        var profiles = await _db.UserProfiles.AsNoTracking()
            .Where(p => userIds.Contains(p.UserId))
            .Select(p => new
            {
                p.UserId, p.FirstName, p.LastName, p.DisplayName, p.FideId, p.ChessResultsId,
                Username = p.User.Username,
            })
            .ToListAsync(ct);

        var histories = new List<PlayerHistory>();
        foreach (var profile in profiles)
        {
            var name = profile.DisplayName ?? profile.Username;
            var identity = IdentityOf(profile.LastName, profile.FirstName, profile.FideId, profile.ChessResultsId);
            if (identity is null)
            {
                histories.Add(new PlayerHistory(
                    profile.UserId, name, HistoryStatus.NoName, [], 0,
                    new Dictionary<string, TournamentSpeed>()));
                continue;
            }

            histories.Add(await GetForIdentityAsync(identity, name, profile.UserId, ct));
        }
        return histories;
    }

    /// <summary>
    /// Der Verlauf EINES Spielers, unabhaengig davon, ob dahinter ein Konto steht.
    ///
    /// <para>Der Zwischenspeicher haengt am Spielerschluessel, nicht am Konto — ein verfolgter
    /// Spieler (<see cref="Models.TrackedPlayer"/>) benutzt deshalb denselben Bestand wie ein
    /// Freund mit denselben Kennungen und loest keinen zweiten Abruf aus.</para>
    /// </summary>
    /// <param name="userId">Das Konto, dem der Verlauf zugeordnet wird; <c>0</c> fuer einen
    /// verfolgten Spieler ohne Konto.</param>
    public async Task<PlayerHistory> GetForIdentityAsync(
        PlayerIdentity identity, string displayName, int userId = 0, CancellationToken ct = default)
    {
        var status = await RefreshListIfStaleAsync(identity, ct);
        var results = await _db.PlayerTournamentResults.AsNoTracking()
            .Where(r => r.PlayerKey == identity.Key)
            .OrderByDescending(r => r.EndDate)
            .ToListAsync(ct);

        var pending = QueueMissingCards(identity, results);
        return new PlayerHistory(
            userId, displayName, status, results, pending, await SpeedsForAsync(results, ct),
            identity.FideId);
    }

    /// <summary>
    /// Was ein Hintergrund-Durchgang bewegt hat — fuers Protokoll. Karten und Bedenkzeiten sind
    /// zwei verschiedene Seiten und werden getrennt gezaehlt; der DECKEL gilt fuer ihre Summe,
    /// denn beide kosten denselben Abruf hinter demselben Rate-Limiter.
    /// </summary>
    public sealed record HistorySweep(
        int Players, int Cards, int TimeControls, int Reclassified, int Unavailable);

    /// <summary>
    /// Der Hintergrund-Durchgang: Trefferlisten auffrischen und fehlende Spielerkarten holen, fuer
    /// JEDES Konto mit Identitaet — ohne dass jemand die Seite offen hat.
    ///
    /// <para><b>Warum das noetig ist.</b> Bis hierher wurde ausschliesslich beim Seitenaufruf
    /// geholt: die Karten liefen als Hintergrund-Auftraege an, aber gedeckelt auf 25 je Aufruf,
    /// und die Seite fragte nur rund eine Minute lang nach. Wer die Seite schloss, liess den Rest
    /// liegen; wer sie oeffnete, sah eine halb gefuellte Tabelle. Ein naechtlicher Durchgang
    /// dreht das um — die Tabelle steht, wenn man sie aufmacht.</para>
    ///
    /// <para>Sequenziell und gedeckelt, weil jeder Abruf durch den Rate-Limiter des Crawlers
    /// laeuft. Der Deckel gilt fuer den ganzen Lauf, nicht je Konto: ein Vielspieler soll die
    /// uebrigen nicht aushungern — sein Rest kommt in der naechsten Nacht.</para>
    /// </summary>
    public async Task<HistorySweep> RefreshAllAsync(int maxCards, CancellationToken ct = default)
    {
        var profiles = await _db.UserProfiles.AsNoTracking()
            .Where(p => p.LastName != null && p.LastName != "")
            .Select(p => new { p.LastName, p.FirstName, p.FideId, p.ChessResultsId })
            .ToListAsync(ct);

        // Nach SCHLUESSEL zusammenfassen: zwei Konten desselben Spielers — oder zwei Namensgleiche
        // ohne Kennung — teilen sich den Zwischenspeicher, ein zweiter Abruf braechte nichts.
        var identities = new Dictionary<string, PlayerIdentity>(StringComparer.Ordinal);
        foreach (var profile in profiles)
        {
            var identity = IdentityOf(profile.LastName, profile.FirstName, profile.FideId, profile.ChessResultsId);
            if (identity is not null) identities.TryAdd(identity.Key, identity);
        }

        // Verfolgte Spieler laufen MIT. Sie haben kein Profil, also stuende ihr Verlauf sonst nur
        // so weit, wie ihn jemand durch Ansehen gefuellt hat — und das ist gedeckelt auf
        // MaxCardsPerRequest je Aufruf. Verfolgt jemand einen Vielspieler, waere die Tabelle
        // dauerhaft halb leer. Derselbe Schluessel wie bei einem Konto zaehlt nur einmal.
        var tracked = await _db.TrackedPlayers.AsNoTracking()
            .Select(t => new { t.PlayerKey, t.LastName, t.FirstName, t.FideId, t.ChessResultsId })
            .Distinct()
            .ToListAsync(ct);
        foreach (var player in tracked)
        {
            var identity = IdentityOf(player.LastName, player.FirstName, player.FideId, player.ChessResultsId);
            if (identity is not null) identities.TryAdd(identity.Key, identity);
        }

        // Zuerst das, was NICHTS kostet: gespeicherte Texte neu einordnen. Eine verbesserte
        // Regel erreicht den Bestand damit ohne einen einzigen Seitenabruf.
        var reclassified = await ReclassifyTimeControlsAsync(ct);
        await ClearImplausiblePerformancesAsync(ct);

        var players = 0;
        var cards = 0;
        var timeControls = 0;
        var unavailable = 0;
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        foreach (var identity in identities.Values)
        {
            if (ct.IsCancellationRequested) break;

            if (await RefreshListIfStaleAsync(identity, ct) == HistoryStatus.SourceUnavailable) unavailable++;
            players++;

            // Ist der Abruf-Deckel erreicht, laufen die LISTEN weiter — sie kosten einen Abruf je
            // Konto und sind das, was neue Turniere ueberhaupt sichtbar macht.
            if (cards + timeControls >= maxCards) continue;

            // Dieselbe Auswahl wie <see cref="NeedsCard"/> — im Speicher, weil der Provider sie
            // nicht uebersetzt (Datumsvergleich mit dem Abrufzeitpunkt). Vorgefiltert wird in der
            // Datenbank; uebrig bleiben die Zeilen EINES Spielers, also hoechstens ein paar hundert.
            var missing = (await _db.PlayerTournamentResults
                    .Where(r => r.PlayerKey == identity.Key && r.Snr > 0 && r.EndDate != null)
                    .ToListAsync(ct))
                .Where(r => NeedsCard(r, today))
                .OrderByDescending(r => r.EndDate)
                .Take(maxCards - cards - timeControls)
                .ToList();

            foreach (var result in missing)
            {
                if (ct.IsCancellationRequested) break;
                await FetchCardAsync(identity.Key, result.ChessResultsId, result.Snr, ct);
                cards++;
            }

            // Die BEDENKZEIT fehlt auch bei Turnieren, deren Karte laengst da ist (sie kam erst
            // spaeter dazu). Sie haengt am Turnier, nicht am Konto — zwei Abfragen statt einer
            // Unterabfrage, weil der MySQL-Provider die nicht verlaesslich uebersetzt.
            if (cards + timeControls >= maxCards) continue;

            var playedIds = await _db.PlayerTournamentResults
                .Where(r => r.PlayerKey == identity.Key)
                .Select(r => r.ChessResultsId)
                .Distinct()
                .ToListAsync(ct);
            var known = await _db.TournamentTimeControls
                .Where(t => playedIds.Contains(t.ChessResultsId) && t.Version >= CurrentTimeControlVersion)
                .Select(t => t.ChessResultsId)
                .ToListAsync(ct);

            foreach (var id in playedIds.Except(known, StringComparer.Ordinal)
                         .Take(maxCards - cards - timeControls))
            {
                if (ct.IsCancellationRequested) break;
                await FetchTimeControlAsync(id, ct);
                timeControls++;
            }
        }

        return new HistorySweep(players, cards, timeControls, reclassified, unavailable);
    }

    /// <summary>Was der Turnier-Abruf eines Durchgangs angefordert hat — fuers Protokoll.</summary>
    public sealed record TournamentCrawlSweep(int Missing, int Refreshed, int Known);

    /// <summary>Ab wann ein Turnier als laufend gilt: Ende hoechstens so viele Tage zurueck …</summary>
    internal const int RunningDaysAfter = 3;

    /// <summary>… und hoechstens so viele Tage voraus (laenger dauert kaum ein Turnier).</summary>
    internal const int RunningDaysBefore = 14;

    /// <summary>Nach so vielen erfolglosen Anforderungen gibt der Durchgang ein Turnier auf.</summary>
    internal const int MaxCrawlAttempts = 3;

    /// <summary>So lange wird ein angefordertes, noch nicht gefundenes Turnier nicht erneut angefordert.</summary>
    internal static readonly TimeSpan CrawlRetryAfter = TimeSpan.FromDays(7);

    /// <summary>
    /// Die Turniere aus den Verlaeufen beim Crawler anfordern — Teilnehmer, Paarungen, Ergebnisse.
    ///
    /// <para><b>Warum.</b> Der Durchgang oben holt fuer jeden Spieler nur die eigene ZEILE (Platz,
    /// Punkte, Performance). Wer im Verlauf ein Turnier anklickte, loeste erst dann den Abruf des
    /// ganzen Turniers aus und wartete bis zu zwei Minuten („wird gerade geholt"). Jetzt stehen die
    /// Turniere bereit, bevor jemand klickt.</para>
    ///
    /// <para><b>Reihenfolge und Deckel.</b> Zuerst die LAUFENDEN (Ende zwischen drei Tagen zurueck
    /// und zwei Wochen voraus) — auch wenn sie schon geholt sind, denn ihre neuen Runden sind das,
    /// was man sehen will. Danach die fehlenden, neueste zuerst. Jede Anforderung ist ein ganzer
    /// Turnier-Abruf hinter dem Rate-Limiter des Crawlers (eine Olympiade: rund 15 Seiten), deshalb
    /// gilt der Deckel fuer den ganzen Lauf; der Rest kommt in der naechsten Nacht. Ein Turnier, das
    /// dreimal angefordert wurde und nie ankam, wird aufgegeben — sonst fraessen dauerhaft
    /// scheiternde Abrufe den Deckel.</para>
    /// </summary>
    public async Task<TournamentCrawlSweep> CrawlHistoryTournamentsAsync(int maxCrawls, CancellationToken ct = default)
    {
        if (maxCrawls <= 0) return new TournamentCrawlSweep(0, 0, 0);

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var now = DateTime.UtcNow;

        var tournaments = await _db.PlayerTournamentResults.AsNoTracking()
            .GroupBy(r => r.ChessResultsId)
            .Select(g => new { Id = g.Key, EndDate = g.Max(r => r.EndDate) })
            .ToListAsync(ct);
        var memo = await _db.HistoryTournamentCrawls
            .ToDictionaryAsync(c => c.ChessResultsId, StringComparer.Ordinal, ct);

        bool IsRunning(DateOnly? end) =>
            end is { } e && e >= today.AddDays(-RunningDaysAfter) && e <= today.AddDays(RunningDaysBefore);

        // Laufende zuerst, dann neueste zuerst; ohne Datum ans Ende.
        var ordered = tournaments
            .OrderByDescending(t => IsRunning(t.EndDate))
            .ThenByDescending(t => t.EndDate ?? DateOnly.MinValue)
            .ToList();

        var missing = 0;
        var refreshed = 0;
        var known = 0;
        var client = _httpClientFactory.CreateClient(TournamentDirectoryService.CrawlerClientName);

        foreach (var t in ordered)
        {
            if (ct.IsCancellationRequested || missing + refreshed >= maxCrawls) break;

            memo.TryGetValue(t.Id, out var entry);
            var running = IsRunning(t.EndDate);

            // Schon da und fertig: nicht einmal nachfragen. Alles andere kostet eine Frage an den
            // Crawler (seine eigene Datenbank, kein Abruf bei chess-results).
            if (entry?.FoundAt is not null && !running) continue;

            bool present;
            try
            {
                using var response = await client.GetAsync($"/api/tournaments/{Uri.EscapeDataString(t.Id)}", ct);
                if (response.StatusCode != System.Net.HttpStatusCode.NotFound) response.EnsureSuccessStatusCode();
                present = response.StatusCode != System.Net.HttpStatusCode.NotFound;
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                // Crawler nicht erreichbar: der ganze Rest hinge an derselben Stelle.
                _log.LogWarning(ex, "Turnierverlauf: Crawler nicht erreichbar, Turnier-Abruf abgebrochen");
                break;
            }

            if (entry is null)
            {
                entry = new HistoryTournamentCrawl { ChessResultsId = t.Id, LastRequestedAt = DateTime.MinValue };
                _db.HistoryTournamentCrawls.Add(entry);
                memo[t.Id] = entry;
            }

            if (present)
            {
                entry.FoundAt ??= now;
                entry.Attempts = 0;
                if (!running)
                {
                    known++;
                    continue;
                }
            }
            // Fehlt: aufgegeben, oder eben erst angefordert und noch unterwegs.
            else if (entry.Attempts >= MaxCrawlAttempts || now - entry.LastRequestedAt < CrawlRetryAfter)
                continue;

            if (!await RequestCrawlAsync(client, t.Id, ct)) continue;

            entry.LastRequestedAt = now;
            if (present) refreshed++;
            else
            {
                entry.Attempts++;
                missing++;
            }
        }

        await _db.SaveChangesAsync(ct);
        return new TournamentCrawlSweep(missing, refreshed, known);
    }

    /// <summary>
    /// Einen ganzen Turnier-Abruf beim Crawler einreihen. 409 heisst „laeuft schon" — das ist
    /// genau das, was hier gewollt ist, kein Fehler.
    /// </summary>
    private async Task<bool> RequestCrawlAsync(HttpClient client, string chessResultsId, CancellationToken ct)
    {
        try
        {
            using var response = await client.PostAsJsonAsync(
                "/api/crawl", new { chessResultsId, jobType = "Full" }, ct);
            if (response.StatusCode == System.Net.HttpStatusCode.Conflict) return true;
            response.EnsureSuccessStatusCode();
            return true;
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _log.LogWarning(ex, "Turnierverlauf: Abruf von Turnier {TournamentId} nicht angenommen", chessResultsId);
            return false;
        }
    }

    /// <summary>
    /// Wer der Spieler ist. Der Nachname ist Pflicht — die chess-results-Spielersuche kennt keine
    /// Suche ueber die Ident-Nummer, sie sucht ueber den NAMEN. Die Kennung entscheidet danach,
    /// welche der Namensgleichen gemeint ist.
    ///
    /// <para>Die FIDE-Kennung hat Vorrang: bei einem AUSLANDS-Turnier steht in der
    /// chess-results-Ident-Spalte „0", und dann traegt allein die FIDE-ID die Identitaet. Ohne
    /// beides bleibt der Name als Schluessel — dann sieht man bei Namensgleichheit fremde
    /// Turniere, und genau deshalb sagt die Ansicht, dass eine Kennung im Profil das behebt.</para>
    /// </summary>
    internal static PlayerIdentity? IdentityOf(
        string? lastName, string? firstName, string? fideId, string? chessResultsId)
    {
        var last = (lastName ?? "").Trim();
        if (last.Length < 2) return null;

        var fide = Clean(fideId);
        var ident = Clean(chessResultsId);
        var key = fide is not null ? $"fide:{fide}"
            : ident is not null ? $"cr:{ident}"
            : "name:" + GeoTextNormalizer.Normalize($"{last} {firstName}").Replace(' ', '-');

        return new PlayerIdentity(key, last, string.IsNullOrWhiteSpace(firstName) ? null : firstName.Trim(),
            fide, ident);
    }

    /// <summary>
    /// Die OeSB-Personennummer des Spielers aus seinem Verlauf — der Schluessel zur nationalen
    /// Elo-Vorschau auf chess-results (<c>oesbelovorschau.aspx?key1=…</c>).
    ///
    /// <para>Die Ident-Spalte der Spielersuche ist in einem oesterreichischen Turnier die
    /// OeSB-Personennummer, im Ausland eine andere Nummer oder „0". Gezaehlt werden deshalb nur
    /// Zeilen mit Foederation AUT; gilt dort mehr als eine Nummer, gewinnt die haeufigste, bei
    /// Gleichstand die juengste. Ohne solche Zeile: <c>null</c> — ein deutscher Spieler hat keine
    /// OeSB-Elo, und eine geratene Nummer zeigte die Vorschau eines Fremden.</para>
    /// </summary>
    internal static string? OesbIdOf(IEnumerable<PlayerTournamentResult> results) =>
        results
            .Where(r => string.Equals(r.Federation, "AUT", StringComparison.OrdinalIgnoreCase)
                && Clean(r.IdentNumber) is { } id && id.All(char.IsAsciiDigit))
            .GroupBy(r => r.IdentNumber!.Trim())
            .OrderByDescending(g => g.Count())
            .ThenByDescending(g => g.Max(r => r.EndDate ?? DateOnly.MinValue))
            .Select(g => g.Key)
            .FirstOrDefault();

    /// <summary>„0" ist bei chess-results „keine Nummer" und darf nicht als Kennung gelten.</summary>
    private static string? Clean(string? value)
    {
        var text = (value ?? "").Trim();
        return text.Length == 0 || text == "0" ? null : text;
    }

    private async Task<HistoryStatus> RefreshListIfStaleAsync(PlayerIdentity identity, CancellationToken ct)
    {
        var sync = await _db.PlayerHistorySyncs.FirstOrDefaultAsync(s => s.PlayerKey == identity.Key, ct);
        if (sync is not null && DateTime.UtcNow - sync.LastFetchedAt < ListTtl) return HistoryStatus.Ok;

        List<CrawlerPlayerTournament> rows;
        try
        {
            rows = await FetchListAsync(identity, ct);
        }
        // Ein HttpClient-TIMEOUT kommt als TaskCanceledException, also als
        // OperationCanceledException, obwohl der Aufrufer nichts abgebrochen hat.
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _log.LogWarning(ex, "Turnierverlauf {Key}: Trefferliste nicht erreichbar", identity.Key);
            if (sync is not null) sync.LastError = Truncate(ex.Message, 500);
            else _db.PlayerHistorySyncs.Add(new PlayerHistorySync
            {
                PlayerKey = identity.Key,
                // NICHT jetzt: der Zeitstempel steht fuer einen erfolgreichen Abruf. Sonst
                // bliebe ein Konto nach einem Netzfehler zwoelf Stunden ohne Verlauf.
                LastFetchedAt = DateTime.MinValue,
                LastError = Truncate(ex.Message, 500),
            });
            await _db.SaveChangesAsync(ct);
            // Der Zwischenspeicher gilt weiter — eine alte Liste ist besser als keine.
            return HistoryStatus.SourceUnavailable;
        }

        await MergeAsync(identity, rows, ct);

        if (sync is null)
        {
            _db.PlayerHistorySyncs.Add(new PlayerHistorySync
            {
                PlayerKey = identity.Key, LastFetchedAt = DateTime.UtcNow,
            });
        }
        else
        {
            sync.LastFetchedAt = DateTime.UtcNow;
            sync.LastError = null;
        }
        await _db.SaveChangesAsync(ct);
        return HistoryStatus.Ok;
    }

    /// <summary>
    /// Die Zeilen der Trefferliste in den Zwischenspeicher uebernehmen. Die Ergebnisfelder der
    /// Spielerkarte bleiben dabei UNANGETASTET: die Liste kennt sie nicht, und sie zu leeren
    /// hiesse, die zwoelf Abrufe von vorhin wegzuwerfen.
    /// </summary>
    private async Task MergeAsync(
        PlayerIdentity identity, List<CrawlerPlayerTournament> rows, CancellationToken ct)
    {
        var mine = rows.Where(r => BelongsTo(identity, r)).ToList();
        if (mine.Count == 0) return;

        var ids = mine.Select(r => r.TournamentId).ToList();
        var existing = await _db.PlayerTournamentResults
            .Where(r => r.PlayerKey == identity.Key && ids.Contains(r.ChessResultsId))
            .ToDictionaryAsync(r => r.ChessResultsId, StringComparer.Ordinal, ct);

        var now = DateTime.UtcNow;
        foreach (var row in mine)
        {
            if (!existing.TryGetValue(row.TournamentId, out var result))
            {
                result = new PlayerTournamentResult
                {
                    PlayerKey = identity.Key,
                    ChessResultsId = row.TournamentId,
                };
                _db.PlayerTournamentResults.Add(result);
                existing[row.TournamentId] = result;
            }

            result.Snr = row.Snr ?? result.Snr;
            result.TournamentName = Truncate(row.TournamentName, 500);
            result.EndDate = ParseDate(row.EndDate) ?? result.EndDate;
            // Steht die Karte schon, gilt IHR Platz. Die Trefferliste rundet bei Gleichstand und
            // laesst den Platz bei Mannschaftsturnieren ganz weg — ein zweiter Listenabruf haette
            // den genaueren Wert sonst wieder auf „-" gesetzt.
            if (result.CardFetchedAt is null) result.Rank = row.Rank;
            result.Rounds = row.Rounds;
            result.PlayerCount = row.PlayerCount;
            // Fuer die OeSB-Elo-Vorschau: die Ident-Nummer eines oesterreichischen Spielers ist
            // seine OeSB-Personennummer. Ein Auslandsturnier („0") loescht eine bekannte nicht.
            if (Clean(row.IdentNumber) is { } ident) result.IdentNumber = Truncate(ident, 20);
            if (Clean(row.Federation) is { } federation) result.Federation = Truncate(federation.ToUpperInvariant(), 10);
            result.UpdatedAt = now;
        }
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>
    /// Gehoert diese Zeile zu diesem Spieler? Die Suche geht ueber den NAMEN und liefert damit
    /// auch die Namensgleichen. Die FIDE-ID entscheidet, wenn beide sie tragen; sonst die
    /// Ident-Nummer. Bei einem Auslandsturnier steht dort „0" — dann faellt die Zeile auf die
    /// FIDE-ID zurueck, und ohne jede Kennung gilt der Name (und damit womoeglich zu viel; die
    /// Ansicht sagt das).
    /// </summary>
    internal static bool BelongsTo(PlayerIdentity identity, CrawlerPlayerTournament row)
    {
        var rowFide = Clean(row.FideId);
        var rowIdent = Clean(row.IdentNumber);

        if (identity.FideId is not null && rowFide is not null)
            return string.Equals(identity.FideId, rowFide, StringComparison.Ordinal);
        if (identity.IdentNumber is not null && rowIdent is not null)
            return string.Equals(identity.IdentNumber, rowIdent, StringComparison.Ordinal);

        return identity.FideId is null && identity.IdentNumber is null;
    }

    /// <summary>
    /// Die Bedenkzeit-Klassen der Turniere dieser Liste — ein Nachschlagen, kein Abruf.
    /// </summary>
    private async Task<IReadOnlyDictionary<string, TournamentSpeed>> SpeedsForAsync(
        List<PlayerTournamentResult> results, CancellationToken ct)
    {
        if (results.Count == 0) return new Dictionary<string, TournamentSpeed>();

        var ids = results.Select(r => r.ChessResultsId).Distinct().ToList();
        return await _db.TournamentTimeControls.AsNoTracking()
            .Where(t => ids.Contains(t.ChessResultsId))
            .ToDictionaryAsync(t => t.ChessResultsId, t => t.Speed, StringComparer.Ordinal, ct);
    }

    /// <summary>
    /// Holt die BEDENKZEIT eines Turniers, falls sie noch fehlt. Ein eigener Seitenabruf: die
    /// Spielersuche liefert sie nicht, und ohne sie stuenden Blitz- und Turnierschach-Performance
    /// in derselben Spalte, als waeren sie vergleichbar.
    ///
    /// <para>Ein Ergebnis wird AUCH ohne gefundene Bedenkzeit vermerkt (sonst wuerde dieselbe
    /// Seite bei jedem Durchgang erneut geholt); ein NETZfehler legt dagegen nichts an — der ist
    /// keine Auskunft ueber das Turnier. Oeffentlich, weil der Hintergrund-Auftrag sie in einem
    /// eigenen Scope aufruft.</para>
    /// </summary>
    public async Task FetchTimeControlAsync(string chessResultsId, CancellationToken ct = default)
    {
        var existing = await _db.TournamentTimeControls
            .FirstOrDefaultAsync(t => t.ChessResultsId == chessResultsId, ct);
        if (existing is not null && existing.Version >= CurrentTimeControlVersion) return;

        CrawlerTournamentInfo? info;
        try
        {
            info = await FetchTournamentInfoFromCrawlerAsync(chessResultsId, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _log.LogWarning(ex, "Bedenkzeit {Id} nicht erreichbar", chessResultsId);
            return;
        }

        var row = existing ?? new TournamentTimeControl { ChessResultsId = chessResultsId };
        row.TimeControlText = Truncate(info?.TimeControl, 300) is { Length: > 0 } text ? text : null;
        row.Speed = SpeedOf(info);
        row.FetchedAt = DateTime.UtcNow;
        row.Version = CurrentTimeControlVersion;
        if (existing is null) _db.TournamentTimeControls.Add(row);

        await _db.SaveChangesAsync(ct);
    }

    /// <summary>
    /// Raeumt gespeicherte Platzhalter-Performances weg — ohne Abruf.
    ///
    /// <para>Vor dieser Pruefung wurde die <c>0</c> von chess-results als echte Wertung
    /// uebernommen. Der Bestand traegt sie noch, und weil ein abgeschlossenes Turnier nie wieder
    /// geholt wird, bliebe sie fuer immer im Schnitt stehen.</para>
    /// </summary>
    public async Task<int> ClearImplausiblePerformancesAsync(CancellationToken ct = default)
    {
        var rows = await _db.PlayerTournamentResults
            .Where(r => r.PerformanceRating != null && r.PerformanceRating < MinPlausiblePerformance)
            .ToListAsync(ct);
        if (rows.Count == 0) return 0;

        foreach (var row in rows) row.PerformanceRating = null;
        await _db.SaveChangesAsync(ct);
        return rows.Count;
    }

    /// <summary>
    /// Ordnet GESPEICHERTE Bedenkzeit-Texte neu ein — ohne einen einzigen Abruf.
    ///
    /// <para>Genau dafuer liegt der Rohtext neben der Klasse: aendert sich die Einordnungsregel,
    /// wirkt sie auf den Bestand, statt 700 Seiten erneut zu holen. Am Dev-Stand blieben sechs
    /// Turniere ohne Klasse, obwohl die Bedenkzeit dastand — „90'/40m + 30'/end & 30″/m",
    /// „90+30" und „10 minuta po igraču" kannte der Klassifizierer nicht.</para>
    ///
    /// <para>Angefasst werden nur Zeilen, die HEUTE unbekannt sind: eine schon eingeordnete
    /// nachtraeglich umzuschreiben waere eine stille Korrektur an Daten, die jemand bereits
    /// gesehen hat.</para>
    /// </summary>
    public async Task<int> ReclassifyTimeControlsAsync(CancellationToken ct = default)
    {
        var rows = await _db.TournamentTimeControls
            .Where(t => t.Speed == TournamentSpeed.Unknown && t.TimeControlText != null)
            .ToListAsync(ct);

        var changed = 0;
        foreach (var row in rows)
        {
            var speed = TournamentSpeedClassifier.Classify(row.TimeControlText);
            if (speed == TournamentSpeed.Unknown) continue;
            row.Speed = speed;
            changed++;
        }

        if (changed > 0) await _db.SaveChangesAsync(ct);
        return changed;
    }

    /// <summary>
    /// Die Klasse eines Turniers. chess-results NENNT sie selbst — in Klammern hinter der
    /// Beschriftung („Time control (Standard)") — und diese Angabe schlaegt jede Ableitung aus dem
    /// Freitext: „90 Min. / 40 Zuege + 30 Min. + 30 Sekunden ab Zug 1" richtig zu addieren ist
    /// Raten, „(Standard)" ist eine Aussage. Nur wenn sie fehlt, rechnet
    /// <see cref="TournamentSpeedClassifier"/>.
    /// </summary>
    internal static TournamentSpeed SpeedOf(CrawlerTournamentInfo? info) => info?.TimeControlKind?.Trim() switch
    {
        "Standard" => TournamentSpeed.Standard,
        "Rapid" => TournamentSpeed.Rapid,
        "Blitz" => TournamentSpeed.Blitz,
        _ => TournamentSpeedClassifier.Classify(info?.TimeControl),
    };

    /// <summary>
    /// Wie alt die Karte eines LAUFENDEN Turniers (schon mit Partien) werden darf. Eine Runde am Tag
    /// ist der Normalfall; zwei Stunden heisst: nach der Runde steht der neue Stand bald da, ohne dass
    /// jeder Seitenaufruf eine Seite bei chess-results kostet.
    /// </summary>
    internal static readonly TimeSpan RunningCardTtl = TimeSpan.FromHours(2);

    /// <summary>Wie alt die Karte eines KOMMENDEN Turniers (noch ohne Partie) werden darf.</summary>
    internal static readonly TimeSpan UpcomingCardTtl = TimeSpan.FromHours(20);

    /// <summary>
    /// Braucht dieser Eintrag (wieder) eine Spielerkarte?
    ///
    /// <para><b>Vorbei</b> (Ende vor heute): wenn sie fehlt, veraltet ist oder noch WAEHREND des
    /// Turniers geholt wurde — dieser Zwischenstand wird einmal durch das Endergebnis ersetzt, danach
    /// aendert sich ein abgeschlossenes Turnier nie wieder. Das Kriterium ist der TERMIN, nicht der
    /// Platz: dasselbe „-" wie bei einem kuenftigen Turnier steht in der Trefferliste auch bei jedem
    /// MANNSCHAFTSturnier, obwohl die Spielerkarte Punkte und Performance sehr wohl kennt.</para>
    ///
    /// <para><b>Laeuft oder kommt</b> (Ende heute oder spaeter): bis hierher gar nicht — eine
    /// laufende Olympiade stand unter „Kommt noch" ohne jeden Zwischenstand. Jetzt wird die Karte
    /// nachgeholt, alle zwei Stunden, sobald Partien darauf stehen, sonst einmal am Tag. Den
    /// Turnierbeginn kennt die Trefferliste nicht; eine Mannschaftsliga „laeuft" ohnehin ueber Monate.
    /// Welche Turniere gerade laufen, sagt deshalb die Karte selbst.</para>
    /// </summary>
    internal static bool NeedsCard(PlayerTournamentResult result, DateOnly today, DateTime? now = null)
    {
        if (result.Snr <= 0 || result.EndDate is not { } end) return false;

        if (end < today)
            return result.CardFetchedAt is null
                || result.CardVersion < CardVersionOldGamesRule
                || (result.CardVersion < CurrentCardVersion
                    && (now ?? DateTime.UtcNow) - result.CardFetchedAt.Value >= UpcomingCardTtl)
                || DateOnly.FromDateTime(result.CardFetchedAt.Value) <= end;

        if (result.CardFetchedAt is null) return true;
        var hasGames = result.Points is not null || result.PerformanceRating is not null;
        return (now ?? DateTime.UtcNow) - result.CardFetchedAt.Value >= (hasGames ? RunningCardTtl : UpcomingCardTtl);
    }

    /// <summary>
    /// Reiht die fehlenden Spielerkarten in den Hintergrund und sagt, wie viele es sind.
    /// Neueste zuerst — das letzte Turnier ist das, dessen Ergebnis man sucht.
    /// </summary>
    private int QueueMissingCards(PlayerIdentity identity, List<PlayerTournamentResult> results)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var missing = results
            .Where(r => NeedsCard(r, today))
            .OrderByDescending(r => r.EndDate)
            .ToList();
        if (missing.Count == 0) return 0;

        foreach (var result in missing.Take(MaxCardsPerRequest))
        {
            var key = identity.Key;
            var chessResultsId = result.ChessResultsId;
            var snr = result.Snr;

            // Eigener Scope: der Auftrag laeuft, nachdem die Anfrage samt ihrem DbContext weg ist.
            _queue.EnqueueAsync(async (provider, token) =>
            {
                var scoped = provider.GetRequiredService<TournamentHistoryService>();
                await scoped.FetchCardAsync(key, chessResultsId, snr, token);
                // Dieselbe Gelegenheit fuer die Bedenkzeit: sie gehoert dem Turnier, wird also
                // hoechstens EINMAL geholt, egal wie viele Konten das Turnier gespielt haben.
                await scoped.FetchTimeControlAsync(chessResultsId, token);
            });
        }
        return missing.Count;
    }

    /// <summary>
    /// Holt EINE Spielerkarte und schreibt ihre Werte in den Zwischenspeicher. Oeffentlich, weil
    /// der Hintergrund-Auftrag sie in einem eigenen Scope aufruft.
    /// </summary>
    public async Task FetchCardAsync(
        string playerKey, string chessResultsId, int snr, CancellationToken ct = default)
    {
        var result = await _db.PlayerTournamentResults
            .FirstOrDefaultAsync(r => r.PlayerKey == playerKey && r.ChessResultsId == chessResultsId, ct);
        // Schon geholt UND auf dem aktuellen Stand? Dann nichts zu tun — zwei Auftraege fuer dieselbe
        // Karte (zweiter Tab, Nachtlauf) holen sie so nur einmal. Dieselbe Regel wie beim Einreihen.
        if (result is null || !NeedsCard(result, DateOnly.FromDateTime(DateTime.UtcNow))) return;

        CrawlerPlayerCard? card;
        try
        {
            card = await FetchCardFromCrawlerAsync(chessResultsId, snr, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            // Der Vermerk bleibt LEER: ein Netzfehler ist keine Auskunft ueber das Turnier, und
            // beim naechsten Seitenaufruf soll es wieder eingereiht werden.
            _log.LogWarning(ex, "Spielerkarte {Id}/{Snr} nicht erreichbar", chessResultsId, snr);
            return;
        }

        // Auch ein LEERES Ergebnis wird vermerkt — sonst wird dieselbe Seite bei jedem Aufruf
        // erneut geholt. „Keine Werte" heisst hier: das Turnier wurde noch nicht gespielt.
        result.CardFetchedAt = DateTime.UtcNow;
        var complete = card is null || (card.GamesRule >= 2 && (card.Games != null || card.GamesPlayed is not > 0));
        if (card is { HasResult: true, GamesRule: >= 2, Games.Count: > 0 })
        {
            var (games, planned) = await WithDatesAsync(result, card.Games, ct);
            result.GamesJson = PlayerTournamentGame.ToJson(games);
            complete &= planned;
        }
        result.CardVersion = complete ? CurrentCardVersion : CardVersionOldGamesRule;
        result.UpdatedAt = DateTime.UtcNow;

        if (card is { HasResult: true })
        {
            // Die Partienzahl steht auch dann, wenn sonst nichts Neues kam — sie ist der Grund
            // fuer die Fassung 2.
            result.GamesPlayed = card.GamesPlayed ?? result.GamesPlayed;
            result.Points = card.Points;
            // Eine 0 (oder etwas ebenso Unmoegliches) heisst „nicht berechnet" — als Zahl
            // uebernommen waere sie eine Behauptung, die den Schnitt verdirbt.
            result.PerformanceRating = card.PerformanceRating >= MinPlausiblePerformance
                ? card.PerformanceRating
                : null;
            result.RatingChange = card.RatingChange;
            result.RatingInternational = card.RatingInternational;
            result.RatingNational = card.RatingNational;
            result.BirthYear = card.YearOfBirth is >= 1900 and <= 2100 ? card.YearOfBirth : null;
            // Der Platz der KARTE ist der genauere: die Trefferliste rundet bei Gleichstand.
            result.Rank = card.Rank ?? result.Rank;
        }
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>
    /// Die Partien der Karte mit dem Tag ihrer Runde: schon bekannt → Turnierverzeichnis (Rundenplan bzw. eintaegiges Turnier) →
    /// Rundenplan des Turniers beim Crawler. Wo der Tag niemanden braucht (Blitz, Schnellschach, Liga mit eigenen Rundendaten), wird
    /// nicht geholt. <c>Planned = false</c>: der Plan war nicht erreichbar, die Karte bleibt faellig.
    /// </summary>
    private async Task<(List<PlayerTournamentGame> Games, bool Planned)> WithDatesAsync(
        PlayerTournamentResult result, List<CrawlerCardGame> games, CancellationToken ct)
    {
        var id = result.ChessResultsId;
        var dates = PlayerTournamentGame.Parse(result.GamesJson).Where(g => g.Date != null)
            .GroupBy(g => g.Round).ToDictionary(g => g.Key, g => g.First().Date!.Value);
        List<PlayerTournamentGame> Dated() => games.Select(g => new PlayerTournamentGame(g.Round, g.OpponentName ?? string.Empty,
            g.Color, g.Result, dates.TryGetValue(g.Round, out var d) ? d : null)).ToList();
        bool Complete() => games.All(g => dates.ContainsKey(g.Round));

        if (Complete()) return (Dated(), true);
        if (await _db.TournamentTimeControls.AnyAsync(t => t.ChessResultsId == id
                && (t.Speed == TournamentSpeed.Blitz || t.Speed == TournamentSpeed.Rapid), ct)
            || (int.TryParse(id, out var tnr) && await _db.LeagueTournaments.AnyAsync(l => l.Tnr == tnr, ct)))
            return (Dated(), true);

        var entry = await _db.TournamentDirectoryEntries.AsNoTracking().Where(e => e.ChessResultsId == id)
            .Select(e => new { e.StartDate, e.EndDate, Rounds = e.RoundDates.Select(r => new { r.Number, r.Date }).ToList() }).FirstOrDefaultAsync(ct);
        foreach (var r in entry?.Rounds ?? []) dates.TryAdd(r.Number, r.Date);
        if (entry is { StartDate: { } day } && entry.EndDate == day) foreach (var g in games) dates.TryAdd(g.Round, day);
        if (Complete()) return (Dated(), true);
        try
        {
            foreach (var r in await _httpClientFactory.GetCrawlerJsonAsync<List<CrawlerPlanRound>>(
                         $"/api/tournament-search/rounds?id={Uri.EscapeDataString(id)}", ct) ?? [])
                dates[r.Round] = r.Date;
            return (Dated(), true);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _log.LogWarning(ex, "Rundenplan {Id} zur Spielerkarte nicht erreichbar", id);
            return (Dated(), false);
        }
    }

    internal sealed record CrawlerCardGame(int Round, string? OpponentName, string? Color, decimal? Result);

    private sealed record CrawlerPlanRound(int Round, DateOnly Date);

    // ----- Crawler ----------------------------------------------------------

    private async Task<List<CrawlerPlayerTournament>> FetchListAsync(
        PlayerIdentity identity, CancellationToken ct)
    {
        var path = $"/api/tournament-search/player-history?lastName={Uri.EscapeDataString(identity.LastName)}";
        if (identity.FirstName is not null) path += $"&firstName={Uri.EscapeDataString(identity.FirstName)}";

        return await _httpClientFactory.GetCrawlerJsonAsync<List<CrawlerPlayerTournament>>(path, ct) ?? [];
    }

    private async Task<CrawlerPlayerCard?> FetchCardFromCrawlerAsync(
        string chessResultsId, int snr, CancellationToken ct)
    {
        // 204: die Seite hat keinen Player-info-Block (falsche Startnummer). Kein Fehler, aber
        // auch nichts zu speichern.
        return await _httpClientFactory.GetCrawlerJsonAsync<CrawlerPlayerCard>(
            $"/api/tournament-search/player-card?id={Uri.EscapeDataString(chessResultsId)}&snr={snr}", ct,
            absentOn: System.Net.HttpStatusCode.NoContent, emptyAsAbsent: true);
    }

    private async Task<CrawlerTournamentInfo?> FetchTournamentInfoFromCrawlerAsync(
        string chessResultsId, CancellationToken ct)
    {
        return await _httpClientFactory.GetCrawlerJsonAsync<CrawlerTournamentInfo>(
            $"/api/tournament-search/tournament-info?id={Uri.EscapeDataString(chessResultsId)}", ct,
            emptyAsAbsent: true);
    }

    internal sealed record CrawlerTournamentInfo(
        string TournamentId, string? Name, string? DateText, string? Location, string? TimeControl,
        string? TimeControlKind, int? TotalRounds);

    internal sealed record CrawlerPlayerTournament(
        string TournamentId, string TournamentName, string? EndDate, int? Snr,
        string? PlayerName, string? IdentNumber, string? FideId, string? Club, string? Federation,
        int? Rank, int? Rounds, int? PlayerCount);

    internal sealed record CrawlerPlayerCard(
        decimal? Points, int? Rank, int? PerformanceRating, decimal? RatingChange,
        int? RatingInternational, int? GamesPlayed, bool HasResult,
        int? RatingNational = null, int? YearOfBirth = null, int GamesRule = 1, List<CrawlerCardGame>? Games = null);

    private static DateOnly? ParseDate(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        string[] formats = ["yyyy/MM/dd", "yyyy-MM-dd", "dd.MM.yyyy"];
        return DateOnly.TryParseExact(text.Trim(), formats, CultureInfo.InvariantCulture,
            DateTimeStyles.None, out var date) ? date : null;
    }
}
