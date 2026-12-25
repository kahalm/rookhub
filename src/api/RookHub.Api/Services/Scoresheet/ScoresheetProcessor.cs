using System.Text.Json;
using System.Text.Json.Serialization;
using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Social;
using RookHub.Api.DTOs.Scoresheet;
using RookHub.Api.DTOs.League;
using static RookHub.Api.Services.Scoresheet.ScoresheetScanRows;

namespace RookHub.Api.Services.Scoresheet;

/// <summary>
/// Pipeline der Einlesung (Zerlegung Z6 aus <see cref="ScoresheetScanService"/>): Schlange des Workers, Lesen durch das
/// Modell (samt Drehen und Nachlesen), Übernahme einer Lesung von außen, Engine-Prüfung, Partie anlegen, Scheitern, Glocke.
/// </summary>
internal sealed class ScoresheetProcessor
{
    private readonly AppDbContext _db;
    private readonly IScoresheetVisionClient _vision;
    private readonly SavedGameService _games;
    private readonly NotificationService _notifications;
    private readonly ILogger<ScoresheetScanService> _logger;
    private readonly ScoresheetBudget _budget;
    private readonly ScoresheetReader _reader;
    private readonly IScoresheetEngine? _engine;
    private readonly ScoresheetReadMode _startMode;
    private readonly ScoresheetQuota _quota;
    private readonly string? _leagueHubBaseUrl;

    /// <param name="leagueHubBaseUrl"><c>App:LeagueHubBaseUrl</c> — Ziel der Glocke „Formular wartet auf Übernahme";
    /// ohne kommt die Glocke ohne Link.</param>
    internal ScoresheetProcessor(AppDbContext db, IScoresheetVisionClient vision, SavedGameService games,
        NotificationService notifications, ILogger<ScoresheetScanService> logger, ScoresheetBudget budget,
        ScoresheetReader reader, IScoresheetEngine? engine, ScoresheetReadMode startMode, ScoresheetQuota quota,
        string? leagueHubBaseUrl = null)
    {
        _leagueHubBaseUrl = string.IsNullOrWhiteSpace(leagueHubBaseUrl) ? null : leagueHubBaseUrl.Trim().TrimEnd('/');
        _db = db;
        _vision = vision;
        _games = games;
        _notifications = notifications;
        _logger = logger;
        _budget = budget;
        _reader = reader;
        _engine = engine;
        _startMode = startMode;
        _quota = quota;
    }

    /// <summary>Wartende Einlesungen für den Leser von außen (<see cref="External"/>), älteste zuerst — ohne Fotos.</summary>
    public async Task<List<ExternalPendingScanDto>> PendingForExternalAsync(CancellationToken ct = default)
    {
        var list = await _db.ScoresheetScans.AsNoTracking()
            .Where(s => s.Status == ScoresheetScanStatus.Pending && s.FileName != DiscardedMark)   // „Photo.Length" übersetzt MariaDB nicht
            .OrderBy(s => s.CreatedAt)
            .Select(s => new ExternalPendingScanDto
            {
                Id = s.Id, Purpose = s.Purpose ?? "own", UserId = s.UserId, Anonymous = s.UserId == null,
                PageCount = s.PageCount, NotationLanguage = s.NotationLanguage, OwnerSide = s.OwnerSide, CreatedAt = s.CreatedAt,
                ViewCount = s.Views.Count,
            }).ToListAsync(ct);
        if (list.Count == 0) return list;
        var ids = list.Select(x => x.Id).ToList();
        var counts = await _db.ScoresheetScanViews.AsNoTracking().Where(v => ids.Contains(v.ScoresheetScanId))
            .GroupBy(v => new { v.ScoresheetScanId, v.Page })
            .Select(g => new { g.Key.ScoresheetScanId, g.Key.Page, Count = g.Count() }).ToListAsync(ct);
        foreach (var x in list)
            x.ViewsPerPage = Enumerable.Range(1, Math.Max(1, x.PageCount))
                .Select(p => counts.FirstOrDefault(c => c.ScoresheetScanId == x.Id && c.Page == p)?.Count ?? 0).ToList();
        return list;
    }

