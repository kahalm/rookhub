using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Models;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.Services.Games;

/// <summary>
/// Die eigenen klassischen Partien am Brett: Trainingszeit (1.159.0, seit 1.160.0 unabhängig von der Quelle) und Partienzahl des
/// Jahresrückblicks kommen aus DIESER einen Liste. Sie besteht aus den gespeicherten Partien (<c>SavedGames</c>, nie Online) und den
/// gespielten Runden aus Liga und Einzelturnier ohne gespeicherte Partie (<see cref="OfficialBoardGames"/>). Es gibt keine gespeicherte
/// Summe: gerechnet wird bei jedem Lesen. Regeln in <c>docs/api/trainingsziele.md</c>, Abschnitt „Partien am Brett“.
/// </summary>
internal static class BoardGameTimes
{
    /// <summary>So viele gleiche Halbzüge ab der Grundstellung machen zwei Partien desselben Tages zu derselben Partie.</summary>
    internal const int SamePlies = 24;

    internal sealed record Candidate(int Id, string Source, string? White, string? Black, DateOnly? Date, string? OwnerSide,
        string? TimeControl, int? ClubGameId, int? Tnr, int? Round, int? Minutes, bool FromForm, string? Result, SavedGameOwnership.Row Owner);

    /// <summary>Alle Brettpartien, die den Nutzer angehen — auch die, die nicht zählen (mit Grund).</summary>
    /// <param name="from">Was sicher davor liegt, fehlt im Ergebnis; undatierte Partien bleiben.</param>
    public static async Task<List<BoardGameTimeDto>> LoadAsync(AppDbContext db, int userId, DateOnly? from = null, CancellationToken ct = default)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(1);   // Zeitzonen: „heute“ darf schon morgen sein
        var earliest = from?.AddDays(-OfficialBoardGames.DaysApart);    // eine Partie darf vor ihrem Rundentag liegen
        var candidates = (await CandidatesAsync(db, userId, ct)).Where(c => c.Date is null || earliest is null || c.Date >= earliest).ToList();
        var me = await SavedGameOwnership.MeAsync(db, userId, ct);
        var profile = await db.UserProfiles.AsNoTracking().Where(p => p.UserId == userId).Select(p => new { p.LastName, p.FirstName, p.FideId, p.ChessResultsId })
            .FirstOrDefaultAsync(ct);
        var key = TournamentHistoryService.IdentityOf(profile?.LastName, profile?.FirstName, profile?.FideId, profile?.ChessResultsId)?.Key;
        var official = await OfficialBoardGames.LoadAsync(db, me.FideId, key, ct);
        var result = new List<BoardGameTimeDto>();
        var own = new List<Candidate>();
        foreach (var c in candidates)
        {
            if (SavedGameOwnership.IsOwn(c.Owner, me)) own.Add(c);
            // Fremde Vereinspartien gehen den Nutzer hier nichts an; ein selbst eingelesenes Formular ohne Seite bekommt den Hinweis.
            else if (c.Source == SavedGameService.ScoresheetSource) result.Add(Dto(c, "notOwn"));
        }

        var ids = own.Select(c => c.Id).ToList();
        var pgns = ids.Count == 0 ? [] : await db.SavedGames.AsNoTracking().Where(g => ids.Contains(g.Id)).Select(g => new { g.Id, g.Pgn })
            .ToDictionaryAsync(g => g.Id, g => g.Pgn, ct);
        var games = own.Where(c => !IsOnline(c, pgns.GetValueOrDefault(c.Id))).Select(c => Read(c, pgns.GetValueOrDefault(c.Id) ?? string.Empty, me)).ToList();
        var controls = await BoardGameControls.LoadAsync(db, key, games.Select(g => g.Tnr).OfType<int>().Concat(official.Select(o => o.Tnr)), ct);

