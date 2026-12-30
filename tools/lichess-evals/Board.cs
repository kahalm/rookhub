namespace RookHub.Tools.LichessEvals;

/// <summary>
/// Spielt SAN-Züge aus der Grundstellung nach, nur so weit, wie der Stellungsschlüssel es braucht. Kein Verweis auf die API und keine
/// Bibliothek: ein Bestand hat rund 500 Millionen Halbzüge. Felder zählen wie in der FEN, 0 = a8.
/// </summary>
public sealed class Board
{
    private static readonly (int File, int Rank)[] Knight = [(1, 2), (2, 1), (2, -1), (1, -2), (-1, -2), (-2, -1), (-2, 1), (-1, 2)];
    private static readonly (int File, int Rank)[] Straight = [(1, 0), (-1, 0), (0, 1), (0, -1)];
    private static readonly (int File, int Rank)[] Diagonal = [(1, 1), (1, -1), (-1, 1), (-1, -1)];

    private readonly byte[] _squares = new byte[64];
    private bool _white;
    private int _enPassant;
    /// <summary>Bits für K, Q, k, q.</summary>
    private int _castling;

    public Board() => Reset();

    public void Reset()
    {
        "rnbqkbnrpppppppp"u8.CopyTo(_squares);
        _squares.AsSpan(16, 32).Clear();
        "PPPPPPPPRNBQKBNR"u8.CopyTo(_squares.AsSpan(48));
        (_white, _enPassant, _castling) = (true, -1, 15);
    }

    /// <summary>Schlüssel der Stellung, siehe <see cref="EvalKey"/>.</summary>
    public long Key()
    {
        Span<byte> fen = stackalloc byte[80];
        var n = 0;
        for (var rank = 0; rank < 8; rank++)
        {
            if (rank > 0) fen[n++] = (byte)'/';
            var empty = 0;
            foreach (var piece in _squares.AsSpan(rank * 8, 8))
            {
                if (piece == 0) { empty++; continue; }
                if (empty > 0) fen[n++] = (byte)('0' + empty);
                empty = 0;
                fen[n++] = piece;
            }
            if (empty > 0) fen[n++] = (byte)('0' + empty);
        }
        fen[n++] = (byte)' ';
        fen[n++] = (byte)(_white ? 'w' : 'b');
        fen[n++] = (byte)' ';
        if (_castling == 0) fen[n++] = (byte)'-';
        for (var i = 0; i < 4; i++)
            if ((_castling & 1 << i) != 0) fen[n++] = "KQkq"u8[i];
        return EvalKey.TryHash(fen[..n], out var key) ? key : throw new InvalidOperationException("Unmögliche Stellung.");
    }

    /// <summary>Spielt den Zug. <c>false</c> = unlesbar, unmöglich oder mehrdeutig; das Brett bleibt dann, wie es war.</summary>
    public bool TryPlay(ReadOnlySpan<byte> san)
    {
        san = san.TrimEnd("+#!?"u8);
        if (san.SequenceEqual("O-O"u8)) return TryCastle(true);
        if (san.SequenceEqual("O-O-O"u8)) return TryCastle(false);

        byte promotion = 0;
        if (san.Length > 2 && san[^2] == '=')
        {
            promotion = san[^1];
            if (!"QRBN"u8.Contains(promotion)) return false;
            san = san[..^2];
        }
        if (san.Length < 2) return false;
        var kind = (byte)'P';
        if ("KQRBN"u8.Contains(san[0]))
        {
            kind = san[0];
            san = san[1..];
        }
        if (san.Length < 2 || san[^2] is < (byte)'a' or > (byte)'h' || san[^1] is < (byte)'1' or > (byte)'8') return false;
        var to = (san[^2] - 'a') + ('8' - san[^1]) * 8;
        san = san[..^2];
        var capture = san.Length > 0 && san[^1] == 'x';
        if (capture) san = san[..^1];
        int file = -1, rank = -1;
        foreach (var c in san)
        {
            if (c is >= (byte)'a' and <= (byte)'h' && file < 0 && rank < 0) file = c - 'a';
            else if (c is >= (byte)'1' and <= (byte)'8' && rank < 0) rank = '8' - c;
            else return false;
        }

        if (_squares[to] != 0 && IsWhite(_squares[to]) == _white) return false;
        if (kind == 'P' && (promotion != 0) != (to / 8 is 0 or 7)) return false;
        if (kind != 'P' && promotion != 0) return false;

        var piece = Own(kind);
        var from = -1;
        for (var s = 0; s < 64; s++)
        {
            if (_squares[s] != piece || (file >= 0 && s % 8 != file) || (rank >= 0 && s / 8 != rank)) continue;
            if (!(kind == 'P' ? PawnReaches(s, to, capture) : Reaches(kind, s, to)) || !IsSafe(s, to)) continue;
            if (from >= 0) return false;
            from = s;
        }
        if (from < 0) return false;

        if (kind == 'P' && to == _enPassant) _squares[to + (_white ? 8 : -8)] = 0;
        _squares[to] = promotion != 0 ? Own(promotion) : piece;
        _squares[from] = 0;
        _enPassant = kind == 'P' && Math.Abs(to - from) == 16 ? (from + to) / 2 : -1;
        _castling &= ~(Rights(from) | Rights(to));
        _white = !_white;
        return true;
    }