    /// <summary>Foto einer Seite (ab 1) einer Einlesung — für den Leser von außen; <paramref name="view"/> ab 1 = ein weiteres
    /// Foto derselben Seite (0.736.0).</summary>
    public async Task<(byte[] Data, string ContentType)?> PhotoForExternalAsync(int scanId, int page, CancellationToken ct = default,
        int view = 0)
    {
        if (view > 0) return await ViewPhotoAsync(_db, scanId, page, view, ct);
        if (page <= 1)
            return await _db.ScoresheetScans.AsNoTracking().Where(s => s.Id == scanId)
                .Select(s => new { s.Photo, s.ContentType }).FirstOrDefaultAsync(ct) is { Photo.Length: > 0 } p ? (p.Photo, p.ContentType) : null;
        return await _db.ScoresheetScanPages.AsNoTracking().Where(x => x.ScoresheetScanId == scanId && x.Page == page)
            .Select(x => new { x.Photo, x.ContentType }).FirstOrDefaultAsync(ct) is { } q ? (q.Photo, q.ContentType) : null;
    }

    /// <summary>
    /// Die Lesung einer WARTENDEN Einlesung von außen übernehmen (<see cref="External"/>): <paramref name="transcriptionJson"/>
    /// in der Form der Modell-Antwort, Kästen in Pixeln des aufrechten, auf <see cref="ScoresheetScanService.ModelEdge"/> verkleinerten Fotos.
    /// Danach genau der Weg wie nach dem Lesen durch das Modell (<see cref="FinishAsync"/>). Reasons: <c>notFound</c>,
    /// <c>notPending</c>, <c>invalidTranscription</c>.
    /// </summary>
    public async Task<(ScoresheetScanDto? Scan, string? Reason)> ProcessReadingAsync(int scanId, string transcriptionJson,
        CancellationToken ct = default)
    {
        var scan = await _db.ScoresheetScans.FirstOrDefaultAsync(s => s.Id == scanId, ct);
        if (scan == null) return (null, "notFound");
        if (scan.Status is not (ScoresheetScanStatus.Pending or ScoresheetScanStatus.Running)) return (null, "notPending");
        if (scan.ExternalReadingJson != null) return (ToDto(scan), "accepted");
        var reason = await ApplyReadingAsync(scan, transcriptionJson, ct, countAttempt: true);
        return reason == null ? (ToDto(scan), null) : (null, reason);
    }

    /// <summary>
    /// Die Lesung von außen ANNEHMEN (1.051.4, Vorfall 2026-11-29, Einlesung 145): prüfen, ob sie sich lesen lässt, an der
    /// Einlesung ablegen (<see cref="ScoresheetScan.ExternalReadingJson"/>, Status <c>running</c>) und zurück — Auflösen,
    /// Engine-Prüfung und Partie macht der <see cref="ScoresheetScanWorker"/> danach (<see cref="FinishAcceptedReadingAsync"/>).
    /// Vorher lief das alles im Aufruf: bei 102 Halbzügen und ausgelasteter Maschine 77–93 s, der Proxy gab nach 60 s mit 504
    /// auf, der abgebrochene Aufruf verwarf die Arbeit. Reasons wie <see cref="ProcessReadingAsync"/>, dazu <c>accepted</c> =
    /// diese Einlesung hat schon eine angenommene Lesung (die erste gilt; der Aufrufer bekommt die Einlesung wie beim ersten Mal).
    /// </summary>
    public async Task<(ScoresheetScanDto? Scan, string? Reason)> AcceptReadingAsync(int scanId, string transcriptionJson,
        CancellationToken ct = default)
    {
        var scan = await _db.ScoresheetScans.FirstOrDefaultAsync(s => s.Id == scanId, ct);
        if (scan == null) return (null, "notFound");
        if (scan.Status is not (ScoresheetScanStatus.Pending or ScoresheetScanStatus.Running)) return (null, "notPending");
        if (scan.ExternalReadingJson != null) return (ToDto(scan), "accepted");
        if (ScoresheetTranscription.Parse(transcriptionJson) == null) return (null, "invalidTranscription");
        scan.ExternalReadingJson = transcriptionJson;
        scan.Status = ScoresheetScanStatus.Running;
        scan.StartedAt ??= DateTime.UtcNow;
        scan.Model = ScoresheetScanService.ManualModel;
        scan.Error = null;
        // Ab hier NICHT mehr am Aufruf hängen: ist die Lesung geprüft, wird sie auch gespeichert, wenn der Aufrufer just aufgibt.
        await _db.SaveChangesAsync(CancellationToken.None);
        _logger.LogInformation("Formular-Einlesung {ScanId}: Lesung von außen angenommen ({Moves} Einträge)", scan.Id,
            ScoresheetTranscription.Parse(transcriptionJson)!.Moves.Count);
        return (ToDto(scan), null);
    }

