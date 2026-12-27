using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Services.League;

namespace RookHub.Api.Services.Prep;

/// <summary>Die Partien zu einer Stellung des Eröffnungsbaums (<c>…/tree/games</c>): dieselbe Auswahl und dieselbe Zählung wie
/// <see cref="TreeAsync"/>, seitenweise, jüngste zuerst — PGN und Namen nur für die ausgelieferte Seite.</summary>
public sealed partial class PrepCardService
{
    /// <summary>Was eine Online-Partie erst auf ihrer Seite braucht (die Auswahl lädt nur die Eröffnung).</summary>
    private sealed record OnlineDetail(long Id, string Moves, string? Opponent, int? OpponentRating, int? PlayerRating, string Site);

    /// <summary><c>{ id, fide, name, color, line, total, skip, limited, since, tooDeep?, games[] }</c>; <c>total</c> = das des Baums mit denselben
    /// Parametern. Reihenfolge: Datum absteigend (ohne Datum hinten), am selben Tag die Brettpartien wie in der Karte, dann
    /// online nach Id absteigend. <c>key</c> ist je Partie fest: <c>p&lt;PrepId&gt;</c>, <c>o&lt;OnlineId&gt;</c>,
    /// <c>l&lt;Prüfsumme&gt;</c> (Partien von LeagueHub haben keine eigene Id). Online-Partien eines verborgenen Kontos nennen nur
    /// ihr Jahr und stehen am Ende dieses Jahres in der Reihenfolge ihres Schlüssels (<see cref="HiddenKey"/>): der Platz zwischen
    /// datierten Partien verriete sonst den Tag.</summary>
    public async Task<JsonObject> TreeGamesAsync(Loaded l, string color, string? line, LeagueProfileStore.TreeFilter filter,
        int skip, int take, CancellationToken ct)
    {
        color = TreeColor(color);
        var prefix = TreeLine(line);
        var o = new JsonObject();
        Head(o, l);
        o["color"] = color;
        o["line"] = string.Join(' ', prefix);
        o["skip"] = skip;
        o["limited"] = l.Limited;                 // ältere Bestandspartien fehlen; „games“ (Zahl im Bestand) heißt hier schon die Liste
        o["since"] = l.Since is { } since ? DateText(since) : null;
        if (prefix.Count > LeagueProfileStore.TreeMaxPlies)
        {
            o["total"] = 0;
            o["tooDeep"] = true;
            o["games"] = new JsonArray();
            return o;
        }

        var pick = await TreePickAsync(l, color, filter, ct);
        var hits = OpeningTreeCounter.Find(prefix, pick.Games, LeagueProfileStore.TreeMaxPlies);
        o["total"] = hits.Count;

        // Konten Minderjähriger: die Partie zählt und steht da, aber ohne Gegner, Seite, PGN, Tag und Id
        var hidden = pick.Online.Count > 0 && l.Player.FideId is { } fide
                     && (await LeagueHiddenAccounts.FidesAsync(db, new[] { fide }, ct)).Contains(fide);

        var boards = pick.Board.Count;
        int OnlineDay(DateTime t) => hidden ? t.Year * 10000 : DayOf(t);
        int Day(int i) => i < boards ? pick.Board[i].PlayedOn ?? -1 : OnlineDay(pick.Online[i - boards].PlayedAt);
        // Brettpartien stehen in der Liste vorn und in der Reihenfolge der Karte: ihr Platz entscheidet den Gleichstand
        var page = hits.OrderByDescending(h => Day(h.Index))
            .ThenBy(h => h.Index < boards ? h.Index : boards)
            .ThenBy(h => hidden && h.Index >= boards ? HiddenKey(pick.Online[h.Index - boards].Id) : "", StringComparer.Ordinal)
            .ThenByDescending(h => hidden || h.Index < boards ? 0 : pick.Online[h.Index - boards].Id)
            .Skip(skip).Take(take).ToList();

        var onBoard = page.Where(h => h.Index < boards).Select(h => pick.Board[h.Index]).ToList();
        var pgns = await AsPgnGamesAsync(onBoard, ct);
        var ids = page.Where(h => h.Index >= boards).Select(h => pick.Online[h.Index - boards].Id).ToList();
        var details = ids.Count == 0 ? [] : await db.LeagueOnlineGames.AsNoTracking().Where(g => ids.Contains(g.Id))
            .Select(g => new OnlineDetail(g.Id, g.Moves, g.Opponent, g.OpponentRating, g.PlayerRating, g.Account.Site))
            .ToDictionaryAsync(g => g.Id, ct);

        var games = new JsonArray();
        var next = 0;                               // die nächste Brettpartie der Seite in onBoard/pgns
        foreach (var h in page)
        {
            if (h.Index < boards)
            {
                var card = onBoard[next];
                var game = pgns[next++];
                var partial = LeaguePartialGames.Is(game);
                var key = card.PrepId is { } pid ? "p" + pid.ToString(CultureInfo.InvariantCulture)
                    : "l" + LeagueKey(game, card.Moves);
                games.Add((JsonNode)Listed(key, game, card.Color, false, partial, h.Ply, partial ? null : game.Raw.Trim() + "\n"));
                continue;
            }
            var row = pick.Online[h.Index - boards];
            if (!details.TryGetValue(row.Id, out var d)) continue;     // inzwischen mit seinem Konto gelöscht
            var played = OnlineGame(l, row.PlayedAt, row.White, row.Result, d);
            var entry = Listed(hidden ? HiddenKey(row.Id) : "o" + row.Id.ToString(CultureInfo.InvariantCulture), played, color, true, false,
                h.Ply, hidden ? null : played.Raw);
            if (hidden)
            {
                foreach (var field in new[] { "vs", "event", "vs_elo" }) entry[field] = "";
                entry["date"] = row.PlayedAt.Year.ToString("D4", CultureInfo.InvariantCulture);
            }
            games.Add((JsonNode)entry);
        }
        o["games"] = games;
        return o;
    }

