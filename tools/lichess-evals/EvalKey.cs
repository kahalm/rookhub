using System.Buffers.Binary;
using System.Security.Cryptography;

namespace RookHub.Tools.LichessEvals;

/// <summary>
/// Stellungsschlüssel aus den rohen Bytes einer FEN: Brett, Zugrecht, Rochade, davon die ersten 8 Byte SHA-256. Gegenstück zu
/// <c>GuessPositionKey.Hash</c> und <c>RepertoirePositionIndexer.HashFen</c>, hier ohne Zeichenketten, weil die Datei rund
/// 400 Millionen Zeilen hat. Beide Seiten hält <c>LichessEvalsTests</c> mit literalen Werten fest.
/// </summary>
public static class EvalKey
{
    /// <summary><c>false</c> bei unbrauchbarer FEN und bei Chess960 (Rochade mit Dateibuchstaben).</summary>
    public static bool TryHash(ReadOnlySpan<byte> fen, out long hash)
    {
        hash = 0;
        var boardEnd = fen.IndexOf((byte)' ');
        if (boardEnd is < 15 or > 71 || fen.Length < boardEnd + 4) return false;
        var side = fen[boardEnd + 1];
        if (side is not ((byte)'w' or (byte)'b') || fen[boardEnd + 2] != ' ') return false;

        Span<byte> squares = stackalloc byte[64];
        squares.Clear();
        int at = 0, rank = 0, white = 0, black = 0;
        foreach (var c in fen[..boardEnd])
        {
            if (c == '/')
            {
                if (at != ++rank * 8 || rank > 7) return false;
            }
            else if (c is >= (byte)'1' and <= (byte)'8') at += c - '0';
            else
            {
                if (at >= (rank + 1) * 8 || !"pnbrqkPNBRQK"u8.Contains(c)) return false;
                if (c == 'K') white++;
                else if (c == 'k') black++;
                squares[at++] = c;
            }
            if (at > (rank + 1) * 8) return false;
        }
        if (at != 64 || rank != 7 || white != 1 || black != 1) return false;

        var castling = fen[(boardEnd + 3)..];
        if (castling.IndexOf((byte)' ') is var end and >= 0) castling = castling[..end];
        if (castling.IsEmpty || castling.IndexOfAnyExcept("KQkq-"u8) >= 0) return false;

        Span<byte> key = stackalloc byte[80];
        fen[..(boardEnd + 3)].CopyTo(key);
        var n = boardEnd + 3;
        // Ein Recht zählt nur, wenn König und Turm auf ihren Ausgangsfeldern stehen (Feld 0 = a8).
        if (castling.Contains((byte)'K') && squares[60] == 'K' && squares[63] == 'R') key[n++] = (byte)'K';
        if (castling.Contains((byte)'Q') && squares[60] == 'K' && squares[56] == 'R') key[n++] = (byte)'Q';
        if (castling.Contains((byte)'k') && squares[4] == 'k' && squares[7] == 'r') key[n++] = (byte)'k';
        if (castling.Contains((byte)'q') && squares[4] == 'k' && squares[0] == 'r') key[n++] = (byte)'q';
        if (n == boardEnd + 3) key[n++] = (byte)'-';

        Span<byte> digest = stackalloc byte[32];
        SHA256.HashData(key[..n], digest);
        hash = BinaryPrimitives.ReadInt64LittleEndian(digest);
        return true;
    }
}
