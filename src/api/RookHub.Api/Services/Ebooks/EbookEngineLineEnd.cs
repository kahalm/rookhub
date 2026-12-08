using RookHub.Api.Services.Games;
using RookHub.Api.Services.Puzzles;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Wo eine Engine-Lösung OHNE Matt endet (1.116.0, Wunsch 07.12.2026): nach dem letzten eindeutigen Löserzug statt fest nach
/// 7 Halbzügen. Anlass: Buch 32, Problem 1 — 1.Tf6+ Kg7 2.Tb6 gabelt zwei Läufer, danach gewinnen mehrere Züge gleich gut.
/// <list type="bullet">
/// <item><b>Eindeutig</b>: der Zug der Linie ist der beste, und der zweitbeste wäre nach <see cref="EbookSolutionChecker.BookMoveOk"/>
/// nicht vertretbar (mehr als 120 cp schlechter UND unter +400) — dieselbe Regel, mit der Buchzüge bestätigt werden.</item>
/// <item>Der erste Löserzug gehört immer dazu und wird nicht eigens geprüft.</item>
/// <item><b>EIN</b> mehrdeutiger Zug vor einem späteren eindeutigen wird überbrückt, zwei hintereinander beenden die Linie
/// (danach ist „eindeutig“ meist nur noch ein Abtausch beim Verwerten).</item>
/// <item><b>Selbstverständliches</b> (<see cref="IsForcedOrPlainRecapture"/>) verlängert die Linie nicht und wird nicht
/// gerechnet; es bleibt nur stehen, wenn danach noch ein eindeutiger Zug kommt.</item>
/// </list>
/// Spiegel im Leser („Stockfish jetzt“): <c>features/ebooks/ebook-engine-line-end.ts</c>; beide prüfen die Fälle aus
/// <c>ebook-engine-line-end.cases.json</c> — Regel ändern heißt beide Seiten und die Fälle ändern.
/// </summary>
public static class EbookEngineLineEnd
{
    /// <summary>So viele mehrdeutige Löserzüge hintereinander beenden die Linie.</summary>
    private const int MaxOpen = 2;

    /// <summary>Wie viele Halbzüge der (spielbaren) Linie stehen bleiben: immer ungerade, also Ende auf einem Löserzug. Höchstens drei Suchen
    /// bei 7 Halbzügen.</summary>
    public static async Task<int> PliesAsync(IPositionEvaluator engine, string fen, IReadOnlyList<string> line, int moveTimeMs, CancellationToken ct)
    {
        var keep = 1;
        var open = 0;
        for (var i = 2; i < line.Count; i += 2)
        {
            if (IsForcedOrPlainRecapture(fen, line, i)) continue;
            var top = await engine.EvaluateTopAsync(fen, line.Take(i).ToList(), 2, moveTimeMs, ct);
            if (IsOnlyGoodMove(top, line[i])) { keep = i + 1; open = 0; }
            else if (++open == MaxOpen) break;
        }
        return keep;
    }

    internal static bool IsOnlyGoodMove(IReadOnlyList<UciResult> top, string move) =>
        top.Count >= 2 && top[0].Pv.Count > 0 && top[0].Pv[0] == move && !EbookSolutionChecker.BookMoveOk(top[0].Score, top[1].Score);

    /// <summary>
    /// Ist der Löserzug an Stelle <paramref name="i"/> (≥ 2) der einzig legale oder ein gewöhnliches Zurückschlagen? Gewöhnlich =
    /// der Gegner hat eben auf diesem Feld geschlagen, und der Löser bekommt dort mindestens zurück, was er verloren hat (samt
    /// dem, was er mit dem Zug davor auf dem Feld geholt hat). Ein Opfer wie 1.Txe6 fxe6 2.Dxe6+ zählt nicht dazu.
    /// </summary>
    internal static bool IsForcedOrPlainRecapture(string fen, IReadOnlyList<string> line, int i)
    {
        var board = TacticsBoard.TryParse(fen);
        var taken = new int[i + 1];
        for (var k = 0; k <= i; k++)
        {
            if (board == null || Target(line[k]) is not { } to) return false;
            taken[k] = board.At(to) is { } piece && TacticsBoard.IsWhite(piece) != board.WhiteToMove ? TacticMotifs.Value(piece) : 0;
            if (k == i) break;
            board = board.Apply(line[k]);
        }
        if (board!.LegalMoves().Count == 1) return true;
        var square = Target(line[i]);
        if (Target(line[i - 1]) != square || taken[i - 1] == 0) return false;
        return taken[i] + (Target(line[i - 2]) == square ? taken[i - 2] : 0) >= taken[i - 1];
    }

    private static int? Target(string uci) => uci.Length >= 4 ? TacticsBoard.SquareIndex(uci[2..4]) : null;
}
