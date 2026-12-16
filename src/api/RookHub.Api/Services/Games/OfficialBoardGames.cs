using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.Services.Games;

/// <summary>Eine klassische Partie, die laut Liga oder Spielerkarte wirklich gespielt wurde. <see cref="Side"/> und <see cref="Points"/>
/// aus Sicht des Kontoinhabers; <see cref="Date"/> = Rundentag, <c>null</c> = unbekannt.</summary>
internal sealed record OfficialBoardGame(string Kind, int Tnr, int Round, DateOnly? Date, string Opponent, string? Side, double? Points, string Tournament)
{
    public const string League = "league", Single = "tournament";
}

/// <summary>
/// Die gespielten klassischen Partien aus Liga (<see cref="LeagueGame"/>, FIDE-ID des Profils) und Einzelturnieren
/// (<see cref="PlayerTournamentResult.GamesJson"/>) — ohne spielfreie Runden und kampflose Partien — und ihre Zuordnung zu den
/// gespeicherten Partien (<see cref="Match"/>). Quelle für Trainingszeit UND Partienzahl des Jahresrückblicks.
/// </summary>
internal static partial class OfficialBoardGames
{
    /// <summary>So weit dürfen Tag der Partie und Rundentag auseinanderliegen, wenn nur Gegner und Farbe für die Zuordnung sprechen.</summary>
    internal const int DaysApart = 3;

    public static async Task<List<OfficialBoardGame>> LoadAsync(AppDbContext db, string? fideId, string? playerKey, CancellationToken ct)
    {
        var result = new List<OfficialBoardGame>();
        if (!string.IsNullOrEmpty(fideId)) result.AddRange(await LeagueAsync(db, fideId, ct));
        if (playerKey != null) result.AddRange(await TournamentsAsync(db, playerKey, ct));
        return result;
    }

    private static async Task<List<OfficialBoardGame>> LeagueAsync(AppDbContext db, string fide, CancellationToken ct)
    {
        var games = await db.LeagueGames.AsNoTracking()
            .Where(g => (g.HomeFide == fide || g.AwayFide == fide) && g.Forfeit == 0 && g.HomeScore != null)
            .Select(g => new { g.Tnr, g.Round, g.HomePlayer, g.AwayPlayer, g.HomeColor, g.HomeScore, Home = g.HomeFide == fide }).ToListAsync(ct);
        if (games.Count == 0) return [];
        var tnrs = games.Select(g => g.Tnr).Distinct().ToList();
        var ids = tnrs.Select(Text).ToList();
        var fast = await db.TournamentTimeControls.AsNoTracking()
            .Where(t => ids.Contains(t.ChessResultsId) && (t.Speed == TournamentSpeed.Rapid || t.Speed == TournamentSpeed.Blitz))
            .Select(t => t.ChessResultsId).ToListAsync(ct);
        var dates = (await db.LeagueRounds.AsNoTracking().Where(r => tnrs.Contains(r.Tnr)).Select(r => new { r.Tnr, r.Round, r.Date }).ToListAsync(ct))
            .GroupBy(r => (r.Tnr, r.Round)).ToDictionary(r => r.Key, r => r.First().Date);
        var names = await db.LeagueTournaments.AsNoTracking().Where(t => tnrs.Contains(t.Tnr)).ToDictionaryAsync(t => t.Tnr, t => t.Name, ct);
        return games.Where(g => !fast.Contains(Text(g.Tnr))).Select(g => new OfficialBoardGame(OfficialBoardGame.League, g.Tnr, g.Round,
            dates.GetValueOrDefault((g.Tnr, g.Round)), (g.Home ? g.AwayPlayer : g.HomePlayer) ?? string.Empty,
            g.HomeColor is "w" or "s" ? (g.HomeColor == "w") == g.Home ? "white" : "black" : null,
            g.Home ? g.HomeScore : 1 - g.HomeScore, names.GetValueOrDefault(g.Tnr) ?? string.Empty)).ToList();
    }

    private static async Task<List<OfficialBoardGame>> TournamentsAsync(AppDbContext db, string playerKey, CancellationToken ct)
    {
        var rows = await (
            from r in db.PlayerTournamentResults.AsNoTracking()
            where r.PlayerKey == playerKey && r.GamesJson != null && r.CardVersion >= TournamentHistoryService.CurrentCardVersion
            join t in db.TournamentTimeControls.AsNoTracking() on r.ChessResultsId equals t.ChessResultsId
            where t.Speed == TournamentSpeed.Standard
            select new { r.ChessResultsId, r.TournamentName, r.GamesJson }).ToListAsync(ct);
        var cards = rows.Select(r => (Tnr: int.TryParse(r.ChessResultsId, out var n) ? n : 0, r.TournamentName, r.GamesJson)).Where(r => r.Tnr > 0).ToList();
        if (cards.Count == 0) return [];
        var numbers = cards.Select(c => c.Tnr).ToList();
        // Ein Turnier, das selbst als Liga geführt wird, steht schon in den Ligapartien.
        var leagues = (await db.LeagueTournaments.AsNoTracking().Where(l => numbers.Contains(l.Tnr)).Select(l => l.Tnr).ToListAsync(ct)).ToHashSet();
        return cards.Where(c => !leagues.Contains(c.Tnr)).SelectMany(c => PlayerTournamentGame.Parse(c.GamesJson).Select(g => new OfficialBoardGame(
            OfficialBoardGame.Single, c.Tnr, g.Round, g.Date, Surname(g.Opponent), g.Color switch { "w" => "white", "b" => "black", _ => null },
            (double?)g.Result, c.TournamentName))).ToList();
    }

