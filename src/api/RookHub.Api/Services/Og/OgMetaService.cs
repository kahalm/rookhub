using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Validation;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Tournaments;
using RookHub.Api.Services.Tournaments.Live;
using RookHub.Api.DTOs.Games;

namespace RookHub.Api.Services.Og;

/// <summary>Auflösung einer öffentlichen Route zu Open-Graph-Metadaten + der zu rendernden Brett-FEN.</summary>
public record OgPage(string Title, string Description, string ImageUrl, string CanonicalUrl, string Type = "website", string SiteName = "RookHub",
    string? ImageAlt = null);

/// <summary>Die für das Brett-Bild aufgelöste Stellung (FEN + Perspektive), bei einer analysierten Partie dazu die
/// Bewertungskurve (<see cref="OgMetaService.CurveOf"/>).</summary>
/// <para>Mit <paramref name="Card"/> rendert der Controller eine Karte mit Text (<see cref="OgImageService.RenderCard"/>);
/// <paramref name="MaxAge"/> = wie lange das Bild gecacht werden darf (<c>null</c> = eine Woche, unveränderlich).</para>
public record OgBoard(string Fen, bool Flip, IReadOnlyList<double?>? Curve = null, OgImageService.TrainCard? Train = null,
    OgCard? Card = null, TimeSpan? MaxAge = null, OgYearCard? Year = null);

/// <summary>
/// Liest aus einer öffentlichen SPA-Route (<c>/g/{token}</c>, <c>/puzzles/*</c>, <c>/t/{id}</c>) die Daten
/// für die Link-Vorschau: Titel/Beschreibung/Bild-URL (für <see cref="OgController"/>) sowie die FEN, aus
/// der <see cref="OgImageService"/> das Brett rendert. Alles best-effort — bei jedem Fehler <c>null</c>,
/// der Controller liefert dann die unveränderte SPA aus bzw. kein Bild.
/// </summary>
public partial class OgMetaService
{
    private readonly SavedGameService _games;
    private readonly PuzzleService _puzzles;
    private readonly BookPuzzleService _bookPuzzles;
    private readonly CrawlerProxyService _crawler;
    private readonly AppDbContext _db;
    private readonly ILogger<OgMetaService> _logger;
    private readonly GameReconstructionService? _reconstructions;
    private readonly SharedLineService? _sharedLines;
    private readonly WeeklyPostService? _weekly;
    private readonly WorksheetService? _worksheets;
    private readonly LeagueService? _league;
    private readonly LeagueGameShares? _leagueGames;
    private readonly ClubGameLinks? _clubGames;
    private readonly LeagueShareClubGames? _leagueClubGames;
    private readonly AnonGameShares? _anonGames;
    private readonly TrainingVideos.TrainingLessonShares? _lessonShares;
    private readonly TrainingVideos.TrainingVideoService? _lessons;
    private readonly Engines.LocalExplorerClient? _explorer;
    private readonly Microsoft.Extensions.Caching.Memory.IMemoryCache? _memory;
    private readonly OwnGameSummaries? _ownSummaries;
    private readonly Social.YearReviews.YearReviewService? _yearReviews;

    private const string StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    public OgMetaService(SavedGameService games, PuzzleService puzzles, BookPuzzleService bookPuzzles,
        CrawlerProxyService crawler, AppDbContext db, ILogger<OgMetaService> logger,
        GameReconstructionService? reconstructions = null, SharedLineService? sharedLines = null,
        WeeklyPostService? weekly = null, WorksheetService? worksheets = null,
        LeagueService? league = null, LeagueGameShares? leagueGames = null, ClubGameLinks? clubGames = null,
        LeagueShareClubGames? leagueClubGames = null, AnonGameShares? anonGames = null,
        TrainingVideos.TrainingLessonShares? lessonShares = null, TrainingVideos.TrainingVideoService? lessons = null,
        Engines.LocalExplorerClient? explorer = null, Microsoft.Extensions.Caching.Memory.IMemoryCache? memory = null,
        OwnGameSummaries? ownSummaries = null, TournamentLiveService? live = null, ILiveTournamentData? liveData = null,
        BroadcastLiveHub? liveHub = null, Social.YearReviews.YearReviewService? yearReviews = null)
    {
        _yearReviews = yearReviews;
        _live = live;
        _liveData = liveData;
        _liveHub = liveHub;
        _ownSummaries = ownSummaries;
        _leagueClubGames = leagueClubGames;
        _anonGames = anonGames;
        _lessonShares = lessonShares;
        _lessons = lessons;
        _explorer = explorer;
        _memory = memory;
        _clubGames = clubGames;
        _league = league;
        _leagueGames = leagueGames;
        _worksheets = worksheets;
        _weekly = weekly;
        _reconstructions = reconstructions;
        _sharedLines = sharedLines;
        _games = games;
        _puzzles = puzzles;
        _bookPuzzles = bookPuzzles;
        _crawler = crawler;
        _db = db;
        _logger = logger;
    }

