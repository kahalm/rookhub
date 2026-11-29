using RookHub.Api.Models;
using static RookHub.Api.Services.League.ClubPgnText;

namespace RookHub.Api.Services.League;

/// <summary>
/// Fehlende Elo einer Vereinspartie aus den Meldelisten (1.053.0, Wunsch 2026-11-29 — Prod-Partie 384 „Aichhorn, Dietmar – Schwaz“
/// aus der Formular-Einlesung 145 stand ohne jede Wertung da, obwohl die Meldeliste von Kundl Aichhorn mit 1511 führt). Rein, ohne
/// Datenbank: der Meldelisten-Index (<see cref="LeagueRosterIndex"/>, je Verein gecacht) trägt die Wertungen jeder Zeile.
///
/// <para><b>Wer</b>: die FIDE-ID der Seite, bei „Schwaz“ die interne (<see cref="LeagueClubGame.WhiteRealFide"/>); ohne FIDE-ID der
/// Name (bei „Schwaz“ <see cref="LeagueClubGame.WhiteRealName"/>), aber nur mit dem strengsten Namensabgleich
/// (<see cref="LeagueRosterIndex.MatchFullName"/>: alle Namensteile gleich, genau EIN Ligaspieler) — gespeichert steht ohnehin die
/// Schreibweise der Meldeliste, und eine geratene Wertung wäre schlimmer als keine.</para>
///
/// <para><b>Welche Zeile</b>: die der zugeordneten Ligapaarung (<see cref="LeagueClubGame.LeagueTnr"/>); sonst die Saison zum Partietag
/// (voller Tag: ab 1. Juli die neue Saison) bzw. — nur das Jahr bekannt — eine Saison, die in dieses Jahr fällt (die jüngere zuerst);
/// sonst die jüngste Saison. <b>Welche Wertung</b>: trägt die Zeile eine FIDE-ID, die FIDE-Elo (<c>EloI</c>), sonst die nationale
/// (<c>EloN</c>, in den Tiroler Listen steht sie bei Spielern ohne FIDE-ID in <c>EloI</c>). Das Megabase-Verzeichnis
/// (<see cref="LeagueMegaPlayer.MaxElo"/>) bleibt außen vor: dort steht die HÖCHSTE je erreichte Elo, keine zum Partiezeitpunkt.</para>
///
/// <para>Eine Elo aus dem PGN-Kopf bzw. dem Formular hat immer Vorrang — ergänzt wird nur, was fehlt. Das gespeicherte PGN bekommt
/// die Werte als <c>[WhiteElo]</c>/<c>[BlackElo]</c>: es ist seit jeher die aus den Spalten geschriebene Form (<see cref="ClubPgnText.PgnOf"/>),
/// Spielerkarte, Analyse und Teilen-Link lesen die Wertung daraus.</para>
/// </summary>
internal static class ClubGameRosterElo
{
    /// <summary>Was eine Seite bekam (für Nachtrag und Log).</summary>
    internal sealed record Filled(int? White, int? Black)
    {
        public bool Any => White != null || Black != null;
    }

    /// <summary>Die Wertung einer Meldelisten-Zeile: FIDE-Elo, wenn die Zeile eine FIDE-ID trägt, sonst die nationale.</summary>
    internal static int? ValueOf(LeagueRosterIndex.Rating r) =>
        r.Fide && Plausible(r.EloI) is { } fide ? fide : Plausible(r.EloN) ?? Plausible(r.EloI);

    private static int? Plausible(int? e) => e is > 0 and <= 3000 ? e : null;

    /// <summary>Erstes Jahr einer Saison („2025/26“ → 2025; „2026“ → 2026), sonst <c>null</c>.</summary>
    internal static int? SeasonStart(string? season) =>
        season is { Length: >= 4 } s && int.TryParse(s[..4], out var y) ? y : null;

    /// <summary>Die passende Wertung aus den Zeilen eines Spielers (Reihenfolge im Klassenkommentar), <c>null</c> = keine.</summary>
    internal static int? Pick(IReadOnlyList<LeagueRosterIndex.Rating> ratings, int? tnr, DateOnly? date, int? year)
    {
        var usable = ratings.Where(r => ValueOf(r) != null).ToList();
        if (usable.Count == 0) return null;
        int? seasonOfDate = date is { } d ? (d.Month >= 7 ? d.Year : d.Year - 1) : null;
        int Rank(LeagueRosterIndex.Rating r)
        {
            if (tnr != null && r.Tnr == tnr) return 0;
            var start = SeasonStart(r.Season);
            if (seasonOfDate != null) return start == seasonOfDate ? 1 : 3;
            if (year is { } y && (start == y || start == y - 1)) return 2;
            return 3;
        }
        return usable.OrderBy(Rank)
            .ThenByDescending(r => SeasonStart(r.Season) ?? 0).ThenByDescending(r => r.Tnr)
            .Select(ValueOf).First();
    }

    /// <summary>Der Ligaspieler einer Seite: FIDE-ID (öffentlich, sonst intern), ohne sie der volle Name (öffentlich, außer
    /// „Schwaz“, sonst intern).</summary>
    internal static LeagueRosterIndex.Person? PersonOf(LeagueRosterIndex roster, LeagueClub club, string name, string? fide,
        string? realName, string? realFide)
    {
        var id = Blank(fide) ?? Blank(realFide);
        if (id != null) return roster.ByFide(id);
        var n = Blank(realName) ?? (club.IsAnon(name) ? null : Blank(name));
        return n is null || n == "?" ? null : roster.MatchFullName(n);
    }

    private static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    /// <summary>Was die Meldelisten für die fehlenden Seiten hergeben — ändert nichts.</summary>
    internal static Filled Lookup(LeagueClubGame g, LeagueClub club, LeagueRosterIndex roster, DateOnly? date)
    {
        int? Side(int? elo, string name, string? fide, string? realName, string? realFide) =>
            elo is > 0 ? null
                : PersonOf(roster, club, name, fide, realName, realFide) is { } p ? Pick(roster.RatingsOf(p), g.LeagueTnr, date ?? g.PlayedOn, g.Year)
                : null;
        return new Filled(Side(g.WhiteElo, g.White, g.WhiteFide, g.WhiteRealName, g.WhiteRealFide),
            Side(g.BlackElo, g.Black, g.BlackFide, g.BlackRealName, g.BlackRealFide));
    }

    /// <summary>Fehlende Elo ergänzen und das PGN neu schreiben (Uhren bleiben, <see cref="ClubPgnText.PgnOf"/>). → was ergänzt wurde.</summary>
    internal static Filled Fill(LeagueClubGame g, LeagueClub club, LeagueRosterIndex roster, DateOnly? date)
    {
        var f = Lookup(g, club, roster, date);
        if (!f.Any) return f;
        if (f.White != null) g.WhiteElo = f.White;
        if (f.Black != null) g.BlackElo = f.Black;
        g.Pgn = PgnOf(g, SansOf(g.Pgn));
        return f;
    }
}