    /// <summary>Die älteste angenommene Lesung von außen übernehmen (<see cref="AcceptReadingAsync"/>): zählt den Versuch und gibt
    /// die Einlesung zurück; <c>null</c> = nichts da. Nach <see cref="ScoresheetScanService.MaxAttempts"/> Versuchen (jeder
    /// mittendrin gestorben) scheitert sie — die Lesung bleibt als <see cref="ScoresheetScan.TranscriptionJson"/> an der Zeile.</summary>
    public async Task<int?> ClaimAcceptedReadingAsync(CancellationToken ct)
    {
        while (true)
        {
            var scan = await _db.ScoresheetScans
                .Where(s => s.Status == ScoresheetScanStatus.Running && s.ExternalReadingJson != null)
                .OrderBy(s => s.StartedAt).ThenBy(s => s.Id)
                .FirstOrDefaultAsync(ct);
            if (scan == null) return null;
            if (scan.Attempts >= ScoresheetScanService.MaxAttempts)
            {
                scan.TranscriptionJson = scan.ExternalReadingJson;
                scan.ExternalReadingJson = null;
                await FailAsync(scan, ScoresheetScanService.ProcessingFailed, ct);
                continue;
            }
            scan.Attempts++;
            await _db.SaveChangesAsync(ct);
            return scan.Id;
        }
    }

    /// <summary>Eine angenommene Lesung zu Ende verarbeiten — derselbe Weg wie früher im Aufruf (Drehen, Auflösen, Engine-Prüfung,
    /// Liga-Einlesung fertig bzw. Partie + Glocke). Ist sie nicht (mehr) da, passiert nichts.</summary>
    public async Task FinishAcceptedReadingAsync(int scanId, CancellationToken ct)
    {
        var scan = await _db.ScoresheetScans.FirstOrDefaultAsync(s => s.Id == scanId, ct);
        if (scan is not { Status: ScoresheetScanStatus.Running, ExternalReadingJson: { } json }) return;
        if (await ApplyReadingAsync(scan, json, ct) is { } reason)
        {
            // Beim Annehmen ging sie auf; kommt jetzt doch nichts heraus, scheitert die Einlesung mit der Lesung an der Zeile.
            scan.ExternalReadingJson = null;
            await FailAsync(scan, reason == "invalidTranscription" ? ScoresheetScanService.ProcessingFailed : reason, ct, json);
        }
    }

    /// <summary>Der Kern der Übernahme: <c>null</c> = abgeschlossen (fertig ODER mit Grund gescheitert, beides gespeichert),
    /// sonst <c>invalidTranscription</c> (nichts geändert).</summary>
    /// <param name="countAttempt">Im Aufruf (<see cref="ProcessReadingAsync"/>) zählt der Versuch hier; im Worker schon beim
    /// Übernehmen (<see cref="ClaimAcceptedReadingAsync"/>).</param>
    private async Task<string?> ApplyReadingAsync(ScoresheetScan scan, string transcriptionJson, CancellationToken ct,
        bool countAttempt = false)
    {
        var photos = await PhotosAsync(scan, ct);
        var sizes = photos.Select(p => ScoresheetImage.Prepare(p, ScoresheetScanService.ModelEdge) is { } j ? ScoresheetImage.Size(j) : null).ToList();
        var json = ScoresheetTranscription.WithImageSize(transcriptionJson,
            sizes.All(x => x != null) ? sizes.Select(x => x!.Value).ToList() : new List<(int Width, int Height)>());
        var t = ScoresheetTranscription.Parse(json);
        if (t == null) return "invalidTranscription";
        if (countAttempt) scan.Attempts++;

        // Quer fotografiert (gemeldet 2026-11-09 an LeagueHub-Formular 110): die Server-Lesung dreht das Foto selbst
        // (ProcessAsync), die Lesung von außen bisher nicht — die Korrekturseite zeigte das Blatt quer. Dieselbe Erkennung
        // aus den Kästen; die Kästen werden mitgedreht, damit die Ausschnitte je Zug passen.
        if (sizes.All(x => x != null) && sizes.Count == photos.Count)
        {
            var turns = Enumerable.Range(1, photos.Count).Select(p => ScoresheetOrientation.Detect(t, p)).ToList();
            var upright = photos.Select((p, i) => turns[i] == 0 ? p : ScoresheetImage.Rotate(p, turns[i])).ToList();
            if (turns.Any(d => d != 0) && upright.All(p => p != null)
                && ScoresheetTranscription.RotateBoxes(transcriptionJson, turns, sizes.Select(x => x!.Value).ToList()) is { } turned)
            {
                var turnedSizes = sizes.Select((x, i) => turns[i] is 90 or 270 ? (x!.Value.Height, x.Value.Width) : x!.Value).ToList();
                if (ScoresheetTranscription.Parse(ScoresheetTranscription.WithImageSize(turned, turnedSizes)) is { } tt)
                {
                    _logger.LogInformation("Formular-Einlesung {ScanId}: Foto der Lesung von außen gedreht ({Turns}°)",
                        scan.Id, string.Join("/", turns));
                    json = ScoresheetTranscription.WithImageSize(turned, turnedSizes);
                    t = tt;
                    if (turns[0] != 0) { scan.Photo = upright[0]!; scan.ContentType = "image/jpeg"; }
                    if (photos.Count > 1)
                    {
                        var pages = await _db.ScoresheetScanPages.Where(p => p.ScoresheetScanId == scan.Id)
                            .OrderBy(p => p.Page).ToListAsync(ct);
                        for (var i = 0; i < pages.Count && i + 1 < upright.Count; i++)
                            if (turns[i + 1] != 0) { pages[i].Photo = upright[i + 1]!; pages[i].ContentType = "image/jpeg"; }
                    }
                }
            }
        }

        scan.Status = ScoresheetScanStatus.Running;
        scan.StartedAt ??= DateTime.UtcNow;
        scan.Model = ScoresheetScanService.ManualModel;
        scan.Rounds = 1;
        // Abgeschlossen wird gleich (fertig oder gescheitert) — die angenommene Lesung steht danach als TranscriptionJson da.
        scan.ExternalReadingJson = null;
        if (t.Moves.Count == 0) { await FailAsync(scan, "noMoves", ct, json); return null; }
        var language = ScoresheetReader.EffectiveLanguage(scan.NotationLanguage, t.NotationLanguage);
        var clock = System.Diagnostics.Stopwatch.StartNew();
        var r = ScoresheetResolver.Resolve(t.Scanned(), new ScoresheetResolver.Options(ScoresheetNotation.Find(language)));
        var resolveMs = clock.ElapsedMilliseconds;
        await FinishAsync(scan, new ScoresheetReader.ReadOutcome(t, r, json, language, 1, null), ct);
        _logger.LogInformation("Formular-Einlesung {ScanId}: Lesung von außen übernommen (Auflösen {ResolveMs} ms, gesamt {TotalMs} ms)",
            scan.Id, resolveMs, clock.ElapsedMilliseconds);
        return null;
    }

