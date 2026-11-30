using System.Text.Json;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services;

/// <summary>
/// Lesen der Lichess-Übertragungs-API (Broadcasts) — gemeinsamer Baustein für LeagueHub (Partien in die Spielerkarten,
/// <c>League/LeagueBroadcastImport</c>) und die Live-Bretter der Turnierseite (<c>Tournaments/Live</c>, 1.014.0).
/// Rein: nur JSON/Text rein, Werte raus; abgerufen wird beim Aufrufer.
/// <list type="bullet">
/// <item><c>GET /api/broadcast/search?q=</c> → <see cref="ParseSearch"/> (die Suche verlangt ALLE Wörter, „AUT" findet
///   „Austria" nicht — gemessen 25.11.2026).</item>
/// <item><c>GET /api/broadcast/top</c> → <see cref="ParseTop"/> (laufende, kommende und die jüngsten fertigen offiziellen
///   Übertragungen mit <c>info.standings</c> — dort steht oft der chess-results-Link <c>tnr1404438</c>).</item>
/// <item><c>GET /api/broadcast/{tourId}</c> bzw. <c>/api/broadcast/-/-/{roundId}</c> → <see cref="ParseTourDetail"/>.</item>
/// </list>
/// </summary>
public static partial class LichessBroadcasts
{
    /// <summary>Ein Übertragungs-Turnier. <see cref="ChessResultsIds"/> = die <c>tnr</c>-Nummern aus <c>info.standings</c>
    /// und <c>info.website</c> (leer, wenn dort kein chess-results-Link steht).</summary>
    public sealed record Tour(string Id, string Name, string? Location, DateTime? Start, DateTime? End)
    {
        public IReadOnlyList<string> ChessResultsIds { get; init; } = [];
    }

    /// <summary>Eine Runde der Übertragung (<c>Finished</c>/<c>Ongoing</c> so, wie Lichess sie meldet).</summary>
    public sealed record Round(string Id, string Name, DateTime? StartsAt, bool Ongoing, bool Finished);

    /// <summary>Turnier + Runden in Lichess-Reihenfolge.</summary>
    public sealed record TourDetail(Tour Tour, IReadOnlyList<Round> Rounds)
    {
        public bool AllFinished => Rounds.Count > 0 && Rounds.All(r => r.Finished);
    }

    /// <summary><c>GET /api/broadcast/search</c> → die Turniere einer Seite und die nächste Seite (oder <c>null</c>).</summary>
    public static (List<Tour> Tours, int? NextPage) ParseSearch(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var r = doc.RootElement;
        var list = ToursOf(r);
        int? next = r.TryGetProperty("nextPage", out var n) && n.ValueKind == JsonValueKind.Number ? n.GetInt32() : null;
        return (list, next);
    }

    /// <summary><c>GET /api/broadcast/top</c> → laufende + kommende + (erste Seite) fertige Turniere.</summary>
    public static List<Tour> ParseTop(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var r = doc.RootElement;
        var list = new List<Tour>();
        foreach (var key in new[] { "active", "upcoming" })
            if (r.TryGetProperty(key, out var arr) && arr.ValueKind == JsonValueKind.Array)
                foreach (var x in arr.EnumerateArray())
                    if (x.TryGetProperty("tour", out var t) && ParseTour(t) is { } tour) list.Add(tour);
        if (r.TryGetProperty("past", out var past) && past.ValueKind == JsonValueKind.Object) list.AddRange(ToursOf(past));
        return list;
    }

    /// <summary>Eine laufende bzw. die aktuelle Runde einer Übertragung aus <c>/api/broadcast/top</c> → <c>active[]</c>
    /// (1.066.0, Live-Bretter verfolgter Spieler). <c>Group</c> = Name der Turniergruppe (z. B. „London Chess Classic 2026“) —
    /// /top zeigt je Gruppe nur EIN Turnier, die übrigen stehen in der Gruppe des Turnier-Abrufs.</summary>
    public sealed record ActiveRound(string TourId, string TourName, string RoundId, string RoundName, bool Ongoing, string? Group);

