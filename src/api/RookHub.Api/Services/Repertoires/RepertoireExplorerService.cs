using System.Collections.Concurrent;
using System.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Accounts;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Lochfinder und Linien-Häufigkeiten eines Repertoires aus dem Lichess-Explorer
/// (<c>POST /api/repertoires/{id}/explorer-analysis</c>). Die Rechnung steht in
/// <see cref="RepertoireReach"/>; hier liegen Zugriff, Speicher, Token und Zeitbudget.
///
/// <para><b>Zeitbudget statt Hintergrundauftrag:</b> ein Aufruf fragt höchstens
/// <see cref="Budget"/> lang neue Stellungen ab und antwortet dann mit dem, was er hat
/// (<c>Complete = false</c>). Alles Abgefragte liegt in <see cref="LichessExplorerCacheEntry"/>, der
/// nächste Aufruf rechnet es in Millisekunden nach und macht an der Grenze weiter. So kommt der
/// Client ohne Auftragsverwaltung zu einem Fortschrittsbalken, und ein abgebrochener Lauf ist nicht
/// verloren.</para>
///
/// <para><b>Token:</b> der Explorer verlangt seit 2025 eine Anmeldung. Zuerst gilt der Server-Token
/// (<c>LichessExplorer:Token</c>), sonst der Lichess-Token, den der Nutzer für die externe Engine
/// hinterlegt hat — der Explorer nimmt jeden gültigen Token, ohne besonderen Scope.</para>
///
/// <para><b>Zwei Quellen:</b> <c>online</c> (explorer.lichess.ovh — Token, Drossel, Datenbank-Speicher)
/// und <c>local</c> (<see cref="LocalExplorerClient"/> — nichts davon; die Stellungen einer
/// Tiefenschicht gehen gleichzeitig raus, <see cref="LocalParallelism"/>, und liegen nur kurz im
/// Arbeitsspeicher, damit die nächste Runde sie nicht erneut holt).</para>
/// </summary>
public class RepertoireExplorerService
{
    /// <summary>Speicherdauer — Zughäufigkeiten ändern sich über Monate kaum.</summary>
    public static readonly TimeSpan CacheTtl = TimeSpan.FromDays(90);
    /// <summary>Speicherdauer der letzten Monate/Jahre (Trend): kürzer, weil der Zeitraum mitwandert.</summary>
    public static readonly TimeSpan RecentCacheTtl = TimeSpan.FromDays(30);

    private const int MaxHoles = 300;
    /// <summary>So viele Verbindungsfehler in einem Aufruf, dann wird dort aufgehört.</summary>
    private const int MaxFailures = 3;
    private const int CacheChunk = 500;
    /// <summary>So viele gleichzeitige Anfragen an den lokalen Explorer.</summary>
    public const int LocalParallelism = 8;
    internal static readonly TimeSpan LocalMemoryTtl = TimeSpan.FromHours(1);

    /// <summary>Schlüssel einer Antwort des LOKALEN Explorers im Arbeitsspeicher — geteilt mit <see cref="ExplorerPathFinder"/>.</summary>
    internal static string LocalMemoryKey(ExplorerQuery query, string positionKey) => "explorer:local:" + query.CachePrefix + positionKey;

    /// <summary>So lange darf eine Schicht der lokalen Quelle mindestens laufen, auch wenn das Budget
    /// fast aufgebraucht ist — sonst käme die letzte Schicht einer Runde nie zu einer Antwort.</summary>
    public TimeSpan LocalLayerFloor { get; set; } = TimeSpan.FromSeconds(5);

    private readonly AppDbContext _db;
    private readonly RepertoireService _repertoires;
    private readonly LichessExplorerClient _client;
    private readonly LocalExplorerClient _local;
    private readonly IMemoryCache _memory;
    private readonly LichessExplorerGate _gate;
    private readonly EncryptionService _encryption;
    private readonly IConfiguration _config;
    private readonly ILogger<RepertoireExplorerService> _logger;
    private readonly TimeProvider _time;

    /// <summary>Wie lange ein Aufruf neue Stellungen abfragt. Die erste Abfrage einer Runde geht immer
    /// raus (auch wenn sie auf die Leitung warten muss) — jede Runde bringt also Fortschritt, sonst
    /// hielte der Client den Lauf für festgefahren. Reverse-Proxy und nginx schneiden erst nach 60 s ab.</summary>
    public TimeSpan Budget { get; set; } = TimeSpan.FromSeconds(20);

    /// <summary>Budget von <see cref="BatchStatsAsync"/> (nur lokaler Explorer, Antworten ~12–16 ms): höher als das Online-Budget —
    /// eine große Reihung braucht Hunderte Stellungen, und die Antwort bleibt ehrlich (offen = <c>Pending</c>).</summary>
    public TimeSpan LocalBatchBudget { get; set; } = TimeSpan.FromSeconds(60);
    /// <summary>So viele gleichzeitige Anfragen an den lokalen Explorer in <see cref="BatchStatsAsync"/>.</summary>
    public const int LocalBatchParallelism = 16;

    public RepertoireExplorerService(
        AppDbContext db, RepertoireService repertoires, LichessExplorerClient client, LocalExplorerClient local,
        IMemoryCache memory, LichessExplorerGate gate, EncryptionService encryption, IConfiguration config,
        ILogger<RepertoireExplorerService> logger, TimeProvider? time = null)
    {
        _db = db;
        _repertoires = repertoires;
        _client = client;
        _local = local;
        _memory = memory;
        _gate = gate;
        _encryption = encryption;
        _config = config;
        _logger = logger;
        _time = time ?? TimeProvider.System;
    }

    /// <summary>Schranke für den Aufbau der Stellungsgraphen — Tests setzen eine eigene.</summary>
    internal RepertoireGraphGate GraphGate { get; init; } = RepertoireGraphGate.Shared;

    /// <exception cref="NotFoundException">Repertoire fehlt oder ist für den Nutzer nicht lesbar.</exception>
    /// <exception cref="DomainValidationException">Ungültige Auswahl (Datenbank, Elo, Bedenkzeit, Schwelle, Farbe).</exception>
    public async Task<ExplorerAnalysisResultDto> AnalyzeAsync(
        int userId, int repertoireId, ExplorerAnalysisRequestDto req, CancellationToken ct)
    {
        var plan = Validate(req);
        char? onlyColor = req.Color switch
        {
            null or "" => null,
            "w" => 'w',
            "b" => 'b',
            _ => throw new DomainValidationException("Farbe muss \"w\" oder \"b\" sein."),
        };
        return await EvaluateAsync(userId, await BuildGraphsAsync(userId, repertoireId, req, onlyColor, ct), plan, req, ct);
    }