    /// <summary>Der Leser von außen fängt an (0.721.2, Wunsch 2026-10-08: „erst wartet, dann reading"): wartend → läuft, damit
    /// die Seite „wird gelesen" statt „wartet" zeigt. Gründe: <c>notFound</c>, <c>notPending</c>.</summary>
    public async Task<string?> StartExternalAsync(int scanId, CancellationToken ct = default)
    {
        var scan = await _db.ScoresheetScans.FirstOrDefaultAsync(s => s.Id == scanId, ct);
        if (scan == null) return "notFound";
        if (scan.Status == ScoresheetScanStatus.Running) return null;
        if (scan.Status != ScoresheetScanStatus.Pending) return "notPending";
        scan.Status = ScoresheetScanStatus.Running;
        scan.StartedAt = DateTime.UtcNow;
        scan.Model = ScoresheetScanService.ManualModel;
        await _db.SaveChangesAsync(ct);
        return null;
    }

    /// <summary>Eine wartende Einlesung von außen als gescheitert abschließen (Foto unbrauchbar, keine Partie darauf,
    /// verdächtiger Inhalt) — mit Glocke wie ein gescheitertes Lesen. Erlaubte Gründe: <c>unreadable</c>, <c>noMoves</c>,
    /// <c>failed</c>, <c>readerFailed</c> (der Leser selbst ist ausgefallen, es liegt nicht am Foto — kein Fehlversuch).</summary>
    public async Task<string?> FailExternalAsync(int scanId, string? reason, CancellationToken ct = default)
    {
        if (reason is not ("unreadable" or "noMoves" or "failed" or ScoresheetScanService.ReaderFailed)) return "invalidReason";
        var scan = await _db.ScoresheetScans.FirstOrDefaultAsync(s => s.Id == scanId, ct);
        if (scan == null) return "notFound";
        // Schon eine Lesung angenommen (sie wird gerade verarbeitet): nicht mehr von außen scheitern lassen.
        if (scan.Status is not (ScoresheetScanStatus.Pending or ScoresheetScanStatus.Running) || scan.ExternalReadingJson != null)
            return "notPending";
        scan.Model = ScoresheetScanService.ManualModel;
        await FailAsync(scan, reason, ct);
        return null;
    }