    /// <summary>Prüfsumme über Angaben und Züge: dieselbe Partie behält ihren Schlüssel, auch wenn neuere dazukommen.</summary>
    private static string LeagueKey(LeagueProfileBuilder.Game game, string moves) => PrepPgn.Hash(string.Join('\n',
        new[] { "Date", "Event", "Round", "White", "Black", "Result" }.Select(h => game.Headers.GetValueOrDefault(h)).Append(moves)))
        .ToString("x16", CultureInfo.InvariantCulture);

    private static readonly byte[] HiddenSecret = RandomNumberGenerator.GetBytes(32);

    /// <summary>Schlüssel einer Partie eines verborgenen Kontos: <c>h&lt;HMAC&gt;</c> mit einem Geheimnis, das nur dieser Prozess kennt —
    /// eine bloße Prüfsumme der Id ließe sich durchprobieren. Hält bis zum Neustart; das reicht, um beim Blättern Doppelte zu erkennen.</summary>
    private static string HiddenKey(long id)
    {
        Span<byte> bytes = stackalloc byte[8];
        BinaryPrimitives.WriteInt64LittleEndian(bytes, id);
        return "h" + Convert.ToHexStringLower(HMACSHA256.HashData(HiddenSecret, bytes).AsSpan(0, 8));
    }

    private static int DayOf(DateTime t) => t.Year * 10000 + t.Month * 100 + t.Day;

    /// <summary>Eine Zeile der Liste: die Form der „letzten Partien" plus Schlüssel, Ergebnis, Herkunft, Halbzug und PGN.</summary>
    private static JsonObject Listed(string key, LeagueProfileBuilder.Game game, string color, bool online, bool partial, int ply,
        string? pgn)
    {
        var e = LeagueProfileBuilder.RecentEntry(game, color);
        e["key"] = key;
        e["result"] = game.Headers.GetValueOrDefault("Result") ?? "*";
        e["online"] = online;
        e["partial"] = partial;
        e["ply"] = ply;
        e["pgn"] = pgn;
        return e;
    }

    /// <summary>Eine Online-Partie als PGN: seine Seite trägt den Namen der Karte, die andere den Nutzernamen des Gegners.</summary>
    private static LeagueProfileBuilder.Game OnlineGame(Loaded l, DateTime playedAt, bool white, string result, OnlineDetail d)
    {
        var opponent = string.IsNullOrWhiteSpace(d.Opponent) ? "?" : d.Opponent;
        var h = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["Event"] = LeagueOnlineSites.Label(d.Site), ["Site"] = "?", ["Date"] = DateText(DayOf(playedAt)), ["Round"] = "?",
            ["White"] = white ? l.Player.Name : opponent, ["Black"] = white ? opponent : l.Player.Name, ["Result"] = result,
        };
        if ((white ? d.PlayerRating : d.OpponentRating) is { } we) h["WhiteElo"] = we.ToString(CultureInfo.InvariantCulture);
        if ((white ? d.OpponentRating : d.PlayerRating) is { } be) h["BlackElo"] = be.ToString(CultureInfo.InvariantCulture);
        var sb = new StringBuilder();
        foreach (var (k, v) in h) sb.Append(PgnWriter.Tag(k, v));
        sb.Append('\n');
        sb.Append(Wrap(PgnWriter.MoveText(d.Moves.Split(' ', StringSplitOptions.RemoveEmptyEntries), result: result)));
        sb.Append('\n');
        return new LeagueProfileBuilder.Game(h, sb.ToString(), d.Site);
    }
}