    /// <summary>Lochfinder über mehrere Repertoires: ein gemeinsamer Graph, also ist nur ein Loch, was KEINES der gewählten beantwortet.</summary>
    /// <exception cref="DomainValidationException">Farbe fehlt oder ungültige Auswahl.</exception>
    public async Task<ExplorerAnalysisResultDto> AnalyzeSelectionAsync(int userId, SelectionAnalysisRequestDto req, CancellationToken ct)
    {
        var plan = Validate(req);
        var color = RepertoireColorFilter.Parse(req.Color);
        var (graph, count) = await BuildSelectionAsync(userId, req, color, ct);
        var dto = await EvaluateAsync(userId, graph is null ? [] : [graph], plan, req, ct);
        dto.Repertoires = count;
        return dto;
    }

    private (ExplorerQuery Query, bool UseLocal) Validate(ExplorerAnalysisRequestDto req)
    {
        var query = ExplorerQuery.Create(req.Database, req.Ratings, req.Speeds);
        var useLocal = UseLocal(req.Source);
        if (double.IsNaN(req.ThresholdPercent) || req.ThresholdPercent < 0.1 || req.ThresholdPercent > 50)
            throw new DomainValidationException("Die Schwelle muss zwischen 0,1 und 50 % liegen.");
        return (query, useLocal);
    }

    private async Task<ExplorerAnalysisResultDto> EvaluateAsync(int userId, List<RepertoireReach.Graph> graphs,
        (ExplorerQuery Query, bool UseLocal) plan, ExplorerAnalysisRequestDto req, CancellationToken ct)
    {
        var (query, useLocal) = plan;
        var dto = new ExplorerAnalysisResultDto();
        var clock = Stopwatch.StartNew();
        var threshold = req.ThresholdPercent / 100.0;
        if (useLocal)
        {
            await EvaluateLocalAsync(graphs, query, threshold, req, dto, clock, ct);
            return dto;
        }

        var cached = await LoadCacheAsync(query,
            graphs.SelectMany(g => g.OpponentBranches).Select(n => n.Key).Distinct(), ct);
        string? token = null;
        var tokenResolved = false;
        var stop = false;
        var failures = 0;

        async Task<ExplorerPositionStats?> Stats(RepertoireReach.Node node)
        {
            if (cached.TryGetValue(node.Key, out var hit)) return hit;
            if (stop || clock.Elapsed >= Budget) return null;
            if (_gate.BlockedFor is not null) { dto.RateLimited = true; stop = true; return null; }
            if (!tokenResolved)
            {
                token = await ResolveTokenAsync(userId, ct);
                tokenResolved = true;
            }
            if (token is null) { dto.TokenMissing = true; stop = true; return null; }

            var (status, stats) = await _client.FetchAsync(node.Fen, query, token, ct);
            switch (status)
            {
                case ExplorerFetchStatus.Ok:
                    cached[node.Key] = stats!;
                    await StoreAsync(query.CachePrefix + node.Key, stats!, ct);
                    return stats;
                case ExplorerFetchStatus.RateLimited:
                    dto.RateLimited = true; stop = true; return null;
                case ExplorerFetchStatus.Unauthorized:
                    dto.TokenInvalid = true; stop = true; return null;
                default:
                    if (++failures >= MaxFailures) { dto.FetchFailed = true; stop = true; }
                    return null;
            }
        }

        await CollectAsync(graphs, Stats, null, threshold, req, dto, ct);
        if (dto.RateLimited && _gate.BlockedFor is { } left) dto.RetryAfterSeconds = (int)Math.Ceiling(left.TotalSeconds);
        return dto;
    }

    /// <summary>Die Stellungsgraphen je Farbe — je Konto nur wenige Aufbauten zugleich (<see cref="RepertoireGraphGate"/>).</summary>
    private async Task<List<RepertoireReach.Graph>> BuildGraphsAsync(int userId, int repertoireId, ExplorerAnalysisRequestDto req,
        char? onlyColor, CancellationToken ct)
    {
        using var slot = await GraphGate.EnterAsync(userId, ct);
        var pgn = await _repertoires.GetCombinedPgnAsync(repertoireId, userId);
        var colors = req.ChapterColors ?? new Dictionary<string, string>();
        var replay = new ReplayBudget(ct: ct);
        var graphs = PgnMoveTree.ParseSections(pgn)
            .Where(s => s.Moves.Count > 0)
            .GroupBy(s => colors.TryGetValue((s.Black ?? "").Trim(), out var c) && c == "b" ? 'b' : 'w')
            .Where(grp => onlyColor is null || grp.Key == onlyColor)
            .OrderBy(grp => grp.Key == 'w' ? 0 : 1)
            .Select(grp => RepertoireReach.Build(grp, grp.Key, replay))
            .ToList();
        // Ohne die fehlenden Stellungen gälten vorhandene Antworten als Löcher — dann lieber gar keine Auswertung.
        if (replay.Exhausted) throw new DomainValidationException("Das Repertoire ist für diese Auswertung zu groß.");
        return graphs;
    }