    /// <summary>Beim Start: was beim letzten Herunterfahren mitten im Lesen war, kommt zurück in die Schlange.</summary>
    public async Task<int> RequeueInterruptedAsync(CancellationToken ct)
    {
        // Eine angenommene Lesung von außen (ExternalReadingJson) bleibt „läuft" — der Worker verarbeitet sie gleich weiter;
        // zurück nach „wartet" hieße, der Leser (oder das Modell) läse dasselbe Formular noch einmal.
        var running = await _db.ScoresheetScans
            .Where(s => s.Status == ScoresheetScanStatus.Running && s.ExternalReadingJson == null).ToListAsync(ct);
        foreach (var s in running) s.Status = ScoresheetScanStatus.Pending;
        await _db.SaveChangesAsync(ct);
        return running.Count;
    }

    /// <summary>Die älteste wartende Einlesung übernehmen (Status → Running); <c>null</c> = nichts zu tun.</summary>
    public async Task<int?> ClaimNextAsync(CancellationToken ct)
    {
        while (true)
        {
            var next = await _db.ScoresheetScans
                .Where(s => s.Status == ScoresheetScanStatus.Pending)
                .OrderBy(s => s.CreatedAt).ThenBy(s => s.Id)
                .Select(s => new { s.Id, s.Attempts })
                .FirstOrDefaultAsync(ct);
            if (next == null) return null;

            var scan = await _db.ScoresheetScans.FirstAsync(s => s.Id == next.Id, ct);
            if (scan.Attempts >= ScoresheetScanService.MaxAttempts)
            {
                // Dreimal mittendrin gestorben — ein viertes Mal wäre eine Endlosschleife auf Kosten des Kontos.
                scan.Status = ScoresheetScanStatus.Failed;
                scan.Error = ScoresheetScanService.ProcessingFailed;
                scan.FinishedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync(ct);
                continue;
            }
            scan.Status = ScoresheetScanStatus.Running;
            scan.Attempts++;
            scan.StartedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync(ct);
            return scan.Id;
        }
    }

    /// <summary>Liest eine übernommene Einlesung und legt die Partie an. Scheitert sie, steht der Grund an der Zeile.</summary>
    /// <param name="ct">Bricht die Einlesung ab — beim Herunterfahren ODER am Laufzeit-Deckel des Workers.</param>
    /// <param name="shutdown">Der Token des Herunterfahrens: nur er lässt die Einlesung auf <c>Running</c> stehen (sie
    /// kommt beim nächsten Start zurück). Jeder andere Abbruch ist der Laufzeit-Deckel → gescheitert mit
    /// <c>timeout</c>, Glocke, und der laufende Aufruf wird mit seinem ungünstigsten Fall verbucht.</param>
    public async Task ProcessAsync(int scanId, CancellationToken ct, CancellationToken shutdown = default)
    {
        var scan = await _db.ScoresheetScans.FirstOrDefaultAsync(s => s.Id == scanId, ct);
        if (scan == null || scan.Status != ScoresheetScanStatus.Running) return;

        // Alle Seiten in Reihenfolge, jede aufrecht und auf die Kante des Modells verkleinert.
        var photos = await PhotosAsync(scan, ct);
        var jpegs = photos.Select(p => ScoresheetImage.Prepare(p, ScoresheetScanService.ModelEdge)).ToList();
        if (jpegs.Any(j => j == null)) { await FailAsync(scan, "unreadable", ct); return; }

        // Ein Lesedurchgang; null = am Laufzeit-Deckel abgebrochen (die Einlesung ist dann schon gescheitert).
        async Task<ScoresheetReader.ReadOutcome?> ReadAsync(IReadOnlyList<byte[]> pages)
        {
            try
            {
                return await _reader.ReadPagesAsync(pages, scan.NotationLanguage, ct,
                    beforeCall: token => _quota.AllowanceAsync(scan.UserId, token),
                    afterCall: async (input, output, token) =>
                    {
                        // SOFORT verbuchen: stürzt der Worker danach ab, ist das Geld trotzdem ausgegeben.
                        scan.InputTokens += input;
                        scan.OutputTokens += output;
                        scan.CostMicroUsd += _budget.CostMicroUsd(input, output);
                        await _db.SaveChangesAsync(token);
                    },
                    startMode: _startMode);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested && !shutdown.IsCancellationRequested)
            {
                // Laufzeit-Deckel mitten in einem Aufruf: was er gekostet hat, meldet die API nicht mehr. Verbucht wird
                // der ungünstigste Fall — lieber zu viel als eine Kostenbremse, die abgebrochene Aufrufe übersieht.
                if (_reader.InFlightMaxTokens is int max)
                {
                    scan.InputTokens += ScoresheetBudget.ReserveInputTokens;
                    scan.OutputTokens += max;
                    scan.CostMicroUsd += _budget.WorstCaseMicroUsd(max);
                }
                scan.Model = _vision.Model;
                await FailAsync(scan, "timeout", CancellationToken.None);
                return null;
            }
        }

        if (await ReadAsync(jpegs!) is not { } outcome) return;
        scan.Model = _vision.Model;
        scan.Rounds = outcome.Rounds;
        if (outcome.Error != null) { await FailAsync(scan, outcome.Error, ct, outcome.Json); return; }

        // Quer oder kopfüber fotografiert (ScoresheetOrientation, 0.672.6)? Dann die Fotos aufrecht drehen und noch einmal
        // lesen — aufrecht liest das Modell sicherer, und der Ausschnitt je Zug liegt nicht mehr quer. Übernommen wird die
        // zweite Lesung nur, wenn sie aufgeht; sonst bleiben erste Lesung und Fotos, wie sie waren.
        var turns = Enumerable.Range(1, photos.Count).Select(p => ScoresheetOrientation.Detect(outcome.Transcription!, p)).ToList();
        if (turns.Any(d => d != 0))
        {
            var upright = photos.Select((p, i) => turns[i] == 0 ? p : ScoresheetImage.Rotate(p, turns[i])).ToList();
            var uprightJpegs = upright.Select(p => p == null ? null : ScoresheetImage.Prepare(p, ScoresheetScanService.ModelEdge)).ToList();
            if (uprightJpegs.All(j => j != null))
            {
                _logger.LogInformation("Formular-Einlesung {ScanId}: Foto gedreht ({Turns}°) — lese aufrecht neu",
                    scan.Id, string.Join("/", turns));
                if (await ReadAsync(uprightJpegs!) is not { } second) return;
                if (second.Error == null && second.Resolution!.Plies.Count > 0)
                {
                    outcome = second;
                    scan.Rounds += second.Rounds;
                    scan.Photo = upright[0]!;
                    scan.ContentType = "image/jpeg";
                    if (photos.Count > 1)
                    {
                        var pages = await _db.ScoresheetScanPages.Where(p => p.ScoresheetScanId == scan.Id)
                            .OrderBy(p => p.Page).ToListAsync(ct);
                        for (var i = 0; i < pages.Count && i + 1 < upright.Count; i++)
                            if (turns[i + 1] != 0) { pages[i].Photo = upright[i + 1]!; pages[i].ContentType = "image/jpeg"; }
                    }
                }
                else
                {
                    _logger.LogWarning("Formular-Einlesung {ScanId}: aufrechte Lesung ging nicht auf ({Error}) — erste bleibt",
                        scan.Id, second.Error ?? "noMoves");
                }
            }
        }

        await FinishAsync(scan, outcome, ct);
    }