    /// <summary><c>GET /api/broadcast/top</c> → die Einträge unter <c>active</c> mit ihrer aktuellen Runde (ohne Runde: weg).</summary>
    public static List<ActiveRound> ParseTopActive(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var list = new List<ActiveRound>();
        if (!doc.RootElement.TryGetProperty("active", out var arr) || arr.ValueKind != JsonValueKind.Array) return list;
        foreach (var x in arr.EnumerateArray())
        {
            if (!x.TryGetProperty("tour", out var t) || ParseTour(t) is not { } tour) continue;
            if (!x.TryGetProperty("round", out var r) || r.ValueKind != JsonValueKind.Object || ParseRound(r) is not { } round) continue;
            var group = x.TryGetProperty("group", out var g) && g.ValueKind == JsonValueKind.String ? g.GetString() : null;
            list.Add(new ActiveRound(tour.Id, tour.Name, round.Id, round.Name, round.Ongoing, group));
        }
        return list;
    }

    /// <summary><c>GET /api/broadcast/{tourId}</c> → Kennungen der Turniere derselben Gruppe, die Lichess gerade als
    /// <c>live</c> führt (ohne das abgefragte selbst).</summary>
    public static List<string> ParseLiveGroupTours(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var r = doc.RootElement;
        var self = r.TryGetProperty("tour", out var t) ? Str(t, "id") : null;
        var list = new List<string>();
        if (!r.TryGetProperty("group", out var g) || g.ValueKind != JsonValueKind.Object
            || !g.TryGetProperty("tours", out var tours) || tours.ValueKind != JsonValueKind.Array) return list;
        foreach (var x in tours.EnumerateArray())
            if (Str(x, "id") is { } id && id != self && True(x, "live") && IsId(id)) list.Add(id);
        return list;
    }

    /// <summary>Ein Turnier aus einer Liste (<c>/api/broadcast/top</c> oder <c>/api/broadcast/search</c>) samt der Runde, die Lichess
    /// dazu zeigt (laufende bzw. zuletzt gespielte), der Gruppe und ob es unter <c>active</c> stand (1.068.0).</summary>
    public sealed record TourPreview(Tour Tour, Round? Round, string? Group, bool Active);

    /// <summary>
    /// <c>/api/broadcast/top</c> (<c>active</c> → <c>Active</c>, <c>upcoming</c>, <c>past.currentPageResults</c>) bzw.
    /// <c>/api/broadcast/search</c> (<c>currentPageResults</c>) → Turniere mit ihrer Runde (1.068.0, Lichess-Übertragungen im
    /// Turnierverlauf). Die Suche findet auch über <c>info.players</c> (gemessen 30.11.2026: „Sindarov“ → WM 2026).
    /// </summary>
    public static List<TourPreview> ParsePreviews(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var r = doc.RootElement;
        var list = new List<TourPreview>();
        void Add(JsonElement arr, bool active)
        {
            if (arr.ValueKind != JsonValueKind.Array) return;
            foreach (var x in arr.EnumerateArray())
            {
                if (!x.TryGetProperty("tour", out var t) || ParseTour(t) is not { } tour) continue;
                var round = x.TryGetProperty("round", out var rr) && rr.ValueKind == JsonValueKind.Object ? ParseRound(rr) : null;
                var group = x.TryGetProperty("group", out var g) && g.ValueKind == JsonValueKind.String ? g.GetString() : null;
                if (list.Any(p => p.Tour.Id == tour.Id)) continue;
                list.Add(new TourPreview(tour, round, group, active));
            }
        }
        if (r.ValueKind != JsonValueKind.Object) return list;
        if (r.TryGetProperty("active", out var a)) Add(a, true);
        if (r.TryGetProperty("upcoming", out var u)) Add(u, false);
        if (r.TryGetProperty("past", out var p) && p.ValueKind == JsonValueKind.Object && p.TryGetProperty("currentPageResults", out var pr)) Add(pr, false);
        if (r.TryGetProperty("currentPageResults", out var s)) Add(s, false);
        return list;
    }