    /// <summary>Die öffentliche Kennung eines Kalendereintrags: chess-results-Nummer oder <c>f&lt;FIDE-Nr.&gt;</c> usw.</summary>
    private static readonly Regex CalendarId = new("^[A-Za-z0-9_-]{1,24}$", RegexOptions.Compiled);

    /// <summary>Zerlegt einen Original-Pfad in (kind, id), oder null wenn keine vorschaubare Route. <paramref name="site"/> = Wert von
    /// <c>X-Og-Site</c>: LeagueHub hat eigene Routen (<c>/s/{token}</c>, <c>/partie/{token}</c>) und keine der RookHub-Routen.</summary>
    public static (string Kind, string Id)? ParsePath(string? path, string? site = null)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        if (string.Equals(site, OgIndexHtmlProvider.LeagueHubSite, StringComparison.OrdinalIgnoreCase)) return ParseLeagueHubPath(path);
        // Query abschneiden, führenden Slash entfernen.
        var q = path.IndexOf('?');
        var query = q >= 0 ? path[(q + 1)..] : string.Empty;
        if (q >= 0) path = path[..q];
        var segments = path.Trim('/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 0) return null;

        // Kalendereintrag der Turnierseite: /tournaments/calendar/{id} — oder die ältere Form ?t={id}, wie sie in den
        // Benachrichtigungen steht (TournamentDirectoryService.DetailLink).
        if (segments is ["tournaments", "calendar", ..])
        {
            if (segments.Length >= 3) return ("calendar", segments[2]);
            var t = query.Split('&').Select(p => p.Split('=', 2))
                .FirstOrDefault(p => p.Length == 2 && p[0] == "t")?[1];
            return string.IsNullOrWhiteSpace(t) ? null : ("calendar", Uri.UnescapeDataString(t));
        }

        // Live-Bretter der Turnierseite (/tournaments/{id}/live?round=&team=&player=, 1.024.0) — nur auf der Turnierseite;
        // RookHub selbst kennt die Route nicht (dort leitet /tournaments/… auf die Turnierseite um).
        if (segments is ["tournaments", var liveId, "live"])
            return string.Equals(site, OgIndexHtmlProvider.TurnierSite, StringComparison.OrdinalIgnoreCase) ? (LiveKind, liveId) : null;
        // Geteilte, lebende Ansicht /live/{token} (1.029.0) — Vorschau aus dem AKTUELLEN Stand der Ansicht.
        if (segments is ["live", var viewToken])
            return string.Equals(site, OgIndexHtmlProvider.TurnierSite, StringComparison.OrdinalIgnoreCase) ? (LiveViewKind, viewToken) : null;

        // Teilen-Links mit Vorschau seit 2026-11-22: /tl, /ga/…/summary, /s/…/club-games/{id}, /explorer/game/masters/{id}
        if (ParseShareRoute(segments) is { } share) return share;

        switch (segments[0])
        {
            case "g" when segments.Length >= 2:
                return ("game", segments[1]);
            // Geteilte Vereinspartie (2026-11-22) samt ihrer Zusammenfassung /cg/{token}/summary — wie /g/.
            case "cg" when segments.Length >= 2:
                return (ClubGameKind, segments[1]);
            case "t" when segments.Length >= 2:
                return ("tournament", segments[1]);
            case "r" when segments.Length == 2:
                return ("recon", segments[1]);
            case "l" when segments.Length == 2:
                return ("line", segments[1]);
            case "w" when segments.Length == 2:
                return ("worksheet", segments[1]);
            case "weekly" when segments.Length == 2 && int.TryParse(segments[1], out _):
                return ("weekly", segments[1]);
            // Geteilte Stellung (⋮ → „Stellung teilen", position-links.util.ts): /analysis?fen=…&orientation=black
            case "analysis" when segments.Length == 1:
            {
                var pairs = query.Split('&').Select(p => p.Split('=', 2)).Where(p => p.Length == 2).ToList();
                string? Get(string n) => pairs.FirstOrDefault(p => p[0] == n) is { } hit ? Uri.UnescapeDataString(hit[1].Replace('+', ' ')) : null;
                return PositionId(Get("fen"), Get("orientation")) is { } pos ? ("position", pos) : null;
            }
            case "puzzles" when segments.Length >= 3 && segments[1] == "book":
                return ("book", segments[2]);
            case "puzzles" when segments.Length >= 3 && segments[1] == "daily":
                return ("daily", segments[2]);
            case "puzzles" when segments.Length >= 2 && int.TryParse(segments[1], out _):
                return ("puzzle", segments[1]);
            default:
                return null;
        }
    }