    /// <summary>Ein Graph über alle gewählten Repertoires einer Farbe, dazu, wie viele davon Linien beitragen. Kapitelfarben wie im Trainer
    /// (<see cref="RepertoireChapterColors.Of"/>, Info-Linien zählen nicht mit); ein Kapitel nur aus Info-Linien folgt den übrigen.</summary>
    private async Task<(RepertoireReach.Graph? Graph, int Count)> BuildSelectionAsync(int userId, SelectionAnalysisRequestDto req, char color, CancellationToken ct)
    {
        using var slot = await GraphGate.EnterAsync(userId, ct);
        var selection = new RepertoireSelection(req.Include, req.Exclude, color, req.Only);
        var chosen = (await RepertoireAccess.ReadableBy(_db, userId).AsNoTracking().OrderBy(r => r.Id)
                .Select(r => new { r.Id, r.Name, r.OpponentJson, r.Color, Owned = r.UserId == userId, r.WriteTarget }).ToListAsync(ct))
            .Where(r => selection.Contains(r.Id, r.Owned, r.Name, r.OpponentJson, r.WriteTarget)).ToList();
        var own = await RepertoireChapterColors.OwnAsync(_db, userId, ct);
        var lines = new List<ParsedSection>();
        var count = 0;
        foreach (var rep in chosen)
        {
            ct.ThrowIfCancellationRequested();
            var sections = PgnMoveTree.EventHeaderSplit.Split(await _repertoires.GetCombinedPgnAsync(rep.Id, userId))
                .SelectMany(raw => PgnMoveTree.ParseSections(raw).Select(s => (Section: s, Info: RepertoireChapterColors.IsInfo(raw))))
                .Where(x => x.Section.Moves.Count > 0).ToList();
            var colors = RepertoireChapterColors.Of(sections.Where(x => !x.Info).Select(x => x.Section),
                own.GetValueOrDefault(rep.Id) ?? [], RepertoireChapterColors.Parse(rep.Color));
            char? common = colors.Values.Distinct().ToList() is [var only] ? only : null;
            var mine = sections.Where(x => (colors.TryGetValue(RepertoireChapterColors.Chapter(x.Section), out var c) ? c : common) == color)
                .Select(x => x.Section).ToList();
            if (mine.Count == 0) continue;
            count++;
            lines.AddRange(mine);
        }
        if (count == 0) return (null, 0);
        var replay = new ReplayBudget(ct: ct);
        var graph = RepertoireReach.Build(lines, color, replay);
        if (replay.Exhausted) throw new DomainValidationException("Die Auswahl ist für diese Auswertung zu groß.") { Code = "selection_too_large" };
        return (graph, count);
    }

    /// <summary><c>online</c> (Vorgabe) oder <c>local</c> — letzteres nur, wenn eingerichtet.</summary>
    private bool UseLocal(string? source)
    {
        var local = source switch
        {
            null or "" or "online" => false,
            "local" => true,
            _ => throw new DomainValidationException("Quelle muss \"online\" oder \"local\" sein."),
        };
        if (local && !_local.IsConfigured)
            throw new DomainValidationException("Der lokale Explorer ist auf diesem Server nicht eingerichtet.");
        return local;
    }

    private static readonly System.Text.RegularExpressions.Regex FenPattern = new(
        @"^[1-8pnbrqkPNBRQK]{1,8}(/[1-8pnbrqkPNBRQK]{1,8}){7} [wb] (-|[KQkq]{1,4}) (-|[a-h][36])( \d{1,3} \d{1,4})?$",
        System.Text.RegularExpressions.RegexOptions.Compiled);

    /// <summary>
    /// Zugstatistik EINER Stellung für den Eröffnungs-Explorer des Analysebretts
    /// (<c>GET /api/explorer/position</c>). Dieselbe Datenstrecke wie der Lochfinder: online mit
    /// Token, Leitung und Datenbank-Speicher, lokal mit Arbeitsspeicher. Ein Speicher-Eintrag ohne
    /// Ergebnis-Aufteilung (vor 0.504.0 geschrieben) wird dabei neu geholt und überschrieben.
    /// </summary>
    /// <exception cref="DomainValidationException">Keine FEN, unbekannte Quelle oder Auswahl.</exception>
    /// <param name="recent">Nur die letzten Jahre bzw. Monate (<see cref="ExplorerQuery.Recent"/>), für den Trend im Gesamtbaum. Fragt
    /// Lichess nur, solange für die normale Statistik genug übrig ist (<see cref="LichessExplorerGate.HasSpare"/>).</param>
    /// <param name="mayFetch">Deckel des Aufrufers, gefragt erst, wenn die Stellung nicht gespeichert ist und geholt würde;
    /// <c>false</c> = <c>status: rateLimited</c>.</param>
    public async Task<ExplorerPositionResultDto> PositionAsync(
        int userId, string? fen, string? source, ExplorerQuery query, CancellationToken ct, bool recent = false,
        Func<bool>? mayFetch = null)
    {
        if (recent) query = query.Recent(_time.GetUtcNow().UtcDateTime);
        fen = (fen ?? "").Trim();
        if (fen.Length > 100 || !FenPattern.IsMatch(fen)) throw new DomainValidationException("Keine gültige FEN.");
        var useLocal = UseLocal(source);
        var key = RepertoireReach.Key(fen);
        var dto = new ExplorerPositionResultDto { Source = useLocal ? "local" : "online", Database = query.Database };

        ExplorerPositionStats? stats;
        if (useLocal)
        {
            var memoryKey = "explorer:local:" + query.CachePrefix + key;
            if (!_memory.TryGetValue<ExplorerPositionStats>(memoryKey, out stats) || stats is null || !stats.HasResults)
            {
                if (mayFetch?.Invoke() == false) { dto.Status = "rateLimited"; return dto; }
                stats = await _local.FetchAsync(fen, query, ct);
                if (stats is not null) _memory.Set(memoryKey, stats, LocalMemoryTtl);
            }
            if (stats is null) { dto.Status = "failed"; return dto; }
        }
        else
        {
            var cached = await LoadCacheAsync(query, new[] { key }, ct);
            if (!cached.TryGetValue(key, out stats) || !stats.HasResults)
            {
                if (_gate.BlockedFor is { } blocked) return RateLimited(dto, blocked);
                if (recent && !_gate.HasSpare) return RateLimited(dto, _gate.RefillInterval);
                if (mayFetch?.Invoke() == false) { dto.Status = "rateLimited"; return dto; }
                var token = await ResolveTokenAsync(userId, ct);
                if (token is null) { dto.Status = "tokenMissing"; return dto; }
                var (status, fetched) = await _client.FetchAsync(fen, query, token, ct);
                switch (status)
                {
                    case ExplorerFetchStatus.Ok:
                        stats = fetched!;
                        await StoreAsync(query.CachePrefix + key, stats, ct);
                        break;
                    case ExplorerFetchStatus.RateLimited:
                        return RateLimited(dto, _gate.BlockedFor ?? LichessExplorerGate.RateLimitPause);
                    case ExplorerFetchStatus.Unauthorized:
                        dto.Status = "tokenInvalid"; return dto;
                    default:
                        dto.Status = "failed"; return dto;
                }
            }
        }

        dto.Total = stats.Total;
        dto.White = stats.White ?? 0;
        dto.Draws = stats.Draws ?? 0;
        dto.Black = stats.Black ?? 0;
        dto.Opening = stats.Opening;
        dto.Eco = stats.Eco;
        dto.Moves = stats.Moves.Select(m => new ExplorerPositionMoveDto
        {
            Uci = m.Uci, San = m.San, Games = m.Games,
            White = m.White ?? 0, Draws = m.Draws ?? 0, Black = m.Black ?? 0,
            AverageRating = m.AverageRating, Opening = m.Opening, Eco = m.Eco,
        }).ToList();
        return dto;
    }