    private bool TryCastle(bool kingside)
    {
        var king = _white ? 60 : 4;
        if ((_castling & (kingside ? 1 : 2) << (_white ? 0 : 2)) == 0) return false;
        var step = kingside ? 1 : -1;
        var rook = kingside ? king + 3 : king - 4;
        for (var s = king + step; s != rook; s += step)
            if (_squares[s] != 0) return false;
        for (var i = 0; i < 3; i++)
            if (IsAttacked(king + i * step)) return false;
        (_squares[king + 2 * step], _squares[king + step]) = (_squares[king], _squares[rook]);
        (_squares[king], _squares[rook]) = (0, 0);
        _enPassant = -1;
        _castling &= _white ? 12 : 3;
        _white = !_white;
        return true;
    }

    private static int Rights(int square) => square switch { 60 => 3, 63 => 1, 56 => 2, 4 => 12, 7 => 4, 0 => 8, _ => 0 };

    private static bool IsWhite(byte piece) => piece < 'a';

    private byte Own(byte kind) => _white ? kind : (byte)(kind | 0x20);

    private bool PawnReaches(int from, int to, bool capture)
    {
        var step = _white ? -8 : 8;
        if (capture) return to / 8 == (from + step) / 8 && Math.Abs(to % 8 - from % 8) == 1 && (_squares[to] != 0 || to == _enPassant);
        return _squares[to] == 0
            && (to == from + step || (to == from + 2 * step && from / 8 == (_white ? 6 : 1) && _squares[from + step] == 0));
    }

    private bool Reaches(byte kind, int from, int to)
    {
        int files = to % 8 - from % 8, ranks = to / 8 - from / 8, wide = Math.Abs(files), high = Math.Abs(ranks);
        if (wide + high == 0) return false;
        if (kind == 'N') return wide * high == 2;
        if (kind == 'K') return wide <= 1 && high <= 1;
        if (!(wide == high ? kind != 'R' : (wide == 0 || high == 0) && kind != 'B')) return false;
        var step = Math.Sign(files) + 8 * Math.Sign(ranks);
        for (var s = from + step; s != to; s += step)
            if (_squares[s] != 0) return false;
        return true;
    }

    /// <summary>Steht der eigene König nach dem Zug nicht im Schach?</summary>
    private bool IsSafe(int from, int to)
    {
        var (moved, taken) = (_squares[from], _squares[to]);
        var passed = to == _enPassant && moved == Own((byte)'P') ? to + (_white ? 8 : -8) : -1;
        var pawn = passed >= 0 ? _squares[passed] : (byte)0;
        (_squares[to], _squares[from]) = (moved, 0);
        if (passed >= 0) _squares[passed] = 0;
        var safe = !IsAttacked(Array.IndexOf(_squares, Own((byte)'K')));
        (_squares[from], _squares[to]) = (moved, taken);
        if (passed >= 0) _squares[passed] = pawn;
        return safe;
    }

    private bool IsAttacked(int square)
    {
        int file = square % 8, rank = square / 8;
        byte Enemy(char kind) => (byte)(_white ? kind | 0x20 : kind);
        byte At(int f, int r) => f is < 0 or > 7 || r is < 0 or > 7 ? (byte)0 : _squares[r * 8 + f];

        var pawns = rank + (_white ? -1 : 1);
        if (At(file - 1, pawns) == Enemy('P') || At(file + 1, pawns) == Enemy('P')) return true;
        foreach (var (f, r) in Knight)
            if (At(file + f, rank + r) == Enemy('N')) return true;
        return Ray(Straight, 'R') || Ray(Diagonal, 'B');

        bool Ray((int File, int Rank)[] directions, char slider)
        {
            foreach (var (f, r) in directions)
                for (var i = 1; i < 8; i++)
                {
                    int x = file + f * i, y = rank + r * i;
                    if (x is < 0 or > 7 || y is < 0 or > 7) break;
                    var piece = _squares[y * 8 + x];
                    if (piece == 0) continue;
                    if (piece == Enemy(slider) || piece == Enemy('Q') || (i == 1 && piece == Enemy('K'))) return true;
                    break;
                }
            return false;
        }
    }
}
