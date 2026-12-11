using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace RookHub.Api.Services.Library;

/// <summary>
/// Der Stellungsschlüssel des Stellungsfilters der Punktepartie (1.136.0): Brett, Seite am Zug und Rochaderechte —
/// OHNE e.p.-Feld und Zähler. Derselbe Zuschnitt wie <c>RepertoireReach.Key</c> und <c>normalizeFen</c> im Frontend
/// (dieselbe Stellung entsteht mit und ohne Doppelschritt als letztem Zug; chess.js und Gera.Chess setzen das Feld
/// verschieden), aber mit zwei Härtungen für FREMDE Eingabe (eingefügte FEN, Analysebrett):
/// <list type="bullet">
/// <item>Die Rochaderechte werden am Brett geprüft und in die Form „KQkq" gebracht: ein Recht, zu dem König oder Turm
/// nicht mehr auf dem Ausgangsfeld steht, gibt es nicht (ein Editor schreibt gern „KQkq" über jede Stellung), und
/// „kqKQ" ist dasselbe wie „KQkq". Ohne das fände eine eingefügte FEN die Partien, die dort stehen, nicht.</item>
/// <item>Ohne genau einen König je Seite ist es keine Stellung, die in einer Partie vorkommen kann.</item>
/// </list>
/// </summary>
public static class GuessPositionKey
{
    /// <summary>Schlüssel der Grundstellung — dort gilt der Zugfolgen-Baum (jede Partie mit Eröffnungszeile).</summary>
    public const string StartKey = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq";

    /// <summary>Der Schlüssel zu <paramref name="fen"/>, oder <c>null</c>, wenn das keine brauchbare FEN ist.</summary>
    public static string? Of(string? fen)
    {
        var norm = FenListParser.NormalizeFen(fen?.Trim());
        if (norm == null) return null;
        var parts = norm.Split(' ');
        var board = parts[0];
        if (board.Count(c => c == 'K') != 1 || board.Count(c => c == 'k') != 1) return null;
        return $"{board} {parts[1]} {Castling(board, parts[2])}";
    }

    /// <summary>64-Bit-Hash eines Schlüssels: die ersten 8 Byte von SHA-256 (stabil über Prozesse und Versionen, anders
    /// als <c>string.GetHashCode</c>; Kollisionen bei einigen Millionen Stellungen praktisch ausgeschlossen).</summary>
    public static long HashKey(string key)
    {
        Span<byte> digest = stackalloc byte[32];
        SHA256.HashData(Encoding.UTF8.GetBytes(key), digest);
        return BinaryPrimitives.ReadInt64LittleEndian(digest);
    }

    /// <summary>Hash der Stellung zu <paramref name="fen"/>; <c>null</c> bei unbrauchbarer FEN.</summary>
    public static long? Hash(string? fen) => Of(fen) is { } key ? HashKey(key) : null;

    /// <summary>Die Rochaderechte, die das Brett zulässt, in der Reihenfolge K, Q, k, q; keins = „-".
    /// Shredder-/X-FEN-Buchstaben (Dateien) fallen weg — im Bestand gibt es nur klassische Partien.</summary>
    internal static string Castling(string board, string castling)
    {
        var rows = Expand(board);
        bool At(char piece, int file, int rank) => rows[8 - rank][file] == piece;   // rank 1..8, file 0..7
        var sb = new StringBuilder(4);
        if (castling.Contains('K') && At('K', 4, 1) && At('R', 7, 1)) sb.Append('K');
        if (castling.Contains('Q') && At('K', 4, 1) && At('R', 0, 1)) sb.Append('Q');
        if (castling.Contains('k') && At('k', 4, 8) && At('r', 7, 8)) sb.Append('k');
        if (castling.Contains('q') && At('k', 4, 8) && At('r', 0, 8)) sb.Append('q');
        return sb.Length == 0 ? "-" : sb.ToString();
    }

    /// <summary>Die acht Reihen (8 zuerst) als je acht Zeichen, Leerfeld = „.". Das Brett ist von
    /// <see cref="FenListParser.NormalizeFen"/> schon geprüft (8 × 8).</summary>
    private static string[] Expand(string board)
        => board.Split('/').Select(rank =>
        {
            var sb = new StringBuilder(8);
            foreach (var c in rank)
            {
                if (c is >= '1' and <= '8') sb.Append('.', c - '0');
                else sb.Append(c);
            }
            return sb.ToString();
        }).ToArray();
}