    /// <summary>So lange bleiben die Partien einer Stellung im Arbeitsspeicher — beide Quellen.</summary>
    private static readonly TimeSpan GamesMemoryTtl = TimeSpan.FromHours(1);

    /// <summary>
    /// Eine Handvoll Partien, die diese Stellung erreicht haben (<c>GET /api/explorer/games</c>) —
    /// der Client fragt die Stellung NACH einem Zug, das sind die Partien mit diesem Zug
    /// (Zugumstellungen eingeschlossen). Nur im Arbeitsspeicher (eine Stunde), nicht in der Datenbank:
    /// man sieht sie sich gezielt an, und die Liste der jüngsten Partien veraltet ohnehin.
    /// </summary>
    /// <param name="top">Nur Meisterdatenbank: so viele der bestbewerteten Partien statt der Handvoll (höchstens
    /// <see cref="LichessExplorerClient.MaxMasterGames"/>, 0.981.0) — wer Partien nach Elo nachzählt, braucht mehr als fünf.</param>
    public async Task<ExplorerGamesResultDto> GamesAsync(
        int userId, string? fen, string? source, ExplorerQuery query, CancellationToken ct, int? top = null)
    {
        var limit = LichessExplorerClient.GamesLimit(query, top ?? LichessExplorerClient.MaxGames);
        fen = (fen ?? "").Trim();
        if (fen.Length > 100 || !FenPattern.IsMatch(fen)) throw new DomainValidationException("Keine gültige FEN.");
        var useLocal = UseLocal(source);
        var dto = new ExplorerGamesResultDto();
        var memoryKey = $"explorer:games:{(useLocal ? "local" : "online")}:{limit}:{query.CachePrefix}{RepertoireReach.Key(fen)}";

        if (!_memory.TryGetValue<List<ExplorerGame>>(memoryKey, out var games) || games is null)
        {
            if (useLocal)
            {
                games = await _local.FetchGamesAsync(fen, query, ct, limit);
                if (games is null) { dto.Status = "failed"; return dto; }
            }
            else
            {
                if (_gate.BlockedFor is { } blocked) return RateLimited(dto, blocked);
                var token = await ResolveTokenAsync(userId, ct);
                if (token is null) { dto.Status = "tokenMissing"; return dto; }
                var (status, fetched) = await _client.FetchGamesAsync(fen, query, token, ct, limit);
                switch (status)
                {
                    case ExplorerFetchStatus.Ok: games = fetched!; break;
                    case ExplorerFetchStatus.RateLimited:
                        return RateLimited(dto, _gate.BlockedFor ?? LichessExplorerGate.RateLimitPause);
                    case ExplorerFetchStatus.Unauthorized: dto.Status = "tokenInvalid"; return dto;
                    default: dto.Status = "failed"; return dto;
                }
            }
            _memory.Set(memoryKey, games, GamesMemoryTtl);
        }

        // Lokale Meisterpartien stammen aus der Lumbra-Datenbank — ihre Kennung gibt es auf lichess.org nicht.
        var linkable = !(useLocal && query.Database == ExplorerQuery.Masters);
        dto.Games = games.Select(g => new ExplorerGameDto
        {
            Id = g.Id, White = g.White, WhiteRating = g.WhiteRating, Black = g.Black, BlackRating = g.BlackRating,
            Winner = g.Winner, Date = g.Month ?? g.Year?.ToString(), Speed = g.Speed,
            Url = linkable ? "https://lichess.org/" + Uri.EscapeDataString(g.Id) : null,
            // Dafür gibt es sie in RookHub selbst (0.980.0): Ansicht „Meisterpartie“, ohne Anmeldung.
            Path = !linkable && LocalExplorerClient.IsGameId(g.Id) ? LocalExplorerClient.MasterGamePath(g.Id) : null,
        }).ToList();
        return dto;
    }

    private static ExplorerGamesResultDto RateLimited(ExplorerGamesResultDto dto, TimeSpan left)
    {
        dto.Status = "rateLimited";
        dto.RetryAfterSeconds = (int)Math.Ceiling(left.TotalSeconds);
        return dto;
    }

    private static ExplorerPositionResultDto RateLimited(ExplorerPositionResultDto dto, TimeSpan left)
    {
        dto.Status = "rateLimited";
        dto.RetryAfterSeconds = (int)Math.Ceiling(left.TotalSeconds);
        return dto;
    }

    /// <summary>Ergebnis von <see cref="BatchStatsAsync"/>: die geholten Stellungen (Schlüssel wie <see cref="RepertoireReach.Key"/>)
    /// und die, die im Zeitbudget nicht ankamen.</summary>
    /// <param name="FromMemory">Schon im Speicher (kosten nichts).</param>
    /// <param name="Asked">Neu angefragt (höchstens <c>maxNew</c>).</param>
    /// <param name="Capped">Fehlende über dem Deckel <c>maxNew</c> — gar nicht angefragt, offen.</param>
    /// <param name="FromDb">Aus dem dauerhaften Speicher (<see cref="LocalExplorerPosition"/>), nicht im Arbeitsspeicher gewesen.</param>
    public sealed record BatchResult(Dictionary<string, ExplorerPositionStats> Stats, HashSet<string> Pending, int FromMemory = 0, int Asked = 0,
        int Capped = 0, int FromDb = 0);

    /// <summary>So lange bleiben Stellungen aus <see cref="BatchStatsAsync"/> im Arbeitsspeicher — die lokalen Daten ändern sich
    /// nur mit einem Import (monatlich); so kommt die nächste Anfrage dort weiter, wo die letzte aufhörte.</summary>
    internal static readonly TimeSpan BatchMemoryTtl = TimeSpan.FromHours(24);

