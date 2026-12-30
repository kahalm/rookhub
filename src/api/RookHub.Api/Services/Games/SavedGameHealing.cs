using System.Globalization;
using System.Text;
using RookHub.Api.DTOs.Games;
using RookHub.Api.DTOs.Scoresheet;
using RookHub.Api.Models;
using static RookHub.Api.Services.Games.SavedGamePgn;

namespace RookHub.Api.Services.Games;

/// <summary>
/// Eine gespeicherte Partie ERGÄNZEN (erneutes „Partie speichern“, Lichess-Reparaturlauf, korrigierte Vereinspartie): dazu
/// kommen Züge und was bisher fehlt — Ergebnis statt „*“, je Seite die Wertung, leere Kopfdaten. Was schon dasteht, bleibt:
/// Namen, Turnier, Ort, Runde, Datum, Ergebnis, Wertungen und die Kommentare zu den Zügen (auch <c>[%clk]</c>, Pfeile und die
/// Einleitung vor dem ersten Zug). Einzige Ausnahme: ein Seitentitel im Namen („Rapid Chess • kahalm“) weicht einem Namen.
/// </summary>
internal static class SavedGameHealing
{
    private const string DefaultEvent = "RepCheck saved game";

    /// <summary>Bringt der neue Stand etwas, das der Partie fehlt (Züge ausgenommen)?</summary>
    internal static bool HasNews(SavedGame g, SaveGameInputDto dto, string result)
        => (Open(g.Result) && !Open(result))
           || (WhiteElo(g) == null && IsPlausibleElo(dto.WhiteElo))
           || (BlackElo(g) == null && IsPlausibleElo(dto.BlackElo))
           || SavedGameImport.FillsMissing(g, dto);

    /// <summary>PGN und Spalten ergänzen. <paramref name="moves"/> sind die gespeicherten Züge oder ihre Fortsetzung — die
    /// Kommentare hängen am Halbzug und bleiben dort.</summary>
    internal static void Apply(SavedGame g, IReadOnlyList<string> moves, SaveGameInputDto dto, string result)
    {
        var tags = PgnParser.SplitGames(g.Pgn).FirstOrDefault().Headers ?? new Dictionary<string, string>();
        string? T(string k) => tags.TryGetValue(k, out var v) && !string.IsNullOrWhiteSpace(v) && !v.StartsWith('?') ? v : null;

        var white = KeepName(T("White") ?? g.White, dto.White);
        var black = KeepName(T("Black") ?? g.Black, dto.Black);
        var res = Open(g.Result) ? result : g.Result!;
        g.WhiteElo = WhiteElo(g) ?? PlausibleElo(dto.WhiteElo);
        g.BlackElo = BlackElo(g) ?? PlausibleElo(dto.BlackElo);
        g.TimeControl ??= CleanTimeControl(T("TimeControl")) ?? CleanTimeControl(dto.TimeControl);
        g.PlayedAt ??= dto.PlayedAt;
        if (string.IsNullOrWhiteSpace(g.SourceUrl)) g.SourceUrl = Clip(dto.SourceUrl, 1000);

        // Reihenfolge wie BuildPgn: Pflicht-Kopf, Wertungen, Bedenkzeit, dann alles Übrige der gespeicherten Partie.
        var kept = new Dictionary<string, string>(StringComparer.Ordinal);
        if (g.WhiteElo is int we) kept["WhiteElo"] = we.ToString(CultureInfo.InvariantCulture);
        if (g.BlackElo is int be) kept["BlackElo"] = be.ToString(CultureInfo.InvariantCulture);
        if ((T("TimeControl") ?? g.TimeControl) is { } tc) kept["TimeControl"] = tc;
        foreach (var (k, v) in tags) kept.TryAdd(k, v);

        tags.TryGetValue("FEN", out var fen);
        var pgn = BuildHeaderedPgn(kept, new GameHeaderInput(tags.TryGetValue("Event", out var ev) ? ev : DefaultEvent,
                T("Site") ?? g.SourceUrl, T("Date") ?? g.PlayedAt?.ToString("yyyy.MM.dd", CultureInfo.InvariantCulture), T("Round"),
                white, black, res), res, moves, string.IsNullOrWhiteSpace(fen) ? null : fen.Trim(), StoredComments(g.Pgn));
        g.Pgn = tags.ContainsKey("Round") ? pgn : pgn.Replace("[Round \"?\"]\n", "");
        g.MoveCount = moves.Count;
        g.White = Clip(white, 120);
        g.Black = Clip(black, 120);
        g.Result = res;
        g.HeadersScanned = true;
    }