    /// <summary>LeagueHub: geteilte Begegnung <c>/s/{token}</c> (mit gewählter Runde <c>?runde=N</c> → <c>{token}~{N}</c>, wie die
    /// Seite abfragt) und Ligapartie <c>/partie/{token}</c>. Hochladen/Formular unter <c>/s/{token}/…</c> bleiben ohne Vorschau.</summary>
    private static (string Kind, string Id)? ParseLeagueHubPath(string path)
    {
        var segments = path.Split('?')[0].Trim('/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments is ["partie", var game]) return ("lgame", game);
        if (segments is not ["s", var token] || token.Contains(LeagueService.ShareRoundSeparator)) return null;
        return int.TryParse(QueryParam(path, "runde"), NumberStyles.None, CultureInfo.InvariantCulture, out var round) && round > 0
            ? ("league", $"{token}{LeagueService.ShareRoundSeparator}{round}")
            : ("league", token);
    }

    /// <summary>Ein Wert aus dem Query-Teil des Pfads (oder null).</summary>
    internal static string? QueryParam(string? path, string name)
    {
        var q = path?.IndexOf('?') ?? -1;
        if (q < 0) return null;
        var hit = path![(q + 1)..].Split('&').Select(p => p.Split('=', 2)).FirstOrDefault(p => p.Length == 2 && p[0] == name);
        return hit == null ? null : Uri.UnescapeDataString(hit[1]);
    }

    /// <param name="course">Der nginx hat die Anfrage als Kurs-Kurz-URL markiert (<c>X-Og-Route: course</c>, nur RookHub, nur
    /// Vorschau-Bots) — dann gilt NUR <see cref="ParseCoursePath"/>.</param>
    public async Task<OgPage?> ResolvePageAsync(string? path, string baseUrl, CancellationToken ct = default, string? site = null, bool course = false)
    {
        var parsed = course ? (string.IsNullOrEmpty(site) ? ParseCoursePath(path) : null) : ParsePath(path, site);
        if (parsed is null) return null;
        var (kind, id) = parsed.Value;
        var canonical = $"{baseUrl}{path}";
        var img = $"{baseUrl}/api/og/img/{kind}/{Uri.EscapeDataString(id)}.png";

        try
        {
            switch (kind)
            {
                case "game":
                {
                    var g = await _games.GetSharedAsync(id);
                    if (g is null) return null;
                    // Titel vor dem Namen (1.009.0): „Oberschmid, Patrik – IM Grötz, Harald“
                    var white = PlayerTitles.WithTitle(g.WhiteTitle, string.IsNullOrWhiteSpace(g.White) ? "?" : g.White!);
                    var black = PlayerTitles.WithTitle(g.BlackTitle, string.IsNullOrWhiteSpace(g.Black) ? "?" : g.Black!);
                    // Elo im Namen (0.737.0): „Mitteregger, Gottfried (Elo 1826) – Erlacher, Herbert (Elo 1712)"
                    var title = GameTitle(white, g.WhiteElo, black, g.BlackElo);
                    var descParts = new List<string>();
                    if (!string.IsNullOrWhiteSpace(g.Result)) descParts.Add(g.Result!);
                    if (!string.IsNullOrWhiteSpace(g.Source)) descParts.Add(g.Source!);
                    descParts.Add("Partie auf RookHub nachspielen");
                    // „Kurz erzählt" (0.541.0) statt der dürren Kopfzeile, sobald es die Nacherzählung gibt.
                    var description = string.IsNullOrWhiteSpace(g.Recap) ? string.Join(" · ", descParts) : g.Recap!;
                    // Roter Faden der Zusammenfassung (Wunsch 2026-11-25): auf /g/{token}/summary die Beschreibung, auf /g/{token}
                    // nur ohne „Kurz erzählt“. Derselbe Text, den der Link unter /summary zeigt (OwnGameSummaries.GetSharedAsync).
                    var summaryPath = IsSummaryPath(path);
                    if ((summaryPath || string.IsNullOrWhiteSpace(g.Recap)) && _ownSummaries is not null
                        && RedThreadDescription((await _ownSummaries.GetSharedAsync(id, ct))?.RedThread) is { } ownThread)
                        description = ownThread;
                    // Mit Roast geteilt (0.742.0, /g/{token}?roast={id}): der freigegebene Roast-Text ist die Beschreibung.
                    if (int.TryParse(QueryParam(path, "roast"), out var roastId))
                    {
                        var roast = await _db.GameRoasts.AsNoTracking()
                            .Where(r => r.Id == roastId && r.SharedAt != null
                                && _db.SavedGames.Any(s => s.Id == r.SavedGameId && s.ShareToken == id))
                            .Select(r => new { r.Text, r.Language })
                            .FirstOrDefaultAsync(ct);
                        if (roast != null && !string.IsNullOrWhiteSpace(roast.Text))
                            description = PieceLetters.Convert(roast.Text, "en", roast.Language);
                    }
                    // Mit der Analyse bekommt das Bild die Kurve — unter NEUER Adresse: das Bild ist „immutable" gecacht,
                    // und Discord & Co. merken sich Bilder ohnehin nach der Adresse.
                    var evals = await _games.GetSharedEvalsAsync(id, null, ct);
                    var version = CurveVersion(evals);
                    // Trainingslink (0.745.0, /g/{token}?train=white|black, Fehler-Training seit 0.741.0): eigene Karte mit
                    // Überschrift „Verbessere dich" und den Fehlern dieser Seite in der Kurve.
                    if (QueryParam(path, "train") is "white" or "black" && QueryParam(path, "train") is { } side)
                    {
                        // Englisch (Wunsch 2026-10-21: „mach das default englisch") — die Vorschau sieht jeder, gleich welche Sprache.
                        var trainDesc = TrainDescription(white, black, side, TrainMarks(evals, side == "white").Count);
                        var trainImg = $"{baseUrl}/api/og/img/train/{side}-{Uri.EscapeDataString(id)}.png";
                        // `l=en`: neue Adresse für die englische Karte — das Bild ist eine Woche „immutable" gecacht, Messenger
                        // merken es sich nach der Adresse und zeigten sonst weiter die deutsche.
                        return new OgPage(TrainTitle, trainDesc, version == null ? $"{trainImg}?l=en" : $"{trainImg}?v={version}&l=en", canonical, "article");
                    }
                    // Markierte Stellung (`?ply=n`, Sprung aus einer geernteten Aufgabe): das Bild zeigt die Stellung nach n Halbzügen.
                    if (int.TryParse(QueryParam(path, "ply"), out var ply) && ply > 0)
                    {
                        var at = GamePlies.Parse(g.Pgn, MaxPlies) is { } gp && ply <= gp.Plies.Count ? MoveLabel(gp.Plies, ply) : null;
                        if (at != null)
                        {
                            var plyImg = $"{baseUrl}/api/og/img/gameply/{ply}-{Uri.EscapeDataString(id)}.png?c={CardVersion}{(version == null ? "" : $"&v={version}")}";
                            return new OgPage(title, $"Position after {at} · {string.Join(" · ", descParts.Take(descParts.Count - 1).Append("replay the game on RookHub"))}",
                                plyImg, canonical, "article");
                        }
                    }
                    return new OgPage(title, description, $"{img}?c={CardVersion}{(version == null ? "" : $"&v={version}")}", canonical, "article");
                }
                case ClubGameKind:
                    return await ResolveClubGamePageAsync(id, path, baseUrl, img, canonical, ct);
                case YearReviewKind:
                case LessonKind:
                case LessonDrillKind:
                case LeagueClubGameKind:
                case AnonSummaryKind:
                case MasterGameKind:
                case CourseKind:
                    return await ResolveSharePageAsync(kind, id, path, img, canonical, ct);
                case "recon":
                case "line":
                    return await ResolveSharedPageAsync(kind, id, img, canonical, ct);
                case "worksheet":
                    return await ResolveWorksheetPageAsync(id, img, canonical);
                case "league":
                case "lgame":
                    return await ResolveLeaguePageAsync(kind, id, img, canonical, ct);
                case "puzzle":
                case "book":
                case "daily":
                case "weekly":
                case "position":
                    return await ResolvePuzzlePageAsync(kind, id, path, baseUrl, img, canonical, ct);
                case "tournament":
                {
                    if (!TournamentIdValidator.IsValid(id)) return null;
                    var name = await TryTournamentNameAsync(id, ct);
                    var title = name ?? "Schachturnier";
                    return new OgPage(title, "Turnierdaten live auf RookHub", img, canonical);
                }
                case LiveKind:
                    return await ResolveLivePageAsync(id, path, baseUrl, canonical, ct);
                case LiveViewKind:
                    return await ResolveLiveViewPageAsync(id, baseUrl, canonical, ct);
                case "calendar":
                {
                    // Ein geteilter Kalender-Link soll im Vorschaufenster die ECKDATEN zeigen (Termin, Ort, Bedenkzeit,
                    // Runden …) — vorher bekam er nur die allgemeine Seitenvorschau der Turnierseite.
                    if (!CalendarId.IsMatch(id)) return null;
                    var entry = await _db.TournamentDirectoryEntries.AsNoTracking()
                        .FirstOrDefaultAsync(e => e.PublicId == id, ct);
                    if (entry is null) return null;
                    return new OgPage(entry.Name, CalendarDescription(entry), img, canonical, "article");
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "OG: ResolvePage für {Path} fehlgeschlagen.", path);
        }
        return null;
    }

    /// <summary>Löst die zu rendernde Brett-Stellung für ein (kind,id) auf.</summary>
    public async Task<OgBoard?> ResolveBoardAsync(string kind, string id, CancellationToken ct = default)
    {
        try
        {
            switch (kind)
            {
                case "game":
                {
                    var g = await _games.GetSharedAsync(id);
                    if (g is null) return null;
                    // Aus der Sicht des Teilenden: spielte er Schwarz, wird auch die Vorschau gedreht. Die Kurve dreht nicht
                    // mit — wie auf der Seite steht Weiß unten.
                    var curve = CurveOf(await _games.GetSharedEvalsAsync(id, null, ct));
                    return new OgBoard(EndFenFromPgn(g.Pgn), Flip: g.OwnerSide == "black", Curve: curve,
                        Card: GameCard(g, null, curve));
                }
                case "gameply":
                {
                    // „<ply>-<token>" (das Token darf Bindestriche tragen)
                    var dash = id.IndexOf('-');
                    if (dash <= 0 || !int.TryParse(id[..dash], out var ply) || ply <= 0) return null;
                    var g = await _games.GetSharedAsync(id[(dash + 1)..]);
                    if (g is null) return null;
                    var curve = CurveOf(await _games.GetSharedEvalsAsync(id[(dash + 1)..], null, ct));
                    var card = GameCard(g, ply, curve);
                    return new OgBoard(card.Boards[0].Fen, card.Boards[0].Flip, curve, Card: card);
                }
                case ClubGameKind:
                case ClubTrainKind:
                    return await ResolveClubGameBoardAsync(kind, id, ct);
                case YearReviewKind:
                case LessonKind:
                case LessonDrillKind:
                case LeagueClubGameKind:
                case AnonSummaryKind:
                case MasterGameKind:
                case CourseKind:
                    return await ResolveShareBoardAsync(kind, id, ct);
                case "recon":
                case "line":
                    return await ResolveSharedBoardAsync(kind, id, ct);
                case "worksheet":
                    return await ResolveWorksheetBoardAsync(id);
                case "league":
                case "lgame":
                    return await ResolveLeagueBoardAsync(kind, id, ct);
                case "train":
                {
                    // „white-<token>" bzw. „black-<token>" (das Token selbst darf Bindestriche tragen)
                    var dash = id.IndexOf('-');
                    if (dash <= 0) return null;
                    var side = id[..dash];
                    if (side is not ("white" or "black")) return null;
                    var token = id[(dash + 1)..];
                    var g = await _games.GetSharedAsync(token);
                    if (g is null) return null;
                    return TrainBoard(g.Pgn, g.White, g.Black, await _games.GetSharedEvalsAsync(token, null, ct), side);
                }
                case "puzzle":
                case "book":
                case "daily":
                case "weekly":
                case "position":
                    return await ResolvePuzzleBoardAsync(kind, id, ct);
                case "tournament":
                    // Turniere haben keine einzelne Stellung → generisches Schach-Motiv (Grundstellung).
                    return TournamentIdValidator.IsValid(id) ? new OgBoard(StartFen, Flip: false) : null;
                case "calendar":
                    return CalendarId.IsMatch(id) ? new OgBoard(StartFen, Flip: false) : null;
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "OG: ResolveBoard für {Kind}/{Id} fehlgeschlagen.", kind, id);
        }
        return null;
    }

    /// <summary>Kurvenhöhe wie <c>graphHeight</c> im Client (<c>game-review.util.ts</c>): 0..100, 50 = ausgeglichen, Weiß-Sicht;
    /// linear bis ±<see cref="GraphCapPawns"/> Bauern, Matt am Rand.</summary>
    public const double GraphCapPawns = 10;

    internal static double? GraphHeight(int? cp, int? mate)
    {
        if (mate is int m) return m > 0 ? 100 : m < 0 ? 0 : null;
        if (cp is not int c) return null;
        var pawns = Math.Clamp(c / 100.0, -GraphCapPawns, GraphCapPawns);
        return 50 + 50 * pawns / GraphCapPawns;
    }

    /// <summary>
    /// Die Bewertungskurve für das Vorschaubild: ein Punkt je Stellung vor jedem Halbzug plus der nach dem letzten
    /// (<see cref="GameEvalsDto.Final"/>), <c>null</c> = Lücke. Nur mit FERTIGER Analyse — eine halbe Kurve sähe im geteilten
    /// Bild wie das Ende der Partie aus. Weniger als zwei Punkte: keine Kurve.
    /// </summary>
    /// <summary>Überschrift der Trainingslink-Karte (Wunsch 2026-10-10).</summary>
    internal const string TrainTitle = "Improve your chess — replay your mistakes";
    internal const string TrainHeadline = "Improve your chess";
    internal const string TrainSubline = "Replay your mistakes";

    /// <summary>Ab diesem Verlust (Prozentpunkte Gewinnchance, ausschließlich) trainiert die Seite einen Zug: Ungenauigkeit,
    /// Fehler, grober Fehler — Spiegel von <c>CLASS_LIMITS.good</c> + <c>TRAINED_CLASSES</c> im Client.</summary>
    internal const double TrainedLossAbove = 5;

    /// <summary>
    /// Die Fehler einer Seite als Kurven-Index der Stellung NACH dem Zug — dieselben, die das Fehler-Training der Seite
    /// zeigt (<c>collectMistakes</c>, Fix 2026-10-21: die Vorschau sagte „4 Fehler", das Training hatte 6, weil hier nur
    /// Fehler ab 10 Punkten zählten): mehr als <see cref="TrainedLossAbove"/> Prozentpunkte Gewinnchance verloren, nicht der
    /// Bestzug der Engine, und der Ziehende stand davor nicht ohnehin auf Verlust (<c>GameMistakes.LostAnyway</c>). „Danach" ist die nächste Stellung, sonst die Bewertung des gespielten Kandidaten (wie
    /// <c>reviewGame</c>). Weiß zieht die geraden Halbzüge (Partie ab der Grundstellung); ohne Bewertung zählt der Zug nicht.
    /// </summary>
    internal static List<int> TrainMarks(GameEvalsDto? evals, bool white)
    {
        var marks = new List<int>();
        if (evals is null || evals.Status != "done" || evals.Total <= 0) return marks;
        var byPly = evals.Plies.GroupBy(p => p.Ply).ToDictionary(g => g.Key, g => g.First());
        double? Win(int i)
        {
            if (i == evals.Total) return evals.Final is { } f ? WinPercent(f.Cp, f.Mate) : null;
            return byPly.TryGetValue(i, out var p) ? WinPercent(p.Cp, p.Mate) : null;
        }
        for (var k = white ? 0 : 1; k < evals.Total; k += 2)
        {
            if (!byPly.TryGetValue(k, out var row) || Win(k) is not double before) continue;
            if (!string.IsNullOrEmpty(row.BestUci) && string.Equals(row.BestUci, row.PlayedUci, StringComparison.OrdinalIgnoreCase)) continue;
            // Ohnehin verloren (ab −4 vor dem Zug, 2026-11-15): das Training zeigt den Zug nicht mehr, die Karte zählt ihn nicht.
            if (Services.Games.GameMistakes.LostAnyway(row.Cp, row.Mate, white)) continue;
            if ((Win(k + 1) ?? WinPercent(row.PlayedCp, row.PlayedMate)) is not double after) continue;
            var drop = white ? before - after : after - before;
            // Meister-Buchzug (0.978.0): eine Ungenauigkeit (bis 10 Punkte) ist dort kein Fehler — wie im Training.
            if (drop <= Services.Games.GameMistakes.InaccuracyLimit && evals.MasterBookPlies.Contains(k)) continue;
            if (drop > TrainedLossAbove) marks.Add(k + 1);
        }
        return marks;
    }

    /// <summary>Gewinnchance von Weiß in Prozent (Lichess-Formel wie <c>winPercent</c> im Client), Matt = 100/0.</summary>
    internal static double? WinPercent(int? cp, int? mate)
    {
        if (mate is int m) return m > 0 ? 100 : m < 0 ? 0 : null;
        if (cp is not int c) return null;
        return 50 + 50 * (2 / (1 + Math.Exp(-0.00368208 * c)) - 1);
    }

    internal static IReadOnlyList<double?>? CurveOf(GameEvalsDto? evals)
    {
        if (evals is null || evals.Status != "done" || evals.Total <= 0) return null;
        var byPly = evals.Plies.GroupBy(p => p.Ply).ToDictionary(g => g.Key, g => g.First());
        var curve = new List<double?>(evals.Total + 1);
        for (var i = 0; i < evals.Total; i++)
            curve.Add(byPly.TryGetValue(i, out var p) ? GraphHeight(p.Cp, p.Mate) : null);
        curve.Add(evals.Final is { } f ? GraphHeight(f.Cp, f.Mate) : null);
        return curve.Count(v => v is not null) >= 2 ? curve : null;
    }

    /// <summary>Kennung der Kurve für die Bild-Adresse: Analyse + Stand der Vertiefung (die Kurve wird dabei genauer).</summary>
    internal static string? CurveVersion(GameEvalsDto? evals)
        => CurveOf(evals) is not null && evals!.AnalysisId is int id ? $"{id}-{evals.Refined}" : null;

    /// <summary>Endstellung einer Partie aus dem PGN (Fallback: Grundstellung).</summary>
    private static string EndFenFromPgn(string pgn)
    {
        if (!string.IsNullOrWhiteSpace(pgn) && ChessBoard.TryLoadFromPgn(pgn, out var board) && board is not null)
        {
            try { return board.ToFen(); } catch { /* fällt auf Startstellung zurück */ }
        }
        return StartFen;
    }

    private static bool TryParseDaily(string s, out DateOnly date)
    {
        if (string.Equals(s, "today", StringComparison.OrdinalIgnoreCase))
        {
            date = DateOnly.FromDateTime(DateTime.UtcNow);
            return true;
        }
        return DateOnly.TryParseExact(s, "yyyyMMdd", null,
            System.Globalization.DateTimeStyles.None, out date);
    }

    /// <summary>
    /// Die Eckdaten eines Kalendereintrags als EINE Zeile fürs Vorschaufenster — nur was bekannt ist, in fester
    /// Reihenfolge: Termin · Ort · Tempo (Bedenkzeit) · Runden · Teilnehmer · Mannschaft · Veranstalter. Ein aus dem
    /// Kalender genommenes Turnier sagt das vorn.
    /// </summary>
    internal static string CalendarDescription(TournamentDirectoryEntry e)
    {
        var parts = new List<string>();
        if (DateRange(e.StartDate, e.EndDate) is { } dates) parts.Add(dates);

        var place = !string.IsNullOrWhiteSpace(e.GeoPlaceName) ? e.GeoPlaceName : e.LocationText;
        if (!string.IsNullOrWhiteSpace(place)) parts.Add(Shorten(place.Trim(), 60));

        var speed = e.Speed switch
        {
            TournamentSpeed.Standard => "Turnierschach",
            TournamentSpeed.Rapid => "Schnellschach",
            TournamentSpeed.Blitz => "Blitz",
            _ => null,
        };
        var tc = string.IsNullOrWhiteSpace(e.TimeControlText) ? null : Shorten(e.TimeControlText.Trim(), 40);
        if (speed is not null || tc is not null)
            parts.Add(speed is not null && tc is not null ? $"{speed} ({tc})" : speed ?? tc!);

        if (e.Rounds is > 0) parts.Add(e.Rounds == 1 ? "1 Runde" : $"{e.Rounds} Runden");
        if (e.PlayerCount is > 0) parts.Add($"{e.PlayerCount} Teilnehmer");
        if (e.Kind == TournamentKind.Team) parts.Add("Mannschaftsturnier");
        if (!string.IsNullOrWhiteSpace(e.Organizer)) parts.Add($"Veranstalter: {Shorten(e.Organizer.Trim(), 50)}");

        var line = parts.Count == 0 ? "Turnier im Kalender der Turnierseite" : string.Join(" · ", parts);
        return e.RemovedAt is null ? line : $"Nicht mehr ausgeschrieben · {line}";
    }

    /// <summary>„27.09.2026", „27.–29.09.2026", „30.09.–02.10.2026", „30.12.2026–02.01.2027".</summary>
    internal static string? DateRange(DateOnly? start, DateOnly? end)
    {
        if (start is null && end is null) return null;
        var inv = CultureInfo.InvariantCulture;
        var a = start ?? end!.Value;
        var b = end ?? a;
        if (b <= a) return a.ToString("dd.MM.yyyy", inv);
        if (a.Year != b.Year) return $"{a.ToString("dd.MM.yyyy", inv)}–{b.ToString("dd.MM.yyyy", inv)}";
        if (a.Month != b.Month) return $"{a.ToString("dd.MM.", inv)}–{b.ToString("dd.MM.yyyy", inv)}";
        return $"{a.ToString("dd.", inv)}–{b.ToString("dd.MM.yyyy", inv)}";
    }

    private static string Shorten(string s, int max) => s.Length <= max ? s : s[..(max - 1)].TrimEnd() + "…";

    private async Task<string?> TryTournamentNameAsync(string id, CancellationToken ct)
    {
        try
        {
            var json = await _crawler.GetAsync($"/api/tournaments/{id}", ct);
            foreach (var key in new[] { "name", "tournamentName", "title", "eventName" })
            {
                if (json.ValueKind == JsonValueKind.Object &&
                    json.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.String)
                {
                    var s = v.GetString();
                    if (!string.IsNullOrWhiteSpace(s)) return s;
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "OG: Turniername für {Id} nicht auflösbar.", id);
        }
        return null;
    }
}