    /// <summary>
    /// Zughäufigkeiten vieler Stellungen auf einmal aus dem LOKALEN Explorer — für die Schätzung der Trainingslinien
    /// (Spielervorbereitung, 2026-10-07; nie online, Vorgabe des Users 2026-10-08). In der GEGEBENEN Reihenfolge (die wichtigsten
    /// zuerst), <see cref="LocalBatchParallelism"/> gleichzeitig, höchstens <paramref name="budget"/> lang (Vorgabe
    /// <see cref="LocalBatchBudget"/>); was nicht ankommt, steht in <see cref="BatchResult.Pending"/>.
    /// <para><b>Nie eine Ausnahme nach außen, und der Abbruch der Anfrage stoppt die Arbeit nicht</b> (Hotfix 2026-10-08: nach
    /// 60 s kappte nginx, Kestrel brach die Anfrage ab, und der Abbruch flog als 500 heraus): die Abfragen laufen an einer eigenen
    /// Frist, nicht am Token der Anfrage — fertige Stellungen landen <see cref="BatchMemoryTtl"/> lang im Speicher, auch wenn
    /// niemand mehr auf die Antwort wartet.</para>
    /// </summary>
    /// <param name="maxNew">Höchstens so viele NOCH NICHT gespeicherte Stellungen neu anfragen (die ersten in der Reihenfolge);
    /// gespeicherte zählen nicht dagegen — so kommt jede Runde weiter (Hotfix 0.725.2: der Deckel schnitt vorher die ganze Liste
    /// ab, und „Weiter rechnen" blieb bei den ersten 1 500 stehen).</param>
    public async Task<BatchResult> BatchStatsAsync(IReadOnlyList<(string Key, string Fen)> positions, ExplorerQuery query,
        CancellationToken ct, TimeSpan? budget = null, int maxNew = int.MaxValue, int? parallelism = null)
    {
        int fromMemory = 0, asked = 0, capped = 0, fromDb = 0;
        var result = new ConcurrentDictionary<string, ExplorerPositionStats>(StringComparer.Ordinal);
        var wanted = positions.GroupBy(p => p.Key, StringComparer.Ordinal).Select(g => g.First()).ToList();
        if (wanted.Count > 0 && _local.IsConfigured)
        {
            string MemoryKey(string key) => "explorer:local:" + query.CachePrefix + key;
            var missing = new List<(string Key, string Fen)>();
            foreach (var p in wanted)
                if (_memory.TryGetValue<ExplorerPositionStats>(MemoryKey(p.Key), out var hit) && hit is not null) result[p.Key] = hit;
                else missing.Add(p);
            fromMemory = result.Count;
            // Dann der dauerhafte Speicher — gesammelt (IN in Portionen), nicht je Stellung; bewusst ohne den Abbruch der Anfrage
            if (missing.Count > 0 && LocalStoreDays > 0)
            {
                var stored = await LoadLocalAsync(query, missing.Select(p => p.Key).ToList(), CancellationToken.None);
                foreach (var (key, stats) in stored)
                {
                    result[key] = stats;
                    _memory.Set(MemoryKey(key), stats, BatchMemoryTtl);
                }
                fromDb = stored.Count;
                if (fromDb > 0) missing = missing.Where(p => !stored.ContainsKey(p.Key)).ToList();
            }
            if (missing.Count > Math.Max(0, maxNew))
            {
                capped = missing.Count - Math.Max(0, maxNew);
                missing = missing.Take(Math.Max(0, maxNew)).ToList();
            }
            var left = budget ?? LocalBatchBudget;
            if (missing.Count > 0 && left > TimeSpan.Zero)
            {
                asked = missing.Count;
                var fresh = new ConcurrentQueue<(string Key, ExplorerPositionStats Stats)>();
                using var flushing = new SemaphoreSlim(1, 1);
                using var deadline = new CancellationTokenSource(left);    // bewusst NICHT mit ct verknüpft (siehe oben)
                try
                {
                    await Parallel.ForEachAsync(missing, new ParallelOptions
                        { MaxDegreeOfParallelism = parallelism ?? LocalBatchParallelism, CancellationToken = deadline.Token },
                        async (p, token) =>
                        {
                            var stats = await _local.FetchAsync(p.Fen, query, token);
                            if (stats is null) return;
                            result[p.Key] = stats;
                            _memory.Set(MemoryKey(p.Key), stats, BatchMemoryTtl);
                            fresh.Enqueue((p.Key, stats));
                            // Ein langer Lauf (Fortsetzung, Minuten) schreibt zwischendurch — ein Abbruch verliert dann nicht alles.
                            // Der DbContext ist nur hier im Spiel, und nur einer schreibt zugleich.
                            if (fresh.Count >= StoreFlushEvery && flushing.Wait(0))
                            {
                                try { await StoreLocalAsync(query, Drain(fresh), CancellationToken.None); }
                                finally { flushing.Release(); }
                            }
                        });
                }
                catch (OperationCanceledException) { /* Frist um: der Rest bleibt offen */ }
                await flushing.WaitAsync(CancellationToken.None);
                try { await StoreLocalAsync(query, Drain(fresh), CancellationToken.None); }
                finally { flushing.Release(); }
            }
        }
        var pending = wanted.Where(p => !result.ContainsKey(p.Key)).Select(p => p.Key).ToHashSet(StringComparer.Ordinal);
        return new BatchResult(new Dictionary<string, ExplorerPositionStats>(result, StringComparer.Ordinal), pending, fromMemory, asked, capped,
            fromDb);
    }

    private static List<(string Key, ExplorerPositionStats Stats)> Drain(ConcurrentQueue<(string Key, ExplorerPositionStats Stats)> queue)
    {
        var list = new List<(string, ExplorerPositionStats)>();
        while (queue.TryDequeue(out var x)) list.Add(x);
        return list;
    }

    // ── Dauerhafter Speicher des lokalen Explorers (Trainingslinien, 0.884.0) ─────────────────────

    /// <summary>So viele Tage gilt eine gespeicherte Antwort des lokalen Explorers (dessen Daten ändern sich mit dem monatlichen
    /// Import); 0 = kein dauerhafter Speicher, nur der Arbeitsspeicher wie bisher.</summary>
    public const int DefaultLocalStoreDays = 45;
    public const string LocalStoreDaysKey = "LichessExplorer:LocalStoreDays";
    public int LocalStoreDays => int.TryParse(_config[LocalStoreDaysKey], out var d) ? Math.Clamp(d, 0, 3650) : DefaultLocalStoreDays;
    /// <summary>Zwischendurch schreiben ab so vielen neuen Antworten; eine Schreib-Anweisung trägt höchstens <see cref="StoreChunk"/> Zeilen.</summary>
    internal const int StoreFlushEvery = 500;
    private const int StoreChunk = 200;