    /// <summary>
    /// Kommentare einer Kopie für die korrigierte Zugfolge der Vereinspartie: der Text bleibt am selben Halbzug, die Uhr kommt
    /// von der Vereinspartie (<paramref name="clocks"/>; <c>null</c> = sie führt keine, dann bleibt die der Kopie). Kommentare
    /// hinter dem neuen Partieende stehen danach am letzten Zug.
    /// </summary>
    internal static Dictionary<int, string>? CommentsForCorrectedMoves(string pgn, int plies, IReadOnlyList<int?>? clocks)
    {
        var merged = new Dictionary<int, string>();
        foreach (var (ply, text) in StoredComments(pgn).OrderBy(c => c.Key))
        {
            var kept = clocks == null && ply < plies ? text : PgnClock.Strip(text);
            if (kept.Length == 0) continue;
            var at = Math.Min(ply, plies - 1);
            merged[at] = merged.TryGetValue(at, out var before) ? $"{before} {kept}" : kept;
        }
        for (var i = 0; clocks != null && i < Math.Min(clocks.Count, plies); i++)
            if (PgnClock.Combine(clocks[i], merged.GetValueOrDefault(i)) is { } c) merged[i] = c;
        return merged.Count == 0 ? null : merged;
    }

    /// <summary>Die Kommentare eines gespeicherten PGN ungekürzt je Halbzug (Zählung wie <see cref="StoredSans"/> ohne die
    /// „…“-Platzhalter; <c>-1</c> = Einleitung) — anders als <c>PgnParser.ExtractMoveComments</c> samt <c>[%…]</c>.</summary>
    internal static Dictionary<int, string> StoredComments(string? pgn)
    {
        var text = PgnParser.SplitGames(pgn ?? string.Empty).FirstOrDefault().MoveText ?? string.Empty;
        var comments = new Dictionary<int, string>();
        var token = new StringBuilder();
        var ply = -1;
        for (var i = 0; i <= text.Length; i++)
        {
            var c = i < text.Length ? text[i] : ' ';
            if (c != '{' && !char.IsWhiteSpace(c)) { token.Append(c); continue; }
            if (IsMove(token.ToString())) ply++;
            token.Clear();
            if (c != '{') continue;
            var end = text.IndexOf('}', i);
            if (end < 0) end = text.Length;
            var body = text[(i + 1)..end].Trim();
            if (body.Length > 0) comments[ply] = comments.TryGetValue(ply, out var before) ? $"{before} {body}" : body;
            i = end;
        }
        return comments;
    }

    private static bool IsMove(string token)
        => token.Length > 0 && !(char.IsDigit(token[0]) && (token.Contains('.') || token.Contains('…')))
           && token[0] != '$' && !AllowedResults.Contains(token) && token.Any(c => c != '.' && c != '…');

    private static bool Open(string? result) => result is null or "*" || !AllowedResults.Contains(result);
    private static int? WhiteElo(SavedGame g) => g.WhiteElo ?? ParseEloHeader(g.Pgn, "WhiteElo");
    private static int? BlackElo(SavedGame g) => g.BlackElo ?? ParseEloHeader(g.Pgn, "BlackElo");

    private static string? KeepName(string? stored, string? incoming)
    {
        if (string.IsNullOrWhiteSpace(incoming)) return stored;
        return string.IsNullOrWhiteSpace(stored) || (LichessGameIds.HasTitlePrefix(stored) && !LichessGameIds.HasTitlePrefix(incoming))
            ? incoming : stored;
    }
}