    /// <summary>Nach dem Lesen — gleich, ob das Modell gelesen hat (<see cref="ProcessAsync"/>) oder die Lesung von außen
    /// kam (<see cref="ProcessReadingAsync"/>): Engine-Prüfung, dann Liga-Einlesung fertig bzw. Partie in „Meine Partien"
    /// samt Glocke.</summary>
    private async Task FinishAsync(ScoresheetScan scan, ScoresheetReader.ReadOutcome outcome, CancellationToken ct)
    {
        var t = outcome.Transcription!;
        var r = outcome.Resolution!;
        if (r.Plies.Count == 0) { await FailAsync(scan, "noMoves", ct, outcome.Json); return; }
        r = await CheckWithEngineAsync(scan.Id, t, r, outcome.Language, ct);
        // Notierte Restzeiten (1.015.0) an die endgültigen Halbzüge — nach der Engine-Prüfung, die Halbzüge neu baut.
        ScoresheetClock.Attach(r, t);

        if (scan.Purpose == ScoresheetScan.PurposeLeague)
        {
            // Vereins-Datenbank: keine Partie in „Meine Partien" — LeagueHub korrigiert und übernimmt selbst. Keine
            // Glocke: die Seite fragt nach, und ein Link aus RookHub nach LeagueHub wäre eine fremde Adresse.
            MarkDone(scan, outcome, r);
            await _db.SaveChangesAsync(ct);
            _logger.LogInformation("Formular-Einlesung {ScanId} (Vereins-Datenbank) fertig: {Plies} Halbzüge, {Uncertain} unsicher",
                scan.Id, r.Plies.Count, r.Plies.Count(p => p.Uncertain));
            // Die Verwalter des Vereins erfahren es per Glocke (0.904.0 über einen Teilen-Link ohne Konto, Wunsch 2026-11-08).
            // Seit 0.917.1 auch, wenn ein Mitglied mit Konto hochlud (Formular 110 lag eine Nacht unbemerkt) — nur nicht
            // der Hochladende selbst, der steht ja gerade davor.
            if (scan.ClubId is int clubId) await NotifyLeagueManagersAsync(scan, clubId, t, ct, except: scan.UserId);
            return;
        }

        var comments = ScoresheetComments.For(r);
        if (scan.UserId is not int owner) { await FailAsync(scan, ScoresheetScanService.ProcessingFailed, ct, outcome.Json); return; }   // ohne Konto nur Liga
        var side = scan.OwnerSide is "white" or "black" ? scan.OwnerSide : await ScoresheetOwnerSide.GuessOwnerSideAsync(_db, owner, t, ct);
        var game = await _games.CreateGeneratedAsync(owner, SavedGameService.ScoresheetSource,
            r.Plies.Select(p => p.San).ToList(), comments,
            new GameHeaderInput(Blank(t.Event), Blank(t.Site), Blank(t.DateIso) ?? Blank(t.Date), Blank(t.Round),
                Blank(t.White), Blank(t.Black), t.Result), side);

        scan.SavedGameId = game.Id;
        MarkDone(scan, outcome, r);
        await _db.SaveChangesAsync(ct);
        _logger.LogInformation(
            "Formular-Einlesung {ScanId} fertig: Partie {GameId}, {Plies} Halbzüge, {Uncertain} unsicher, {Unresolved} offen, {Rounds} Durchgänge",
            scan.Id, game.Id, r.Plies.Count, r.Plies.Count(p => p.Uncertain), r.Unresolved.Count, outcome.Rounds);
        // Glocke (und Web-Push, wo eingerichtet): das Lesen dauert Minuten, und wer die Seite verlassen hat,
        // erfährt sonst nicht, dass die Partie da ist. Direkt auf die Korrekturseite — dort ist die Arbeit.
        await NotifyAsync(owner, NotificationType.ScoresheetRead, new Dictionary<string, string>
        {
            ["white"] = game.White ?? "?",
            ["black"] = game.Black ?? "?",
            ["moves"] = r.Plies.Count.ToString(),
            ["uncertain"] = r.Plies.Count(p => p.Uncertain).ToString(),
            ["unresolved"] = r.Unresolved.Count.ToString(),
        }, $"/games/{game.Id}/edit");
    }