    /// <summary>Ein Spieler der Rangliste einer Übertragung (<c>/broadcast/{tourId}/players</c>): Punkte, Partien, Platz.</summary>
    public sealed record TourPlayer(string Name, string? FideId, string? Title, int? Rating, int? Played, decimal? Score, int? Rank);

    /// <summary>
    /// <c>GET /broadcast/{tourId}/players</c> → die Spieler mit Stand (gemessen 30.11.2026 an der WM:
    /// <c>[{"name":"Sindarov, Javokhir","fideId":14205483,"played":5,"score":3,"rank":1,…},…]</c>). Kein Array → leer.
    /// </summary>
    public static List<TourPlayer> ParseTourPlayers(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var list = new List<TourPlayer>();
        if (doc.RootElement.ValueKind != JsonValueKind.Array) return list;
        foreach (var x in doc.RootElement.EnumerateArray())
        {
            if (PlayerOf(x) is not { } p) continue;
            list.Add(new TourPlayer(p.Name, p.FideId, p.Title, p.Rating, Int(x, "played"),
                x.TryGetProperty("score", out var s) && s.ValueKind == JsonValueKind.Number && s.TryGetDecimal(out var d) ? d : null,
                Int(x, "rank")));
        }
        return list;
    }

    private static int? Int(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n) ? n : null;

    /// <summary>Ein Spieler einer Partie im Runden-JSON (<c>players[]</c>); <c>FideId</c> null, wenn Lichess keine (oder 0) führt.</summary>
    public sealed record RoundPlayer(string Name, string? FideId, string? Title, int? Rating);

    /// <summary>Eine Partie im Runden-JSON von <c>/api/broadcast/-/-/{roundId}</c>: ohne Züge, nur Spieler und Stand
    /// (<c>Status</c> <c>*</c> = läuft, sonst das Ergebnis).</summary>
    public sealed record RoundGame(string Id, RoundPlayer White, RoundPlayer Black, string Status);

    /// <summary><c>GET /api/broadcast/-/-/{roundId}</c> → die Partien der Runde mit Spielern samt FIDE-ID (gemessen 30.11.2026 an
    /// der WM-Partie 6: <c>{"id":"q6Dz7E8d","players":[{"name":"Gukesh D","fideId":46616543,…},{…}],"status":"*"}</c>).</summary>
    public static List<RoundGame> ParseRoundGames(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var list = new List<RoundGame>();
        if (!doc.RootElement.TryGetProperty("games", out var arr) || arr.ValueKind != JsonValueKind.Array) return list;
        foreach (var x in arr.EnumerateArray())
        {
            if (Str(x, "id") is not { } id || !IsId(id)) continue;
            if (!x.TryGetProperty("players", out var ps) || ps.ValueKind != JsonValueKind.Array || ps.GetArrayLength() != 2) continue;
            var white = PlayerOf(ps[0]);
            var black = PlayerOf(ps[1]);
            if (white is null || black is null) continue;
            list.Add(new RoundGame(id, white, black, Str(x, "status") ?? "*"));
        }
        return list;
    }

