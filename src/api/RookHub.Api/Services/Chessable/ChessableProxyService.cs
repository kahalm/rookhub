using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using RookHub.Api.DTOs;
using RookHub.Api.DTOs.Chessable;

namespace RookHub.Api.Services.Chessable;

/// <summary>
/// Fehler aus dem piratechess-Backend. <see cref="Status"/> ist der Original-
/// Statuscode, <see cref="Message"/> die vom Backend gelieferte Fehlermeldung
/// (oder eine generische, falls keine geliefert wurde).
/// </summary>
public class ChessableProxyException : Exception
{
    /// <summary>Meldung, wenn piratechess nichts Lesbares liefert oder gar nicht erreichbar ist.</summary>
    public const string UnreachableMessage = "Chessable-Dienst nicht erreichbar (bitte später erneut versuchen).";

    public HttpStatusCode Status { get; }
    public ChessableProxyException(HttpStatusCode status, string message) : base(message)
    {
        Status = status;
    }
}

/// <summary>
/// Typed HttpClient zur piratechess-API. Reicht den User-Bearer pro Request
/// durch (stateless aus piratechess-Sicht). Authentifiziert sich mit dem
/// <c>X-Service-Key</c>-Header (siehe <c>Chessable:ServiceKey</c>).
/// </summary>
public class ChessableProxyService : ICachedLineSource
{
    private readonly HttpClient _httpClient;
    private readonly ILogger<ChessableProxyService> _logger;
    private static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web);

    // logger optional, damit bestehende Test-Konstruktionen ohne Änderung kompilieren.
    public ChessableProxyService(HttpClient httpClient, ILogger<ChessableProxyService>? logger = null)
    {
        _httpClient = httpClient;
        _logger = logger ?? Microsoft.Extensions.Logging.Abstractions.NullLogger<ChessableProxyService>.Instance;
    }

    public async Task<ChessableTestResultDto> TestAsync(string bearer, CancellationToken ct = default)
    {
        var response = await _httpClient.PostAsJsonAsync("/api/chessable/direct/test", new { Bearer = bearer }, ct);
        await EnsureSuccessOrThrowAsync(response, ct);
        return (await response.Content.ReadFromJsonAsync<ChessableTestResultDto>(JsonOpts, ct))!;
    }

    public async Task<List<ChessableCourseDto>> GetCoursesAsync(string bearer, CancellationToken ct = default)
    {
        var response = await _httpClient.PostAsJsonAsync("/api/chessable/direct/courses", new { Bearer = bearer }, ct);
        await EnsureSuccessOrThrowAsync(response, ct);
        return (await response.Content.ReadFromJsonAsync<List<ChessableCourseDto>>(JsonOpts, ct)) ?? new();
    }

    /// <summary>
    /// Fetch-freier Parse: schickt bereits (vom Browser über die RepCheck-Extension) erfasstes rohes
    /// Chessable-JSON — je Kapitel die getList-Antwort + geordnete getGame-Antworten — an piratechess und
    /// bekommt dasselbe PGN wie beim Kurs-Abruf-Job (<see cref="StartCourseFetchAsync"/>) zurück, OHNE dass
    /// piratechess Chessable kontaktiert (kein Bearer/VPN). Für den Browser-Import („Über meinen Browser holen").
    /// <paramref name="mode"/> wie beim Kurs-Abruf-Job ("None"=Repertoire, "FirstKeyMove"=Buch).
    /// </summary>
    /// <param name="courseJson">Echte getCourse-Antwort — nur zusammen mit <paramref name="complete"/> relevant.</param>
    /// <param name="complete">Die Extension hat den Kurs vollständig geholt → piratechess darf ihn als Ganzes cachen.</param>
    public async Task<ChessableCourseDataDto> ParseCourseAsync(
        string bid, string mode, IEnumerable<ChessableIngestChapter> chapters,
        string? courseJson = null, bool complete = false, CancellationToken ct = default)
    {
        var payload = new
        {
            Bid = bid,
            Mode = mode,
            Chapters = chapters.Select(c => new { c.ChapterJson, c.Lines, c.LineOids }).ToList(),
            CourseJson = courseJson,
            Complete = complete,
        };
        var response = await _httpClient.PostAsJsonAsync("/api/chessable/direct/course/parse", payload, ct);
        await EnsureSuccessOrThrowAsync(response, ct);
        return (await response.Content.ReadFromJsonAsync<ChessableCourseDataDto>(JsonOpts, ct))!;
    }

    /// <summary>Taugt <paramref name="bid"/> als Kurs-Id für den Linien-Cache (dieselbe Form, die piratechess
    /// verlangt)? Eine frei eingetragene Kurs-Id eines Repertoires (<c>ChessableCourseId</c>) kann alles sein — dafür
    /// kennt der Cache ohnehin keine Linie, also gar nicht erst fragen.</summary>
    internal static bool IsCourseBid(string? bid) => ChessableIds.IsValidBid(bid);

    /// <summary>
    /// „Wahrheit" je oid für die Repertoire-Bereinigung: das PGN, das piratechess aus dem geteilten Linien-Cache für
    /// genau diese Linie erzeugt (Vorgabe: Repertoire-Modus "None", siehe <paramref name="mode"/>). Geht über den fetch-freien Parse — ohne mitgeschickte Inhalte
    /// schreibt der nichts in den Cache. Nicht gecachte oids fehlen im Ergebnis. Verbindungsfehler WERFEN, damit der
    /// Aufrufer es später erneut versucht, statt „nicht gecacht" anzunehmen.
    /// </summary>
    /// <param name="bid">Der Kurs, zu dem die Linien gehören. piratechess füllt nur Linien, die unter genau diesem
    /// Kurs (oder als Altbestand ohne Kurs) im Cache liegen — früher stand hier ein fester Platzhalter „1", der
    /// danach nur noch den Altbestand bekam. Keine gültige Kurs-Id → leeres Ergebnis ohne Anfrage.</param>
    /// <param name="mode">Trainings-Modus des erzeugten PGN: <c>"None"</c> (Repertoire-Stil, ohne
    /// Marker) ist die Vorgabe; <c>"FirstKeyMove"</c> setzt ein <c>[%tqu]</c> am ersten Schlüsselzug der
    /// Solverfarbe — daran liest <see cref="ChessableTrainingStart"/> die Farbe einer Linie ab.</param>
    public async Task<Dictionary<string, string>> GetCachedLinePgnsAsync(string bid, IEnumerable<string> oids,
        string mode = "None", CancellationToken ct = default)
    {
        var list = oids
            // Kanonisch (ohne fuehrende Nullen): sonst ging „00123" als ungueltige JSON-Zahl in die Anfrage (A3-013).
            .Select(ChessableIds.CanonicalOid)
            .OfType<string>()
            .Distinct(StringComparer.Ordinal)
            .ToList();
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        if (list.Count == 0 || !IsCourseBid(bid)) return result;
        var entries = string.Join(",", list.Select(o => "{\"id\":" + o + ",\"name\":\"x\"}"));
        var chapter = new ChessableIngestChapter("{\"list\":{\"name\":\"x\",\"title\":\"x\",\"data\":[" + entries + "]}}",
            list.Select(_ => (string)null!).ToList(), list);
        var parsed = await ParseCourseAsync(bid, mode, new[] { chapter }, ct: ct);
        foreach (var block in System.Text.RegularExpressions.Regex.Split(parsed.Pgn ?? string.Empty, @"(?=\[Event )"))
        {
            var m = System.Text.RegularExpressions.Regex.Match(block, "\\[ChessableOid \"([^\"]+)\"\\]");
            if (m.Success) result[m.Groups[1].Value] = block.Trim();
        }
        return result;
    }

    /// <summary>Startet den tiefen Kurs-Abruf asynchron und liefert die JobId für das Polling.</summary>
    public async Task<ChessableCourseStartDto> StartCourseFetchAsync(string bearer, string bid, string mode, CancellationToken ct = default)
    {
        var response = await _httpClient.PostAsJsonAsync(
            "/api/chessable/direct/course/start", new { Bearer = bearer, Bid = bid, Mode = mode }, ct);
        await EnsureSuccessOrThrowAsync(response, ct);
        return (await response.Content.ReadFromJsonAsync<ChessableCourseStartDto>(JsonOpts, ct))!;
    }

    /// <summary>Pollt den Fortschritt eines Kurs-Abruf-Jobs. <c>null</c> = Job unbekannt/weg (piratechess-Neustart).</summary>
    public async Task<ChessableCourseProgressDto?> GetCourseProgressAsync(string jobId, CancellationToken ct = default)
    {
        var response = await _httpClient.GetAsync($"/api/chessable/direct/course/{jobId}", ct);
        if (response.StatusCode == HttpStatusCode.NotFound) return null;
        await EnsureSuccessOrThrowAsync(response, ct);
        return await response.Content.ReadFromJsonAsync<ChessableCourseProgressDto>(JsonOpts, ct);
    }

    /// <summary>Höchstwartezeit eines Abbruch-Aufrufs. Der Client hat für den tiefen Abruf 15 min Timeout; ein
    /// hängender piratechess soll aber weder den Abbruch-Klick noch die Poll-Schleife so lange aufhalten.</summary>
    internal TimeSpan CancelTimeout { get; set; } = TimeSpan.FromSeconds(5);

    /// <summary>
    /// Bricht einen Kurs-Abruf-Job bei piratechess ab (<c>DELETE /api/chessable/direct/course/{jobId}</c>, Codereview
    /// S2-008). Ohne diese Nachricht holte piratechess einen in rookhub abgebrochenen, pausierten oder stillstehenden
    /// Kurs trotzdem ganz weiter über die VPN-IP. Best effort, wirft nur bei Abbruch durch den Aufrufer: 404 = Job
    /// unbekannt (schon abgeholt, abgelaufen, piratechess neu gestartet), 405 = älterer piratechess ohne den
    /// Endpunkt — beides still; andere Fehler werden nur geloggt. <c>true</c> = piratechess hat den Job abgebrochen
    /// und freigegeben, ein späteres Pollen der JobId liefert 404 (dann startet der Import einen neuen Job).
    /// </summary>
    public async Task<bool> CancelCourseJobAsync(string jobId, CancellationToken ct = default)
    {
        if (string.IsNullOrEmpty(jobId)) return false;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(CancelTimeout);
        try
        {
            using var response = await _httpClient.DeleteAsync(
                $"/api/chessable/direct/course/{Uri.EscapeDataString(jobId)}", timeout.Token);
            if (response.IsSuccessStatusCode) return true;
            if (response.StatusCode == HttpStatusCode.NotFound)
                _logger.LogDebug("Chessable-Proxy: Kurs-Job {JobId} beim Abbruch unbekannt (schon abgeholt oder abgelaufen)", jobId);
            else if (response.StatusCode == HttpStatusCode.MethodNotAllowed)
                _logger.LogInformation("Chessable-Proxy: piratechess kennt den Abbruch von Kurs-Jobs noch nicht (älterer Stand) — Job {JobId} läuft weiter", jobId);
            else
                _logger.LogWarning("Chessable-Proxy: Abbruch von Kurs-Job {JobId} fehlgeschlagen: HTTP {Status}", jobId, (int)response.StatusCode);
            return false;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Chessable-Proxy: Abbruch von Kurs-Job {JobId} fehlgeschlagen", jobId);
            return false;
        }
    }

    /// <summary>Leichte Vorab-Schätzung: Gesamt-Linienzahl eines Kurses (für die „~N Linien · ~M min"-
    /// Anzeige in der Admin-Kursliste). Gecacht → ohne Chessable-Abruf; sonst EIN getCourse-Call.</summary>
    public async Task<ChessableCourseInfoDto?> GetCourseInfoAsync(string bearer, string bid, CancellationToken ct = default)
    {
        var response = await _httpClient.PostAsJsonAsync(
            "/api/chessable/direct/course/info", new { Bearer = bearer, Bid = bid }, ct);
        await EnsureSuccessOrThrowAsync(response, ct);
        return await response.Content.ReadFromJsonAsync<ChessableCourseInfoDto>(JsonOpts, ct);
    }

    /// <summary>True, wenn piratechess die Rohdaten des Kurses schon gecacht hat (Import braucht
    /// dann keinen Chessable-Abruf). Fehler/unerreichbar → false (dann normal über die Queue).</summary>
    public async Task<bool> IsCourseCachedAsync(string bid, CancellationToken ct = default)
    {
        try
        {
            var dto = await _httpClient.GetFromJsonAsync<CachedDto>($"/api/chessable/direct/course/{Uri.EscapeDataString(bid)}/cached", JsonOpts, ct);
            return dto?.Cached ?? false;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;   // Shutdown/Timeout des Aufrufers nicht als „nicht gecacht" maskieren
        }
        catch (Exception ex)
        {
            // Bewusst weich (false = normaler Download-Queue-Weg), aber SICHTBAR: ein down/
            // fehlkonfigurierter piratechess ließ sonst still ALLE Kurse ungecacht erscheinen —
            // die Fast-Lane starb undiagnostizierbar, ohne eine einzige Log-Zeile.
            _logger.LogWarning(ex, "Chessable-Proxy: Cache-Check für bid {Bid} fehlgeschlagen — als ungecacht behandelt.", bid);
            return false;
        }
    }

    /// <summary>
    /// Video-Angaben eines gecachten Kurses (nur aus dem piratechess-Cache, nie ein Chessable-Abruf). Weich: unbekannt, zu alte
    /// piratechess-Fassung (404), Fehler oder länger als 20 s → <c>null</c>. Der Cache ist geteilt — wer die Nummern sehen darf,
    /// prüft <see cref="UserVideos.UserCourseVideoCacheService"/>. Nummern werden nicht geloggt.
    /// </summary>
    public async Task<ChessableCourseVideosDto?> GetCourseVideosAsync(string bid, CancellationToken ct = default)
    {
        if (!IsCourseBid(bid)) return null;
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TimeSpan.FromSeconds(20));
        try
        {
            using var response = await _httpClient.GetAsync($"/api/chessable/direct/course/{Uri.EscapeDataString(bid)}/videos", limit.Token);
            if (response.StatusCode == HttpStatusCode.NotFound) return null;
            response.EnsureSuccessStatusCode();
            var dto = await response.Content.ReadFromJsonAsync<ChessableCourseVideosDto>(JsonOpts, limit.Token);
            return dto is { Found: true } ? dto : null;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Chessable-Proxy: Video-Angaben für bid {Bid} nicht lesbar.", bid);
            return null;
        }
    }

    /// <summary>Welche der oids liegen im geteilten Linien-Cache von piratechess (nur Existenz), und zwar so, dass
    /// piratechess einen Import von <paramref name="bid"/> damit füllt (Linien dieses Kurses oder Altbestand ohne
    /// Kurs). Weich wie der Kurs-Cache-Check: Fehler/unerreichbar → leere Menge (dann holt die Extension alle Linien
    /// selbst), aber SICHTBAR geloggt. Keine gültige Kurs-Id → leere Menge ohne Anfrage.</summary>
    public async Task<HashSet<string>> GetCachedLineOidsAsync(string bid, IReadOnlyCollection<string> oids, CancellationToken ct = default)
    {
        if (oids.Count == 0 || !IsCourseBid(bid)) return new HashSet<string>();
        try
        {
            var response = await _httpClient.PostAsJsonAsync("/api/chessable/direct/lines/cached", new { Oids = oids, Bid = bid }, ct);
            response.EnsureSuccessStatusCode();
            var dto = await response.Content.ReadFromJsonAsync<CachedLinesDto>(JsonOpts, ct);
            return new HashSet<string>(dto?.Oids ?? new List<string>());
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Chessable-Proxy: Linien-Cache-Abfrage für {Count} oids fehlgeschlagen — alle Linien werden geholt.", oids.Count);
            return new HashSet<string>();
        }
    }

    private sealed record CachedLinesDto(List<string>? Oids);

    /// <summary>Alle gecachten Kurs-Bids auf einmal (für die Kurslisten-Anreicherung mit „gecacht"-Flag).
    /// Fehler/unerreichbar → leeres Set (dann eben keine Flags, kein harter Fehler).</summary>
    public async Task<HashSet<string>> GetCachedBidsAsync(CancellationToken ct = default)
    {
        try
        {
            var dto = await _httpClient.GetFromJsonAsync<CachedBidsDto>("/api/chessable/direct/courses/cached", JsonOpts, ct);
            return dto?.Bids is { Count: > 0 } ? new HashSet<string>(dto.Bids) : new HashSet<string>();
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Chessable-Proxy: Batch-Cache-Abruf fehlgeschlagen — behandle alle Kurse als ungecacht.");
            return new HashSet<string>();
        }
    }

    /// <summary>Wie <see cref="GetCachedBidsAsync"/>, aber eine Störung wirft (Fülllauf: „nichts da“ und „nicht erreichbar“ trennen).</summary>
    internal async Task<List<string>> ListCachedCoursesAsync(CancellationToken ct)
    {
        var dto = await _httpClient.GetFromJsonAsync<CachedBidsDto>("/api/chessable/direct/courses/cached", JsonOpts, ct);
        return (dto?.Bids ?? []).Where(IsCourseBid).Distinct(StringComparer.Ordinal).ToList();
    }

    /// <summary>
    /// Wie <see cref="GetCourseVideosAsync"/> (nur Cache, nie ein Chessable-Abruf), aber für den Fülllauf: bis 5 min je Kurs (die größten
    /// Einträge haben über 100 MB), eine Störung wirft; <c>null</c> = nicht im Cache oder dort nicht lesbar.
    /// </summary>
    internal async Task<ChessableCourseVideosDto?> ReadCourseVideosAsync(string bid, CancellationToken ct)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(TimeSpan.FromMinutes(5));
        var dto = await _httpClient.GetFromJsonAsync<ChessableCourseVideosDto>(
            $"/api/chessable/direct/course/{Uri.EscapeDataString(bid)}/videos", JsonOpts, limit.Token);
        return dto is { Found: true } ? dto : null;
    }

    private record CachedDto(bool Cached);
    private record CachedBidsDto(List<string> Bids);

    private async Task EnsureSuccessOrThrowAsync(HttpResponseMessage response, CancellationToken ct)
    {
        if (response.IsSuccessStatusCode) return;

        var body = await response.Content.ReadAsStringAsync(ct);
        // piratechess gibt { "message": "..." } zurueck — herausziehen falls vorhanden.
        string? message = null;
        try
        {
            using var doc = JsonDocument.Parse(body);
            if (doc.RootElement.TryGetProperty("message", out var msg) && msg.ValueKind == JsonValueKind.String)
                message = msg.GetString();
        }
        catch (JsonException) { /* nicht JSON — siehe unten */ }

        // Ohne erkennbare Proxy-Meldung NICHT den Roh-Body durchreichen: die Controller geben
        // `ex.Message` unverändert an den Browser, und bei einer Störung ist das die HTML-Fehlerseite
        // von nginx/Kestrel — inklusive Server-Version und Hostnamen, in Dev auch mal ein Stacktrace.
        // Der Crawler-Pfad macht es über seinen Exception-Filter genauso. Der Roh-Body bleibt im Log.
        if (string.IsNullOrWhiteSpace(message))
        {
            _logger?.LogWarning("Chessable-Proxy antwortete {Status}; Body (gekürzt): {Body}",
                (int)response.StatusCode, body.Length > 500 ? body[..500] : body);
            message = ChessableProxyException.UnreachableMessage;
        }

        throw new ChessableProxyException(response.StatusCode, message);
    }
}
