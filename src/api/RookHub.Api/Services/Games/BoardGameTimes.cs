using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.Models;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.Services.Games;

/// <summary>
/// Eigene klassische Partien aus einem Partieformular als Trainingszeit (1.159.0). Es gibt keine gespeicherte Summe: gerechnet wird
/// bei jedem Lesen aus „Meine Partien“ — Korrektur, Datum nachtragen, Neueinlesung und Löschen wirken damit von selbst, und schon
/// eingelesene Formulare zählen rückwirkend. Regeln in <c>docs/api/trainingsziele.md</c>, Abschnitt „Partien am Brett“.
/// </summary>
internal static class BoardGameTimes
{
    /// <summary>So viele gleiche Halbzüge ab der Grundstellung machen zwei Partien desselben Tages zu derselben Partie.</summary>
    internal const int SamePlies = 24;

    internal sealed record Candidate(int Id, string Source, string? White, string? Black, DateOnly? Date, string? OwnerSide,
        string? TimeControl, int? ClubGameId, int? Tnr, int? Minutes, SavedGameOwnership.Row Owner);

    /// <summary>Alle Partien aus Formularen, die den Nutzer angehen — auch die, die nicht zählen (mit Grund).</summary>
    public static async Task<List<BoardGameTimeDto>> LoadAsync(AppDbContext db, int userId, CancellationToken ct = default)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(1);   // Zeitzonen: „heute“ darf schon morgen sein
        var candidates = await CandidatesAsync(db, userId, ct);
        if (candidates.Count == 0) return [];
        var me = await SavedGameOwnership.MeAsync(db, userId, ct);
        var result = new List<BoardGameTimeDto>();
        var own = new List<Candidate>();
        foreach (var c in candidates)
        {
            if (SavedGameOwnership.IsOwn(c.Owner, me)) own.Add(c);
            // Fremde Vereinspartien gehen den Nutzer hier nichts an; ein selbst eingelesenes Formular ohne Seite bekommt den Hinweis.
            else if (c.Source == SavedGameService.ScoresheetSource) result.Add(Dto(c, "notOwn"));
        }
        if (own.Count == 0) return result;

        var ids = own.Select(c => c.Id).ToList();
        var pgns = await db.SavedGames.AsNoTracking().Where(g => ids.Contains(g.Id)).Select(g => new { g.Id, g.Pgn })
            .ToDictionaryAsync(g => g.Id, g => g.Pgn, ct);
        var games = own.Select(c => Read(c, pgns.GetValueOrDefault(c.Id) ?? string.Empty, me)).ToList();
        var controls = await Controls.LoadAsync(db, me, games.Select(g => g.Tnr).OfType<int>().ToList(), ct);