    /// <summary>Spätestens dann bricht die Engine-Prüfung ab: ihr Budget und eine Antwortfrist der Engine obendrauf.</summary>
    internal static readonly TimeSpan EngineHardLimit = ScoresheetPlausibility.Budget + TimeSpan.FromSeconds(15);

    /// <summary>
    /// Engine-Prüfung der Lesung (<see cref="ScoresheetPlausibility"/>): ein Zickzack in der Bewertung — ein Halbzug nach
    /// dem anderen verliert Gewinnchance — ist meist ein falsch gelesener legaler Zug. Ohne Engine, mit abgeschalteter
    /// Prüfung oder bei einem Fehler bleibt die Lesung, wie sie ist: die Prüfung ist eine Zugabe, kein Teil des Lesens.
    /// </summary>
    internal async Task<ScoresheetResolution> CheckWithEngineAsync(int scanId, ScoresheetTranscription t, ScoresheetResolution r,
        string? language, CancellationToken ct)
    {
        if (_engine == null) return r;
        // Harte Grenze (1.051.4): das Zeitbudget der Prüfung (ScoresheetPlausibility.Budget) wird nur ZWISCHEN den Schritten
        // gefragt — ein Schritt, der bei ausgelasteter Maschine (Stockfish mit einem Thread neben den Analyse-Engines) lange
        // braucht, lief darüber hinaus. Danach bleibt die Lesung, wie sie ist.
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(EngineHardLimit);
        try
        {
            var options = new ScoresheetResolver.Options(ScoresheetNotation.Find(language));
            var o = await ScoresheetPlausibility.ImproveAsync(t.Scanned(), options, r, _engine, ct: limit.Token);
            if (o.Replaced.Count > 0 || o.Flagged.Count > 0)
                _logger.LogInformation(
                    "Formular-Einlesung {ScanId}: Engine-Prüfung ersetzte {Replaced} Zug/Züge, zweifelt an {Flagged} (Halbzüge {ReplacedPlies} / {FlaggedPlies})",
                    scanId, o.Replaced.Count, o.Flagged.Count, string.Join(",", o.Replaced), string.Join(",", o.Flagged));
            return o.Resolution;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (OperationCanceledException)
        {
            _logger.LogWarning("Formular-Einlesung {ScanId}: Engine-Prüfung nach {Limit} s abgebrochen, Lesung bleibt unverändert",
                scanId, (int)EngineHardLimit.TotalSeconds);
            return r;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Formular-Einlesung {ScanId}: Engine-Prüfung gescheitert, Lesung bleibt unverändert", scanId);
            return r;
        }
    }


    /// <summary>Alle Seiten in Reihenfolge: Seite 1 an der Einlesung, Seiten 2+ aus <c>ScoresheetScanPages</c>.</summary>
    private async Task<List<byte[]>> PhotosAsync(ScoresheetScan scan, CancellationToken ct)
    {
        var photos = new List<byte[]> { scan.Photo };
        if (scan.PageCount > 1)
            photos.AddRange(await _db.ScoresheetScanPages.AsNoTracking().Where(p => p.ScoresheetScanId == scan.Id)
                .OrderBy(p => p.Page).Select(p => p.Photo).ToListAsync(ct));
        return photos;
    }

    /// <summary>Lesung und Auflösung an der Einlesung ablegen und sie als fertig markieren (gespeichert wird danach).</summary>
    private static void MarkDone(ScoresheetScan scan, ScoresheetReader.ReadOutcome outcome, ScoresheetResolution r)
    {
        scan.TranscriptionJson = outcome.Json;
        scan.ResolutionJson = JsonSerializer.Serialize(new StoredResolution
        {
            Language = outcome.Language, Plies = r.Plies, Unresolved = r.Unresolved, UnresolvedFrom = r.StuckAt,
        }, Json);
        scan.Status = ScoresheetScanStatus.Done;
        scan.Error = null;
        scan.FinishedAt = DateTime.UtcNow;
    }

    private async Task FailAsync(ScoresheetScan scan, string reason, CancellationToken ct, string? json = null)
    {
        scan.Status = ScoresheetScanStatus.Failed;
        scan.Error = reason;
        scan.TranscriptionJson = json ?? scan.TranscriptionJson;
        scan.FinishedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);
        _logger.LogWarning("Formular-Einlesung {ScanId} gescheitert: {Reason}", scan.Id, reason);
        if (scan.Purpose == ScoresheetScan.PurposeLeague || scan.UserId is not int owner) return;   // LeagueHub fragt selbst nach
        await NotifyAsync(owner, NotificationType.ScoresheetFailed,
            new Dictionary<string, string> { ["reason"] = ScoresheetScanService.PublicError(reason)! }, "/games/scoresheet");
    }