        var counted = new List<(Game Game, BoardGameTimeDto Dto)>();
        // Von zwei Fassungen derselben Partie gewinnt: eigene Angabe, dann Uhr, dann das eingelesene Formular, dann die ältere.
        var rated = games.Select(g =>
            {
                // Blitz und Schnellschach gehören zu keiner Runde, auch wenn am selben Tag derselbe Gegner am Brett saß.
                var match = controls.Of(g, null).Classical ? OfficialBoardGames.Match(g, official) : null;
                var placed = g with { Official = match, C = g.C with { Date = g.C.Date ?? match?.Date } };
                return (Game: placed, Dto: Rate(placed, controls, today));
            })
            .OrderByDescending(x => x.Game.C.Minutes != null).ThenBy(x => x.Dto.Reason != null)
            .ThenByDescending(x => x.Dto.Origin == "clock").ThenByDescending(x => x.Game.C.Source == SavedGameService.ScoresheetSource)
            .ThenBy(x => x.Game.C.Id).ToList();
        foreach (var x in rated)
        {
            if (counted.FirstOrDefault(y => SameGame(x.Game, y.Game)) is { Dto: { } first })
                (x.Dto.Reason, x.Dto.DuplicateOf, x.Dto.Seconds, x.Dto.Kind) = ("duplicate", first.GameId, 0, null);
            else if (x.Dto.Reason is null or "excluded") counted.Add(x);
            result.Add(x.Dto);
        }
        var taken = rated.Where(x => x.Dto.Reason is null or "excluded" or "duplicate").Select(x => x.Game.Official).OfType<OfficialBoardGame>().ToHashSet();
        result.AddRange(official.Where(o => o.Date <= today && (from is null || o.Date >= from) && !taken.Contains(o)).Select(o => Dto(o, profile?.LastName, profile?.FirstName)));
        return result.OrderByDescending(d => d.Date).ThenByDescending(d => d.GameId).ToList();
    }

    /// <summary>Ein PGN-Import, dessen Kopf eine Online-Partie nennt — sie zählt hier nie, auch nicht von Hand.</summary>
    private static bool IsOnline(Candidate c, string? pgn) =>
        c.ClubGameId is null && !c.FromForm && System.Text.RegularExpressions.Regex.IsMatch(pgn ?? string.Empty, SavedGameKinds.OnlineHeadPattern)
            && !SavedGameKinds.IsOtbHeadPattern(pgn ?? string.Empty);

    private static async Task<List<Candidate>> CandidatesAsync(AppDbContext db, int userId, CancellationToken ct)
    {
        var rows = await (
            from g in db.SavedGames.AsNoTracking()
            where g.UserId == userId && !SavedGameKinds.OnlineSources.Contains(g.Source)
            join c in db.LeagueClubGames on g.LeagueClubGameId equals c.Id into cs
            from c in cs.DefaultIfEmpty()
            select new
            {
                g.Id, g.Source, g.White, g.Black, g.PlayedAt, g.OwnerSide, g.TimeControl, g.LeagueClubGameId, g.TrainingMinutes, g.Result,
                FromForm = g.Source == SavedGameService.ScoresheetSource || g.FromScoresheet
                    || (g.LeagueClubGameId != null && db.ScoresheetScanArchives.Any(a => a.LeagueClubGameId == g.LeagueClubGameId)),
                Tnr = c == null ? null : c.LeagueTnr, Round = c == null ? null : c.LeagueRound,
                Provisional = c != null && c.LeaguePairingProvisional, PlayedOn = c == null ? null : c.PlayedOn,
                WF = c == null ? null : c.WhiteFide, WR = c == null ? null : c.WhiteRealFide,
                BF = c == null ? null : c.BlackFide, BR = c == null ? null : c.BlackRealFide,
            }).ToListAsync(ct);
        // Ohne Datum an der Partie: der Spieltag der zugeordneten Ligarunde ist bekannt, nicht geraten.
        var tnrs = rows.Where(r => r.PlayedAt == null && r.PlayedOn == null && r.Tnr != null && !r.Provisional).Select(r => r.Tnr!.Value).Distinct().ToList();
        var rounds = tnrs.Count == 0 ? [] : (await db.LeagueRounds.AsNoTracking().Where(r => tnrs.Contains(r.Tnr) && r.Date != null)
            .Select(r => new { r.Tnr, r.Round, r.Date }).ToListAsync(ct)).GroupBy(r => (r.Tnr, r.Round)).ToDictionary(r => r.Key, r => r.First().Date);
        return rows.Select(r => new Candidate(r.Id, r.Source, r.White, r.Black,
            r.PlayedAt is { } at ? DateOnly.FromDateTime(at)
                : r.PlayedOn ?? (r is { Tnr: { } t, Round: { } n, Provisional: false } ? rounds.GetValueOrDefault((t, n)) : null),
            r.OwnerSide, r.TimeControl, r.LeagueClubGameId, r.Provisional ? null : r.Tnr, r.Provisional ? null : r.Round, r.TrainingMinutes, r.FromForm, r.Result,
            new SavedGameOwnership.Row(r.OwnerSide, r.White, r.Black, r.WF, r.WR, r.BF, r.BR))).ToList();
    }

    internal sealed record Game(Candidate C, IReadOnlyList<string> Sans, IReadOnlyList<int?> Clocks, string? Event, int? Tnr, string? Side,
        double? Points, bool AtBoard, OfficialBoardGame? Official = null);

    private static Game Read(Candidate c, string pgn, SavedGameOwnership.Me me)
    {
        var (headers, moveText) = PgnParser.SplitGames(pgn).FirstOrDefault();
        string? H(string key) => headers != null && headers.TryGetValue(key, out var v) ? v : null;
        var sans = PgnParser.ExtractMainlineSans(moveText ?? string.Empty).Select(s => s.TrimEnd('+', '#', '!', '?')).ToList();
        var site = H("Site") is { } s ? System.Text.RegularExpressions.Regex.Match(s, @"chess-results\.com/tnr(\d{1,9})\b", System.Text.RegularExpressions.RegexOptions.IgnoreCase) : null;
        var side = SideOf(c, me);
        double? white = (c.Result ?? H("Result"))?.Trim() switch { "1-0" => 1, "0-1" => 0, "1/2-1/2" => 0.5, _ => null };
        // Am Brett: Formular, Vereinspartie oder ein PGN-Import, dessen Kopf danach aussieht (wie die Lasche „Am Brett“).
        var atBoard = c.FromForm || c.ClubGameId != null
            || (c.Source == SavedGameService.ImportSource && SavedGameKinds.IsOtbHeadPattern(pgn));
        return new Game(c, sans, PgnClock.Aligned(moveText, sans.Count) ?? [], H("Event"),
            c.Tnr ?? (site is { Success: true } ? int.Parse(site.Groups[1].Value) : null), side, side == "black" ? 1 - white : white, atBoard);
    }

    private static string? SideOf(Candidate c, SavedGameOwnership.Me me)
    {
        if (c.OwnerSide is "white" or "black") return c.OwnerSide;
        var white = (me.FideId != null && (c.Owner.WhiteFide?.Trim() == me.FideId || c.Owner.WhiteRealFide?.Trim() == me.FideId)) || SavedGameOwnership.IsMyName(c.White, me);
        var black = (me.FideId != null && (c.Owner.BlackFide?.Trim() == me.FideId || c.Owner.BlackRealFide?.Trim() == me.FideId)) || SavedGameOwnership.IsMyName(c.Black, me);
        return white == black ? null : white ? "white" : "black";
    }

    /// <summary>
    /// Ist belegt, dass es eine klassische Partie am Brett war? Formular oder gespielte Runde genügen. Sonst muss sie am Brett gespielt
    /// sein UND eine klassische Bedenkzeit (Partie, Turnier, eigenes Turnier an diesem Tag) oder einen Turnier- bzw. Ligabezug haben
    /// (chess-results-Nummer, zugeordnete Ligarunde, Name eines Turniers oder Mannschaftsbewerbs). Eine Simultanpartie ist keiner.
    /// </summary>
    private static bool Proven(Game g, BoardGameControls.Verdict v) =>
        g.C.FromForm || g.Official != null || (g.AtBoard && (v.Known || g.Tnr != null || (g.Event is { } name
            && !name.Contains("simul", StringComparison.OrdinalIgnoreCase)
            && (OfficialBoardGames.TeamEventRe().IsMatch(name) || name.Split(' ').Any(w => w.EndsWith("open", StringComparison.OrdinalIgnoreCase))
                || System.Text.RegularExpressions.Regex.IsMatch($"[Event \"{name.Replace('"', '\'')}\"]", SavedGameKinds.TournamentEventPattern)))));

    private static BoardGameTimeDto Rate(Game g, BoardGameControls controls, DateOnly today)
    {
        var verdict = controls.Of(g, g.Official?.Tnr);
        var (tc, classical) = (verdict.Control, verdict.Classical);
        var proven = Proven(g, verdict);
        var clock = BoardGameDuration.FromClocks(g.Clocks, tc);
        var dto = Dto(g.C, null);
        (dto.AutoSeconds, dto.AutoOrigin) = (clock ?? BoardGameDuration.FlatSeconds, clock != null ? "clock" : "flat");
        (dto.Seconds, dto.Origin) = g.C.Minutes is { } own ? (own * 60, "own") : (dto.AutoSeconds, dto.AutoOrigin);
        dto.Reason = g.C.Minutes == 0 ? "excluded"
            : g.Side is null ? "notOwn"
            : !classical && g.C.Minutes is null ? "notClassical"
            : !proven && g.C.Minutes is null ? "unproven"
            : g.C.Date is null ? "noDate"
            : g.C.Date > today ? "future"
            : null;
        if (dto.Reason != null) dto.Seconds = 0;
        // In die Partienzahl gehört sie auch dann, wenn nur ihre ZEIT abgewählt ist.
        if (g.Side != null && classical && (proven || g.C.Minutes > 0) && g.C.Date <= today)
            dto.Kind = g.Official?.Kind ?? (g.C.Tnr != null || OfficialBoardGames.TeamEventRe().IsMatch(g.Event ?? string.Empty)
                ? OfficialBoardGame.League : OfficialBoardGame.Single);
        return dto;
    }

    /// <summary>Eine Runde ohne gespeicherte Partie: pauschal am Rundentag.</summary>
    private static BoardGameTimeDto Dto(OfficialBoardGame o, string? last, string? first)
    {
        var me = string.Join(", ", new[] { last, first }.Where(n => !string.IsNullOrWhiteSpace(n)));
        return new()
        {
            White = o.Side == "black" ? o.Opponent : me, Black = o.Side == "black" ? me : o.Opponent, Date = o.Date, Kind = o.Kind,
            Seconds = BoardGameDuration.FlatSeconds, AutoSeconds = BoardGameDuration.FlatSeconds,
        };
    }

    private static BoardGameTimeDto Dto(Candidate c, string? reason) => new()
    {
        GameId = c.Id, White = c.White, Black = c.Black, Date = c.Date, Reason = reason, AutoSeconds = BoardGameDuration.FlatSeconds,
    };

    /// <summary>
    /// Dieselbe Partie in zwei Einträgen (zweites Foto, Vereinskopie neben dem eigenen Formular, gekürzte Fassung)? Gleiche
    /// Vereinspartie; dieselbe gespielte Runde; gleiche Züge (eine Fassung darf früher enden) an nicht verschiedenen Tagen; oder gleicher Tag, gleiche eigene
    /// Seite und derselbe Gegner.
    /// </summary>
    internal static bool SameGame(Game a, Game b)
    {
        if (a.C.ClubGameId != null && a.C.ClubGameId == b.C.ClubGameId) return true;
        if (a.Official != null && a.Official == b.Official) return true;
        if (a.C.Date != null && b.C.Date != null && a.C.Date != b.C.Date) return false;
        var common = Math.Min(a.Sans.Count, b.Sans.Count);
        if (common >= SamePlies && a.Sans.Take(SamePlies).SequenceEqual(b.Sans.Take(SamePlies))) return true;
        return a.C.Date != null && a.C.Date == b.C.Date && a.Side != null && a.Side == b.Side && SameName(Opponent(a), Opponent(b));
    }

    internal static string? Opponent(Game g) => g.Side == "white" ? g.C.Black : g.C.White;

    /// <summary>Der Nachname (erstes Wort vor dem Komma, sonst eines der Wörter) stimmt überein, ein Lesefehler erlaubt.</summary>
    internal static bool SameName(string? a, string? b)
    {
        static List<string> Words(string? name)
        {
            var last = name?.Split(',')[0] ?? string.Empty;
            return last.Split([' ', '.', '(', ')', '/'], StringSplitOptions.RemoveEmptyEntries).Select(SavedGameOwnership.Fold).Where(w => w.Length >= 3).ToList();
        }
        var other = Words(b);
        return Words(a).Any(w => other.Any(o => o == w || (w.Length >= 6 && SavedGameOwnership.OneEditApart(w, o))));
    }
}