        var counted = new List<(Game Game, BoardGameTimeDto Dto)>();
        // Von zwei Fassungen derselben Partie gewinnt: eigene Angabe, dann Uhr, dann das eingelesene Formular, dann die ältere.
        var rated = games.Select(g => (Game: g, Dto: Rate(g, controls, today)))
            .OrderByDescending(x => x.Game.C.Minutes != null).ThenBy(x => x.Dto.Reason != null)
            .ThenByDescending(x => x.Dto.Origin == "clock").ThenByDescending(x => x.Game.C.Source == SavedGameService.ScoresheetSource)
            .ThenBy(x => x.Game.C.Id);
        foreach (var x in rated)
        {
            if (counted.FirstOrDefault(y => SameGame(x.Game, y.Game)) is { Dto: { } first })
                (x.Dto.Reason, x.Dto.DuplicateOf, x.Dto.Seconds) = ("duplicate", first.GameId, 0);
            else if (x.Dto.Reason is null or "excluded") counted.Add(x);
            result.Add(x.Dto);
        }
        return result.OrderByDescending(d => d.Date).ThenByDescending(d => d.GameId).ToList();
    }

    private static async Task<List<Candidate>> CandidatesAsync(AppDbContext db, int userId, CancellationToken ct)
    {
        var rows = await (
            from g in db.SavedGames.AsNoTracking()
            where g.UserId == userId && (g.Source == SavedGameService.ScoresheetSource || g.FromScoresheet
                || (g.LeagueClubGameId != null && db.ScoresheetScanArchives.Any(a => a.LeagueClubGameId == g.LeagueClubGameId)))
            join c in db.LeagueClubGames on g.LeagueClubGameId equals c.Id into cs
            from c in cs.DefaultIfEmpty()
            select new
            {
                g.Id, g.Source, g.White, g.Black, g.PlayedAt, g.OwnerSide, g.TimeControl, g.LeagueClubGameId, g.TrainingMinutes,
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
            r.OwnerSide, r.TimeControl, r.LeagueClubGameId, r.Tnr, r.TrainingMinutes,
            new SavedGameOwnership.Row(r.OwnerSide, r.White, r.Black, r.WF, r.WR, r.BF, r.BR))).ToList();
    }

    internal sealed record Game(Candidate C, IReadOnlyList<string> Sans, IReadOnlyList<int?> Clocks, string? Event, int? Tnr, string? Side);

    private static Game Read(Candidate c, string pgn, SavedGameOwnership.Me me)
    {
        var (headers, moveText) = PgnParser.SplitGames(pgn).FirstOrDefault();
        string? H(string key) => headers != null && headers.TryGetValue(key, out var v) ? v : null;
        var sans = PgnParser.ExtractMainlineSans(moveText ?? string.Empty).Select(s => s.TrimEnd('+', '#', '!', '?')).ToList();
        var site = H("Site") is { } s ? System.Text.RegularExpressions.Regex.Match(s, @"chess-results\.com/tnr(\d{1,9})\b", System.Text.RegularExpressions.RegexOptions.IgnoreCase) : null;
        return new Game(c, sans, PgnClock.Aligned(moveText, sans.Count) ?? [], H("Event"),
            c.Tnr ?? (site is { Success: true } ? int.Parse(site.Groups[1].Value) : null), SideOf(c, me));
    }

    private static string? SideOf(Candidate c, SavedGameOwnership.Me me)
    {
        if (c.OwnerSide is "white" or "black") return c.OwnerSide;
        var white = (me.FideId != null && (c.Owner.WhiteFide?.Trim() == me.FideId || c.Owner.WhiteRealFide?.Trim() == me.FideId)) || SavedGameOwnership.IsMyName(c.White, me);
        var black = (me.FideId != null && (c.Owner.BlackFide?.Trim() == me.FideId || c.Owner.BlackRealFide?.Trim() == me.FideId)) || SavedGameOwnership.IsMyName(c.Black, me);
        return white == black ? null : white ? "white" : "black";
    }

    private static BoardGameTimeDto Rate(Game g, Controls controls, DateOnly today)
    {
        var (tc, classical) = controls.Of(g);
        var clock = BoardGameDuration.FromClocks(g.Clocks, tc);
        var dto = Dto(g.C, null);
        (dto.AutoSeconds, dto.AutoOrigin) = (clock ?? BoardGameDuration.FlatSeconds, clock != null ? "clock" : "flat");
        (dto.Seconds, dto.Origin) = g.C.Minutes is { } own ? (own * 60, "own") : (dto.AutoSeconds, dto.AutoOrigin);
        dto.Reason = g.C.Minutes == 0 ? "excluded"
            : g.Side is null ? "notOwn"
            : !classical && g.C.Minutes is null ? "notClassical"
            : g.C.Date is null ? "noDate"
            : g.C.Date > today ? "future"
            : null;
        if (dto.Reason != null) dto.Seconds = 0;
        return dto;
    }

    private static BoardGameTimeDto Dto(Candidate c, string? reason) => new()
    {
        GameId = c.Id, White = c.White, Black = c.Black, Date = c.Date, Reason = reason, AutoSeconds = BoardGameDuration.FlatSeconds,
    };

    /// <summary>
    /// Dieselbe Partie in zwei Einträgen (zweites Foto, Vereinskopie neben dem eigenen Formular, gekürzte Fassung)? Gleiche
    /// Vereinspartie; gleiche Züge (eine Fassung darf früher enden) an nicht verschiedenen Tagen; oder gleicher Tag, gleiche eigene
    /// Seite und derselbe Gegner.
    /// </summary>
    internal static bool SameGame(Game a, Game b)
    {
        if (a.C.ClubGameId != null && a.C.ClubGameId == b.C.ClubGameId) return true;
        if (a.C.Date != null && b.C.Date != null && a.C.Date != b.C.Date) return false;
        var common = Math.Min(a.Sans.Count, b.Sans.Count);
        if (common >= SamePlies && a.Sans.Take(SamePlies).SequenceEqual(b.Sans.Take(SamePlies))) return true;
        return a.C.Date != null && a.C.Date == b.C.Date && a.Side != null && a.Side == b.Side && SameName(Opponent(a), Opponent(b));
    }

    private static string? Opponent(Game g) => g.Side == "white" ? g.C.Black : g.C.White;

    /// <summary>Der Nachname (erstes Wort vor dem Komma, sonst eines der Wörter) stimmt überein, ein Lesefehler erlaubt.</summary>
    private static bool SameName(string? a, string? b)
    {
        static List<string> Words(string? name)
        {
            var last = name?.Split(',')[0] ?? string.Empty;
            return last.Split([' ', '.', '(', ')', '/'], StringSplitOptions.RemoveEmptyEntries).Select(SavedGameOwnership.Fold).Where(w => w.Length >= 3).ToList();
        }
        var other = Words(b);
        return Words(a).Any(w => other.Any(o => o == w || (w.Length >= 6 && SavedGameOwnership.OneEditApart(w, o))));
    }

    /// <summary>
    /// Bedenkzeit und „klassisch?“ einer Partie. Reihenfolge: Bedenkzeit an der Partie → Turnier (zugeordnete Liga bzw.
    /// chess-results-Nummer in <c>[Site]</c>) → die eigenen Turniere, die an diesem Tag liefen, wenn sie sich einig sind →
    /// Turniername (Blitz/Schnellschach). Ist danach nichts bekannt, gilt sie als klassisch: ein Formular schreibt man nur dort.
    /// </summary>
    internal sealed class Controls
    {
        private sealed record Known(BoardTimeControl? Control, TournamentSpeed Speed);
        private readonly Dictionary<string, Known> _byTournament = new();
        private readonly List<(DateOnly From, DateOnly To, string Id)> _mine = [];

        public static async Task<Controls> LoadAsync(AppDbContext db, SavedGameOwnership.Me me, List<int> tnrs, CancellationToken ct)
        {
            var r = new Controls();
            var ids = tnrs.Select(t => t.ToString(System.Globalization.CultureInfo.InvariantCulture)).ToHashSet();
            if (me.FideId != null)
            {
                var key = "fide:" + me.FideId;
                var mine = await db.PlayerTournamentResults.AsNoTracking().Where(p => p.PlayerKey == key && p.EndDate != null)
                    .Select(p => new { p.ChessResultsId, p.EndDate }).ToListAsync(ct);
                var mineIds = mine.Select(m => m.ChessResultsId).ToList();
                var starts = (await db.TournamentDirectoryEntries.AsNoTracking()
                        .Where(e => e.ChessResultsId != null && mineIds.Contains(e.ChessResultsId) && e.StartDate != null)
                        .Select(e => new { e.ChessResultsId, e.StartDate }).ToListAsync(ct))
                    .GroupBy(e => e.ChessResultsId!).ToDictionary(e => e.Key, e => e.Min(x => x.StartDate!.Value));
                // Ohne bekannten Beginn ist nur der Schlusstag sicher.
                r._mine.AddRange(mine.Select(m => (starts.GetValueOrDefault(m.ChessResultsId, m.EndDate!.Value), m.EndDate!.Value, m.ChessResultsId)));
                ids.UnionWith(mineIds);
            }
            var wanted = ids.ToList();
            foreach (var t in await db.TournamentTimeControls.AsNoTracking().Where(t => wanted.Contains(t.ChessResultsId))
                         .Select(t => new { t.ChessResultsId, t.TimeControlText, t.Speed }).ToListAsync(ct))
                r._byTournament[t.ChessResultsId] = new(BoardTimeControl.ParseText(t.TimeControlText), t.Speed);
            return r;
        }

        public (BoardTimeControl? Control, bool Classical) Of(Game g)
        {
            if (BoardTimeControl.ParsePgn(g.C.TimeControl) is { } own) return (own, own.IsClassical);
            if (g.Tnr is { } tnr && _byTournament.GetValueOrDefault(tnr.ToString(System.Globalization.CultureInfo.InvariantCulture)) is { } t
                && (t.Speed != TournamentSpeed.Unknown || t.Control != null))
                return (t.Control, Classical(t));
            if (g.Event is { } name && System.Text.RegularExpressions.Regex.IsMatch(name, @"blitz|bullet|rapid|schnell|aktivschach",
                    System.Text.RegularExpressions.RegexOptions.IgnoreCase)) return (null, false);
            if (g.Tnr is null && g.C.Date is { } day)
            {
                var running = _mine.Where(m => m.From <= day && day <= m.To).Select(m => _byTournament.GetValueOrDefault(m.Id)).ToList();
                if (running.Count > 0 && running.All(k => k is not null && (k.Speed != TournamentSpeed.Unknown || k.Control != null)))
                {
                    var same = running.Select(k => k!.Control).Distinct().ToList();
                    if (running.All(k => !Classical(k!))) return (null, false);
                    if (same.Count == 1 && running.All(k => Classical(k!))) return (same[0], true);
                }
            }
            return (null, true);
        }

        private static bool Classical(Known k) => k.Speed == TournamentSpeed.Unknown ? k.Control!.IsClassical : k.Speed == TournamentSpeed.Standard;
    }
}