    /// <summary>Schlüssel einer Stellung im dauerhaften Speicher: 16 Byte SHA-256 über <c>local|{Auswahl}{Stellung}</c>, hex.</summary>
    internal static string LocalStoreKey(ExplorerQuery query, string positionKey) =>
        Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(
            System.Text.Encoding.UTF8.GetBytes("local|" + query.CachePrefix + positionKey)).AsSpan(0, 16));

    internal static byte[] Pack(ExplorerPositionStats stats)
    {
        var json = System.Text.Encoding.UTF8.GetBytes(stats.ToJson());
        var buffer = new byte[System.IO.Compression.BrotliEncoder.GetMaxCompressedLength(json.Length)];
        return System.IO.Compression.BrotliEncoder.TryCompress(json, buffer, out var written, quality: 5, window: 22)
            ? buffer[..written] : throw new InvalidOperationException("Brotli");
    }

    internal static ExplorerPositionStats? Unpack(byte[] payload)
    {
        try
        {
            using var input = new MemoryStream(payload);
            using var brotli = new System.IO.Compression.BrotliStream(input, System.IO.Compression.CompressionMode.Decompress);
            using var reader = new StreamReader(brotli, System.Text.Encoding.UTF8);
            return ExplorerPositionStats.FromJson(reader.ReadToEnd());
        }
        catch (InvalidDataException) { return null; }
    }

    /// <summary>Gültige gespeicherte Antworten zu <paramref name="positionKeys"/>, gesammelt in Portionen (<see cref="CacheChunk"/>).
    /// Nie eine Ausnahme: eine nicht lesbare Datenbank heißt nur „nichts gespeichert".</summary>
    internal async Task<Dictionary<string, ExplorerPositionStats>> LoadLocalAsync(ExplorerQuery query, IReadOnlyList<string> positionKeys,
        CancellationToken ct)
    {
        var result = new Dictionary<string, ExplorerPositionStats>(StringComparer.Ordinal);
        var byHash = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var k in positionKeys) byHash.TryAdd(LocalStoreKey(query, k), k);
        var since = _time.GetUtcNow().UtcDateTime.AddDays(-LocalStoreDays);
        try
        {
            foreach (var chunk in byHash.Keys.Chunk(CacheChunk))
            {
                var rows = await _db.LocalExplorerPositions.AsNoTracking()
                    .Where(e => chunk.Contains(e.KeyHash) && e.FetchedAt >= since)
                    .Select(e => new { e.KeyHash, e.Payload })
                    .ToListAsync(ct);
                foreach (var row in rows)
                    if (Unpack(row.Payload) is { } stats) result[byHash[row.KeyHash]] = stats;
            }
        }
        catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogWarning(e, "Lokaler Explorer: dauerhafter Speicher nicht lesbar");
        }
        return result;
    }

    /// <summary>Welche der Stellungen schon GÜLTIG gespeichert sind (nur die Schlüssel, ohne Inhalt) — fürs Vorrechnen.</summary>
    internal async Task<HashSet<string>> StoredLocalKeysAsync(ExplorerQuery query, IReadOnlyList<string> positionKeys, CancellationToken ct)
    {
        var byHash = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var k in positionKeys) byHash.TryAdd(LocalStoreKey(query, k), k);
        var since = _time.GetUtcNow().UtcDateTime.AddDays(-LocalStoreDays);
        var found = new HashSet<string>(StringComparer.Ordinal);
        foreach (var chunk in byHash.Keys.Chunk(CacheChunk))
            foreach (var hash in await _db.LocalExplorerPositions.AsNoTracking()
                         .Where(e => chunk.Contains(e.KeyHash) && e.FetchedAt >= since).Select(e => e.KeyHash).ToListAsync(ct))
                found.Add(byHash[hash]);
        return found;
    }

    /// <summary>Schreibt Antworten gebündelt (MariaDB: <c>INSERT … ON DUPLICATE KEY UPDATE</c> je <see cref="StoreChunk"/> Zeilen).
    /// Nie eine Ausnahme — der Speicher ist eine Beschleunigung, kein Muss.</summary>
    internal async Task StoreLocalAsync(ExplorerQuery query, IReadOnlyList<(string Key, ExplorerPositionStats Stats)> items, CancellationToken ct)
    {
        if (items.Count == 0 || LocalStoreDays <= 0) return;
        var now = _time.GetUtcNow().UtcDateTime;
        var rows = items.GroupBy(x => LocalStoreKey(query, x.Key), StringComparer.Ordinal)
            .Select(g => (Hash: g.Key, Payload: Pack(g.Last().Stats))).ToList();
        try
        {
            if (_db.Database.IsRelational())
            {
                foreach (var chunk in rows.Chunk(StoreChunk))
                {
                    var sql = new System.Text.StringBuilder("INSERT INTO `LocalExplorerPositions` (`KeyHash`, `Payload`, `FetchedAt`) VALUES ");
                    var args = new object[chunk.Length * 3];
                    for (var i = 0; i < chunk.Length; i++)
                    {
                        if (i > 0) sql.Append(", ");
                        sql.Append($"({{{i * 3}}}, {{{i * 3 + 1}}}, {{{i * 3 + 2}}})");
                        args[i * 3] = chunk[i].Hash;
                        args[i * 3 + 1] = chunk[i].Payload;
                        args[i * 3 + 2] = now;
                    }
                    sql.Append(" ON DUPLICATE KEY UPDATE `Payload` = VALUES(`Payload`), `FetchedAt` = VALUES(`FetchedAt`)");
                    await _db.Database.ExecuteSqlRawAsync(sql.ToString(), args, ct);
                }
            }
            else
            {
                // Testweg (InMemory): dieselbe Wirkung über den Tracker, danach wieder losgelöst
                var hashes = rows.Select(r => r.Hash).ToList();
                var existing = await _db.LocalExplorerPositions.Where(e => hashes.Contains(e.KeyHash)).ToDictionaryAsync(e => e.KeyHash, ct);
                var touched = new List<LocalExplorerPosition>();
                foreach (var (hash, payload) in rows)
                {
                    if (!existing.TryGetValue(hash, out var row))
                        _db.LocalExplorerPositions.Add(row = new LocalExplorerPosition { KeyHash = hash });
                    row.Payload = payload;
                    row.FetchedAt = now;
                    touched.Add(row);
                }
                await _db.SaveChangesAsync(ct);
                foreach (var row in touched) _db.Entry(row).State = EntityState.Detached;
            }
            StoreWrites += rows.Count;
        }
        catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            _logger.LogWarning(e, "Lokaler Explorer: {Count} Antworten nicht gespeichert", rows.Count);
        }
    }

    /// <summary>So viele Zeilen hat dieser Dienst geschrieben (Tests: gebündelt statt je Stellung).</summary>
    internal int StoreWrites { get; private set; }

    /// <summary>Löscht abgelaufene Einträge des dauerhaften Speichers → Anzahl.</summary>
    internal async Task<int> PurgeLocalAsync(CancellationToken ct)
    {
        if (LocalStoreDays <= 0) return 0;
        var since = _time.GetUtcNow().UtcDateTime.AddDays(-LocalStoreDays);
        if (_db.Database.IsRelational())
            return await _db.LocalExplorerPositions.Where(e => e.FetchedAt < since).ExecuteDeleteAsync(ct);
        var old = await _db.LocalExplorerPositions.Where(e => e.FetchedAt < since).ToListAsync(ct);
        _db.LocalExplorerPositions.RemoveRange(old);
        await _db.SaveChangesAsync(ct);
        return old.Count;
    }

    /// <summary>Ergebnis von <see cref="PrewarmAsync"/>: schon gültig gespeichert, neu geholt und gespeichert, ohne Antwort.</summary>
    public sealed record PrewarmResult(int Present, int Fetched, int Failed);

    /// <summary>
    /// Nächtliches Vorrechnen (0.884.0): holt die noch nicht gültig gespeicherten Stellungen aus dem LOKALEN Explorer
    /// (<paramref name="parallelism"/> gleichzeitig) und legt sie NUR in den dauerhaften Speicher — nicht in den Arbeitsspeicher
    /// (Zehntausende Stellungen je Nutzer). Abbruch über <paramref name="ct"/> (Fensterende, Herunterfahren): was schon da ist,
    /// wird noch geschrieben, dann fliegt die <see cref="OperationCanceledException"/>.
    /// </summary>
    public async Task<PrewarmResult> PrewarmAsync(IReadOnlyList<(string Key, string Fen)> positions, ExplorerQuery query, int parallelism,
        CancellationToken ct)
    {
        if (!_local.IsConfigured || LocalStoreDays <= 0 || positions.Count == 0) return new PrewarmResult(0, 0, 0);
        var wanted = positions.GroupBy(p => p.Key, StringComparer.Ordinal).Select(g => g.First()).ToList();
        var present = await StoredLocalKeysAsync(query, wanted.Select(p => p.Key).ToList(), ct);
        var missing = wanted.Where(p => !present.Contains(p.Key)).ToList();
        var fresh = new ConcurrentQueue<(string Key, ExplorerPositionStats Stats)>();
        var failed = 0;
        var fetched = 0;
        try
        {
            await Parallel.ForEachAsync(missing, new ParallelOptions { MaxDegreeOfParallelism = Math.Max(1, parallelism), CancellationToken = ct },
                async (p, token) =>
                {
                    var stats = await _local.FetchAsync(p.Fen, query, token);
                    if (stats is null) Interlocked.Increment(ref failed);
                    else fresh.Enqueue((p.Key, stats));
                });
        }
        finally
        {
            var done = Drain(fresh);
            fetched = done.Count;
            await StoreLocalAsync(query, done, CancellationToken.None);
        }
        return new PrewarmResult(present.Count, fetched, failed);
    }

    /// <summary>Welche Quellen es gibt — die Oberfläche zeigt „lokal" nur, wenn eingerichtet.</summary>
    public ExplorerSourcesDto Sources() => new()
    {
        Online = true,
        Local = _local.IsConfigured,
        LocalRatings = LocalExplorerClient.LocalRatings.ToList(),
        LocalSpeeds = LocalExplorerClient.LocalSpeeds.ToList(),
    };

    /// <summary>
    /// Lokale Quelle: je Tiefenschicht alle benötigten Stellungen gleichzeitig holen.
    /// <para><b>Ein Ausreißer ist kein Ausfall.</b> Während eines Imports kompaktiert der lokale
    /// Explorer auf der Platte (gemessen: Median 88 ms, p99 5,9 s, Spitze 11 s). Eine gescheiterte oder
    /// zu langsame Stellung bleibt deshalb nur OFFEN — die nächste Runde fragt sie erneut — und
    /// <c>FetchFailed</c> heißt erst: in diesem Aufruf kam gar keine Antwort. Eine Schicht darf die
    /// Runde außerdem höchstens bis zum Budget ziehen (mindestens <see cref="LocalLayerFloor"/>), damit
    /// die Antwort vor dem 60-s-Schnitt des Reverse-Proxys ankommt.</para>
    /// </summary>
    private async Task EvaluateLocalAsync(
        List<RepertoireReach.Graph> graphs, ExplorerQuery query, double threshold, ExplorerAnalysisRequestDto req,
        ExplorerAnalysisResultDto dto, Stopwatch clock, CancellationToken ct)
    {
        var fetched = new ConcurrentDictionary<string, ExplorerPositionStats>(StringComparer.Ordinal);
        // Je Aufruf höchstens EIN Versuch je Stellung — ein Ausreißer wartet auf die nächste Runde,
        // statt als Nachzügler gleich noch einmal angefragt zu werden.
        var attempted = new ConcurrentDictionary<string, bool>(StringComparer.Ordinal);
        var failures = 0;
        var answered = 0;
        string MemoryKey(string nodeKey) => "explorer:local:" + query.CachePrefix + nodeKey;

        async Task Prefetch(IReadOnlyList<RepertoireReach.Node> nodes)
        {
            var missing = nodes.Where(n => !fetched.ContainsKey(n.Key) && !attempted.ContainsKey(n.Key)).ToList();
            foreach (var n in missing.ToList())
                if (_memory.TryGetValue<ExplorerPositionStats>(MemoryKey(n.Key), out var hit) && hit is not null)
                {
                    fetched[n.Key] = hit;
                    missing.Remove(n);
                }
            // Antwortet der Explorer gar nicht, nicht jede weitere Schicht dagegen laufen lassen.
            if (missing.Count == 0 || clock.Elapsed >= Budget || (failures >= MaxFailures && answered == 0)) return;

            var left = Budget - clock.Elapsed;
            using var layer = CancellationTokenSource.CreateLinkedTokenSource(ct);
            layer.CancelAfter(left > LocalLayerFloor ? left : LocalLayerFloor);
            try
            {
                await Parallel.ForEachAsync(missing, new ParallelOptions { MaxDegreeOfParallelism = LocalParallelism, CancellationToken = layer.Token },
                    async (n, token) =>
                    {
                        attempted[n.Key] = true;
                        var stats = await _local.FetchAsync(n.Fen, query, token);
                        if (stats is null) { Interlocked.Increment(ref failures); return; }
                        Interlocked.Increment(ref answered);
                        fetched[n.Key] = stats;
                        _memory.Set(MemoryKey(n.Key), stats, LocalMemoryTtl);
                    });
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                // Zeit der Schicht um: was fehlt, bleibt offen und kommt in der nächsten Runde dran.
            }
        }

        async Task<ExplorerPositionStats?> Stats(RepertoireReach.Node node)
        {
            if (fetched.TryGetValue(node.Key, out var hit)) return hit;
            // Nachzügler einer Schicht (Zugumstellung innerhalb derselben Tiefe): einzeln holen.
            await Prefetch(new[] { node });
            return fetched.TryGetValue(node.Key, out hit) ? hit : null;
        }

        await CollectAsync(graphs, Stats, Prefetch, threshold, req, dto, ct);
        if (failures > 0 && answered == 0) dto.FetchFailed = true;
    }

    /// <summary>Rechnet alle Farb-Graphen durch und trägt Löcher, Zähler und Häufigkeiten ein.</summary>
    private static async Task CollectAsync(
        List<RepertoireReach.Graph> graphs, Func<RepertoireReach.Node, Task<ExplorerPositionStats?>> stats,
        Func<IReadOnlyList<RepertoireReach.Node>, Task>? prefetch, double threshold,
        ExplorerAnalysisRequestDto req, ExplorerAnalysisResultDto dto, CancellationToken ct)
    {
        var holes = new List<RepertoireHoleDto>();
        var frequencies = new Dictionary<string, double>(StringComparer.Ordinal);
        foreach (var graph in graphs)
        {
            var r = await RepertoireReach.EvaluateAsync(graph, stats, threshold, ct, prefetch);
            dto.PositionsAnalyzed += r.Analyzed;
            dto.PositionsPending += r.Pending;
            if (req.IncludeHoles)
                holes.AddRange(r.Holes.Select(h => ToDto(h, graph.Color)));
            foreach (var (key, p) in r.LineFrequencies)
                if (!frequencies.TryGetValue(key, out var have) || p > have) frequencies[key] = p;
        }

        dto.Complete = dto.PositionsPending == 0;
        dto.Holes = holes.OrderByDescending(h => h.Frequency).ThenByDescending(h => h.Share).Take(MaxHoles).ToList();
        if (req.IncludeLineFrequencies) dto.LineFrequencies = frequencies;
    }

    private static RepertoireHoleDto ToDto(RepertoireReach.Hole h, char color)
    {
        var (startFen, path) = RepertoireReach.PathTo(h.Position);
        return new RepertoireHoleDto
        {
            Color = color.ToString(),
            Fen = h.Position.Fen,
            StartFen = startFen,
            Path = path,
            San = h.Move.San,
            Uci = h.Move.Uci,
            Share = h.Share,
            Games = h.Move.Games,
            PositionGames = h.PositionGames,
            Frequency = h.Frequency,
            Opening = h.Move.Opening,
            Eco = h.Move.Eco,
        };
    }

    /// <summary>Server-Token, sonst der für die externe Engine hinterlegte Lichess-Token des Nutzers.</summary>
    private async Task<string?> ResolveTokenAsync(int userId, CancellationToken ct)
    {
        var server = _config["LichessExplorer:Token"];
        if (!string.IsNullOrWhiteSpace(server)) return server.Trim();
        var cred = await _db.LichessEngineCredentials.AsNoTracking().FirstOrDefaultAsync(c => c.UserId == userId, ct);
        var own = cred is null ? null : _encryption.TryDecrypt(cred.EncryptedToken);
        return string.IsNullOrWhiteSpace(own) ? null : own;
    }

    /// <summary>Frische Speicher-Einträge der Stellungen, in Portionen (ein IN mit tausenden Werten
    /// wäre für MariaDB zu lang). Schlüssel im Ergebnis = Stellungs-Schlüssel ohne Präfix.</summary>
    private async Task<Dictionary<string, ExplorerPositionStats>> LoadCacheAsync(
        ExplorerQuery query, IEnumerable<string> positionKeys, CancellationToken ct)
    {
        var result = new Dictionary<string, ExplorerPositionStats>(StringComparer.Ordinal);
        var freshSince = _time.GetUtcNow().UtcDateTime - (query.Since is null ? CacheTtl : RecentCacheTtl);
        var prefix = query.CachePrefix;
        foreach (var chunk in positionKeys.Select(k => prefix + k).Chunk(CacheChunk))
        {
            var rows = await _db.LichessExplorerCacheEntries.AsNoTracking()
                .Where(e => chunk.Contains(e.CacheKey) && e.FetchedAt >= freshSince)
                .Select(e => new { e.CacheKey, e.Json })
                .ToListAsync(ct);
            foreach (var row in rows)
                if (ExplorerPositionStats.FromJson(row.Json) is { } stats)
                    result[row.CacheKey[prefix.Length..]] = stats;
        }
        return result;
    }

    private async Task StoreAsync(string cacheKey, ExplorerPositionStats stats, CancellationToken ct)
    {
        var now = _time.GetUtcNow().UtcDateTime;
        var row = await _db.LichessExplorerCacheEntries.FirstOrDefaultAsync(e => e.CacheKey == cacheKey, ct);
        if (row is null)
            _db.LichessExplorerCacheEntries.Add(new LichessExplorerCacheEntry { CacheKey = cacheKey, Json = stats.ToJson(), FetchedAt = now });
        else
        {
            row.Json = stats.ToJson();
            row.FetchedAt = now;
        }
        // Zwei Läufe, die dieselbe Stellung gleichzeitig holen: der zweite Eintrag ist überflüssig, kein Fehler.
        await _db.SaveIgnoringUniqueRaceAsync(_logger, ct);
    }
}