    private static string Text(int tnr) => tnr.ToString(System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>Die Spielerkarte schreibt „Nachname Vorname“ ohne Komma: der Vorname fällt weg, sonst träfe er andere Gegner.</summary>
    internal static string Surname(string name)
    {
        var words = name.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return name.Contains(',') || words.Length < 2 ? name : string.Join(' ', words[..^1]);
    }

    /// <summary>
    /// Die Runde, zu der eine gespeicherte Partie gehört, oder <c>null</c>. Gegner und Farbe müssen passen. MIT Datum: dieselbe Runde
    /// der zugeordneten Liga, sonst dasselbe Turnier (der nächstliegende Tag — verlegte Partien), sonst höchstens
    /// <see cref="DaysApart"/> Tage Abstand. OHNE Datum nur, wenn auch Ergebnis und Turniername passen und GENAU eine Runde übrig bleibt.
    /// </summary>
    public static OfficialBoardGame? Match(BoardGameTimes.Game g, IReadOnlyList<OfficialBoardGame> official)
    {
        if (g.Side is null) return null;
        var fits = official.Where(o => o.Side is null || o.Side == g.Side).ToList();
        if (g.C is { Tnr: { } tnr, Round: { } round } && fits.FirstOrDefault(o => o.Tnr == tnr && o.Round == round) is { } same) return same;
        fits = fits.Where(o => BoardGameTimes.SameName(BoardGameTimes.Opponent(g), o.Opponent)).ToList();
        if (g.C.Date is { } day)
        {
            int Apart(OfficialBoardGame o) => o.Date is { } d ? Math.Abs(d.DayNumber - day.DayNumber) : int.MaxValue;
            return fits.Where(o => g.Tnr == o.Tnr || Apart(o) == 0 || (g.Tnr is null && Apart(o) <= DaysApart))
                .OrderByDescending(o => g.Tnr == o.Tnr).ThenBy(Apart).FirstOrDefault();
        }
        var left = fits.Where(o => o.Date != null && (g.Tnr is null || g.Tnr == o.Tnr) && g.Points is { } p && o.Points == p
            && (g.Tnr == o.Tnr || SameEvent(g.Event, o))).Take(2).ToList();
        return left.Count == 1 ? left[0] : null;
    }

    /// <summary>
    /// Kann das [Event] der Partie dieses Turnier meinen? Ein genanntes Jahr muss das der Runde sein; dazu ein gemeinsames Wort, eine
    /// Abkürzung des Turniernamens („SSM 26“ = Schwazer StadtMeisterschaft) oder ein Mannschaftsbewerb bei einer Ligarunde.
    /// </summary>
    internal static bool SameEvent(string? name, OfficialBoardGame o)
    {
        if (string.IsNullOrWhiteSpace(name) || o.Date is not { } date) return false;
        var years = YearRe().Matches(name).Select(m => int.Parse(m.Value.Length == 4 ? m.Value[2..] : m.Value)).ToList();
        if (years.Count > 0 && !years.Contains(date.Year % 100)) return false;
        if (TeamEventRe().IsMatch(name) != (o.Kind == OfficialBoardGame.League)) return false;
        if (o.Kind == OfficialBoardGame.League) return true;
        var theirs = Words(o.Tournament);
        var mine = Words(name);
        if (mine.Any(w => w.Length >= 5 && !Generic.Contains(w)
            && theirs.Any(t => t.Contains(w, StringComparison.Ordinal) || SavedGameOwnership.OneEditApart(t, w)))) return true;
        return name.Split(' ').Where(w => w.Length is >= 3 and <= 5 && w.All(char.IsUpper)).Select(w => w.ToLowerInvariant())
            .Any(w => theirs.Where(t => t[0] == w[0]).Any(t => IsSubsequence(w, string.Concat(theirs.SkipWhile(x => x != t)))));
    }

    /// <summary>Wörter, die fast jedes Turnier im Namen führt.</summary>
    private static readonly string[] Generic = ["schach", "schachopen", "turnier", "schachturnier", "chess", "tournament", "gruppe", "runde", "round"];

    private static List<string> Words(string name) =>
        name.Split([' ', ',', '.', '-', '–', '(', ')', '/', ':'], StringSplitOptions.RemoveEmptyEntries).Select(SavedGameOwnership.Fold).Where(w => w.Length > 0).ToList();

    private static bool IsSubsequence(string letters, string text)
    {
        var i = 0;
        foreach (var c in text) if (i < letters.Length && c == letters[i]) i++;
        return i == letters.Length;
    }

    /// <summary>Mannschaftsbewerb laut Name.</summary>
    [GeneratedRegex(@"liga|league|mannschaft|klasse\b|\bteam|\bTMM\b|\bMMM\b", RegexOptions.IgnoreCase)]
    internal static partial Regex TeamEventRe();

    /// <summary>„2026“, „2025/26“ oder „26“ — nicht die Zählung „26. Stadtopen“.</summary>
    [GeneratedRegex(@"\b(?:20\d{2}|[2-9]\d)\b(?!\.)")]
    private static partial Regex YearRe();
}