    private static RoundPlayer? PlayerOf(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object) return null;
        string? fide = null;
        if (p.TryGetProperty("fideId", out var f))
            fide = f.ValueKind switch
            {
                JsonValueKind.Number when f.TryGetInt64(out var n) && n > 0 => n.ToString(System.Globalization.CultureInfo.InvariantCulture),
                JsonValueKind.String when f.GetString() is { Length: > 0 } s && s != "0" => s,
                _ => null,
            };
        int? rating = p.TryGetProperty("rating", out var r) && r.ValueKind == JsonValueKind.Number && r.TryGetInt32(out var ri) ? ri : null;
        return new RoundPlayer(Str(p, "name") ?? "?", fide, Str(p, "title"), rating);
    }

    private static List<Tour> ToursOf(JsonElement page)
    {
        var list = new List<Tour>();
        if (page.TryGetProperty("currentPageResults", out var arr) && arr.ValueKind == JsonValueKind.Array)
            foreach (var x in arr.EnumerateArray())
                if (x.TryGetProperty("tour", out var t) && ParseTour(t) is { } tour) list.Add(tour);
        return list;
    }

    /// <summary><c>GET /api/broadcast/{id}</c> bzw. <c>/api/broadcast/-/-/{roundId}</c> → Turnier und Runden; <c>null</c> ohne Turnier.</summary>
    public static TourDetail? ParseTourDetail(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var r = doc.RootElement;
        if (!r.TryGetProperty("tour", out var t) || ParseTour(t) is not { } tour) return null;
        var rounds = new List<Round>();
        if (r.TryGetProperty("rounds", out var rs) && rs.ValueKind == JsonValueKind.Array)
            foreach (var x in rs.EnumerateArray())
                if (ParseRound(x) is { } round) rounds.Add(round);
        // /api/broadcast/-/-/{roundId} antwortet mit {round, tour, games} — ohne „rounds“-Liste (2026-11-26: fremde Runde per
        // Partie-/Runden-Link galt deshalb immer als „nicht gefunden“). Die genannte Runde dann selbst aufnehmen.
        if (r.TryGetProperty("round", out var one) && one.ValueKind == JsonValueKind.Object && ParseRound(one) is { } single
            && rounds.All(x => x.Id != single.Id))
            rounds.Add(single);
        return new TourDetail(tour, rounds);
    }

    private static Round? ParseRound(JsonElement x)
    {
        var id = Str(x, "id");
        if (id is null) return null;
        DateTime? starts = x.TryGetProperty("startsAt", out var s) && s.ValueKind == JsonValueKind.Number
            ? DateTimeOffset.FromUnixTimeMilliseconds(s.GetInt64()).UtcDateTime : null;
        return new Round(id, Str(x, "name") ?? id, starts, True(x, "ongoing"), True(x, "finished"));
    }

    private static bool True(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;

    private static Tour? ParseTour(JsonElement t)
    {
        var id = Str(t, "id");
        if (id is null) return null;
        DateTime? start = null, end = null;
        if (t.TryGetProperty("dates", out var d) && d.ValueKind == JsonValueKind.Array)
        {
            var ms = d.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.Number).Select(x => x.GetInt64()).ToList();
            if (ms.Count > 0) start = DateTimeOffset.FromUnixTimeMilliseconds(ms[0]).UtcDateTime;
            if (ms.Count > 1) end = DateTimeOffset.FromUnixTimeMilliseconds(ms[^1]).UtcDateTime;
        }
        string? loc = null;
        var tnrs = new List<string>();
        if (t.TryGetProperty("info", out var info) && info.ValueKind == JsonValueKind.Object)
        {
            loc = Str(info, "location");
            foreach (var key in new[] { "standings", "website" })
                foreach (Match m in TnrRe().Matches(Str(info, key) ?? ""))
                    if (!tnrs.Contains(m.Groups[1].Value)) tnrs.Add(m.Groups[1].Value);
        }
        return new Tour(id, Str(t, "name") ?? id, loc, start, end ?? start) { ChessResultsIds = tnrs };
    }

    [GeneratedRegex(@"chess-results\.com/(?:[^\s""]*?/)?tnr(\d{3,9})\.aspx", RegexOptions.IgnoreCase)]
    private static partial Regex TnrRe();

    /// <summary>
    /// Aus einem Link die Kennung: Turnier-Link <c>/broadcast/{slug}/{tourId}</c> → (tourId, null), Runden-Link
    /// <c>/broadcast/{slug}/{runde}/{roundId}</c> → (null, roundId); eine nackte Kennung gilt als Turnier. <c>null</c> = kein Link.
    /// </summary>
    public static (string? TourId, string? RoundId)? IdsOf(string? input)
    {
        var s = (input ?? "").Trim();
        if (IdRe().IsMatch(s)) return (s, null);
        var m = LinkRe().Match(s);
        if (!m.Success) return null;
        var parts = m.Groups[1].Value.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length switch
        {
            2 when IdRe().IsMatch(parts[1]) => (parts[1], null),
            3 when IdRe().IsMatch(parts[2]) => (null, parts[2]),
            // Partie-Link einer Runde (…/{runde}/{roundId}/{gameId}) — die Runde zählt.
            4 when IdRe().IsMatch(parts[2]) => (null, parts[2]),
            _ => null,
        };
    }

    /// <summary>
    /// Link einer FREMDEN Übertragung für „Brett hinzufügen“ der Live-Bretter (1.025.0): NUR <c>lichess.org/broadcast/…</c>
    /// (keine nackte Kennung) — Turnier-Link <c>/{slug}/{tourId}</c> → (tourId, null, null), Runden-Link
    /// <c>/{slug}/{runde}/{roundId}</c> → (null, roundId, null), Partie-Link <c>/{slug}/{runde}/{roundId}/{gameId}</c> →
    /// (null, roundId, gameId). Jede Kennung muss acht Buchstaben/Ziffern sein; sonst <c>null</c>.
    /// </summary>
    public static (string? TourId, string? RoundId, string? GameId)? BoardLinkOf(string? input)
    {
        var s = (input ?? "").Trim();
        if (s.Length > 400) return null;
        var m = LinkRe().Match(s);
        if (!m.Success) return null;
        // Nur der Wirt lichess.org (auch www./http), nicht „evil.com/?lichess.org/broadcast/…“.
        if (!Uri.TryCreate(s.Contains("://", StringComparison.Ordinal) ? s : "https://" + s, UriKind.Absolute, out var uri)
            || !(uri.Host.Equals("lichess.org", StringComparison.OrdinalIgnoreCase) || uri.Host.Equals("www.lichess.org", StringComparison.OrdinalIgnoreCase)))
            return null;
        var parts = m.Groups[1].Value.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length switch
        {
            2 when IdRe().IsMatch(parts[1]) => (parts[1], null, null),
            3 when IdRe().IsMatch(parts[2]) => (null, parts[2], null),
            4 when IdRe().IsMatch(parts[2]) && IdRe().IsMatch(parts[3]) => (null, parts[2], parts[3]),
            _ => null,
        };
    }

    /// <summary>Ist das eine Lichess-Kennung (acht Buchstaben/Ziffern)?</summary>
    public static bool IsId(string? s) => s is not null && IdRe().IsMatch(s);

    [GeneratedRegex("^[A-Za-z0-9]{8}$")]
    private static partial Regex IdRe();
    [GeneratedRegex(@"lichess\.org/broadcast/([^?#\s]+)", RegexOptions.IgnoreCase)]
    private static partial Regex LinkRe();

    /// <summary>
    /// Die Rundennummer aus dem Lichess-Namen („Round 3", „Runde 3", „R3", „3. Runde", „Round 3.2" → 3); <c>null</c> ohne Zahl.
    /// </summary>
    public static int? RoundNumberOf(string? name)
    {
        var m = RoundNumberRe().Match(name ?? "");
        return m.Success && int.TryParse(m.Groups[1].Value, out var n) ? n : null;
    }

    [GeneratedRegex(@"(\d{1,3})")]
    private static partial Regex RoundNumberRe();

    /// <summary>
    /// Die Lichess-Runde zur chess-results-Runde <paramref name="round"/>: über die Zahl im Namen, wenn jede Runde eine
    /// eigene trägt; sonst über die Reihenfolge (1 = erste Runde der Übertragung). <c>null</c> = gibt es nicht.
    /// </summary>
    public static Round? RoundFor(IReadOnlyList<Round> rounds, int round)
    {
        var numbers = rounds.Select(r => RoundNumberOf(r.Name)).ToList();
        if (numbers.All(n => n is not null) && numbers.Distinct().Count() == numbers.Count)
            return rounds.FirstOrDefault(r => RoundNumberOf(r.Name) == round);
        return round >= 1 && round <= rounds.Count ? rounds[round - 1] : null;
    }

    private static string? Str(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
}