    /// <summary>Benachrichtigen, ohne dass ein Fehler dabei die Einlesung scheitern lässt.</summary>
    /// <summary>Glocke <see cref="NotificationType.LeagueScanAwaiting"/> an die Verwalter des Vereins: Admins und wer
    /// <c>league.manage</c> hat UND zum Verein gehört (dieselbe Regel wie <c>LeagueClubResolver.CanManageAsync</c>). Beiwerk —
    /// ein Fehler lässt die Einlesung nicht scheitern.</summary>
    internal async Task NotifyLeagueManagersAsync(ScoresheetScan scan, int clubId, ScoresheetTranscription t, CancellationToken ct,
        int? except = null)
    {
        try
        {
            var holders = await Accounts.PermissionResolver.UserIdsWithPermissionAsync(_db, Permissions.LeagueManage, ct);
            var admins = (await _db.AppUsers.AsNoTracking().Where(u => holders.Contains(u.Id) && u.IsAdmin).Select(u => u.Id)
                .ToListAsync(ct)).ToHashSet();
            var recipients = new List<int>();
            foreach (var id in holders.Where(h => h != except))
                if (admins.Contains(id) || (await League.LeagueClubResolver.ClubIdsOfAsync(_db, id, ct)).Contains(clubId))
                    recipients.Add(id);
            if (recipients.Count == 0) return;
            var club = await _db.LeagueClubs.AsNoTracking().Where(c => c.Id == clubId).Select(c => c.Name).FirstOrDefaultAsync(ct);
            await _notifications.CreateManyAsync(recipients, NotificationType.LeagueScanAwaiting, new Dictionary<string, string>
            {
                ["white"] = Blank(t.White) ?? "?",
                ["black"] = Blank(t.Black) ?? "?",
                ["club"] = club ?? "",
            }, _leagueHubBaseUrl is null ? null : $"{_leagueHubBaseUrl}/verein/formular/{scan.Id}");
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "Formular-Einlesung {ScanId}: Glocke an die Verwalter fehlgeschlagen", scan.Id);
        }
    }

    private async Task NotifyAsync(int userId, string type, Dictionary<string, string> data, string link)
    {
        try { await _notifications.CreateAsync(userId, type, data, link); }
        catch (Exception ex) { _logger.LogWarning(ex, "Benachrichtigung {Type} an User {UserId} fehlgeschlagen", type, userId); }
    }
}
