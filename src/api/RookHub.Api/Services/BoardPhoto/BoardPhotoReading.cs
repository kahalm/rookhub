using System.Text.Json;
using RookHub.Api.DTOs.BoardPhoto;

namespace RookHub.Api.Services.BoardPhoto;

/// <summary>Eine Figur mit Fußpunkt in Pixeln des Bildes, das der Server bekam.</summary>
public sealed record SeenPiece(char Piece, PhotoPoint Foot, bool Sure, IReadOnlyList<char> Alternatives);

/// <summary>Die Antwort einer Lesung.</summary>
public sealed record SeenBoard(IReadOnlyList<SeenPiece> Pieces, IReadOnlyList<PhotoPoint> Hidden)
{
    /// <summary>Antwort zerlegen und in Pixel des Originalausschnitts umrechnen (<paramref name="scale"/> = Originalbreite ÷
    /// Breite des gelesenen Bildes). <c>null</c>, wenn es nicht das verlangte JSON ist.</summary>
    public static SeenBoard? Parse(string? json, double scale = 1)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            var pieces = new List<SeenPiece>();
            foreach (var p in doc.RootElement.GetProperty("pieces").EnumerateArray())
            {
                if (PieceOf(p.GetProperty("piece")) is not { } kind) return null;
                pieces.Add(new SeenPiece(kind, Point(p, scale), p.GetProperty("sure").GetBoolean(),
                    p.GetProperty("alternatives").EnumerateArray().Select(PieceOf).OfType<char>().Where(c => c != kind)
                        .Distinct().ToList()));
            }
            var hidden = doc.RootElement.GetProperty("hidden").EnumerateArray().Select(p => Point(p, scale)).ToList();
            return new SeenBoard(pieces, hidden);
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException or FormatException)
        {
            return null;
        }
    }

    private static char? PieceOf(JsonElement e)
        => e.GetString() is { Length: 1 } s && BoardPhotoPrompt.Pieces.Contains(s[0]) ? s[0] : null;

    private static PhotoPoint Point(JsonElement e, double scale)
        => new(e.GetProperty("x").GetDouble() * scale, e.GetProperty("y").GetDouble() * scale);
}

/// <summary>
/// Aus zwei unabhängigen Lesungen desselben Ausschnitts eine Stellung: Fußpunkte → Felder (Homographie), Abgleich,
/// Prüfung. Das Modell hält Fehler oft für sicher; am Testsatz markierte der Abgleich 5 der 7 falsch gelesenen Felder.
/// Auffälliges wird GEMELDET, nie still korrigiert. Bei zwei verschiedenen Figuren auf einem Feld steht die plausiblere
/// im Ergebnis (kein Bauer auf der Grundreihe, dann die sichere Lesung, dann die erste) und das Feld ist markiert.
/// </summary>
public static class BoardPhotoReading
{
    /// <summary>So nah (in Feldbreiten) an einer Feldgrenze gilt das Feld einer Figur als fraglich.</summary>
    internal const double EdgeMargin = 0.12;
    /// <summary>So weit neben dem Brett zählt eine Figur noch zum Randfeld (ungenaue Ecken); weiter draußen gar nicht.</summary>
    internal const double OffBoardTolerance = 0.15;

    private sealed class Cell
    {
        public char Piece = '.';
        public bool Sure = true;
        public string? Reason;
        public readonly List<char> Alternatives = new();
    }

    public static BoardPhotoResultDto Combine(SeenBoard first, SeenBoard? second, BoardHomography board, int width, int height)
    {
        var offBoard = 0;
        var a = Place(first, board, ref offBoard);
        var ignored = 0;
        var b = second == null ? null : Place(second, board, ref ignored);
        offBoard = Math.Max(offBoard, ignored);

        var cells = new Cell[64];
        for (var i = 0; i < 64; i++) cells[i] = b == null ? a[i] : Merge(a[i], b[i], i);
        for (var i = 0; i < 64; i++)
        {
            var p = board.ToPhoto(i % 8 + 0.5, i / 8 + 0.5);
            if (p.X < 0 || p.Y < 0 || p.X >= width || p.Y >= height) cells[i].Reason = "outside";
            // Sicher gelesen und trotzdem unmöglich (am Testsatz ein Läufer auf f8 in beiden Lesungen): zum Prüfen vorlegen.
            else if (IsBackRankPawn(cells[i].Piece, i)) cells[i].Reason ??= "unsure";
        }
        return Result(cells, offBoard);
    }

    private static Cell[] Place(SeenBoard seen, BoardHomography board, ref int offBoard)
    {
        var cells = Enumerable.Range(0, 64).Select(_ => new Cell()).ToArray();
        foreach (var p in seen.Pieces)
        {
            var (u, v) = board.ToBoard(p.Foot.X, p.Foot.Y);
            if (!(u > -OffBoardTolerance && u < 8 + OffBoardTolerance && v > -OffBoardTolerance && v < 8 + OffBoardTolerance))
            {
                offBoard++;
                continue;
            }
            int f = (int)Math.Clamp(Math.Floor(u), 0, 7), r = (int)Math.Clamp(Math.Floor(v), 0, 7);
            var cell = cells[r * 8 + f];
            if (cell.Piece != '.')
            {
                // Zwei Figuren auf einem Feld: die erste (weiter vorn) bleibt, die andere steht als Möglichkeit daneben.
                cell.Reason = "duplicate";
                if (p.Piece != cell.Piece) cell.Alternatives.Add(p.Piece);
                continue;
            }
            cell.Piece = p.Piece;
            cell.Sure = p.Sure;
            cell.Alternatives.AddRange(p.Alternatives);
            if (!p.Sure) cell.Reason = "unsure";
            else if (Math.Min(Math.Min(u - f, f + 1 - u), Math.Min(v - r, r + 1 - v)) < EdgeMargin) cell.Reason = "edge";
        }
        foreach (var h in seen.Hidden)
        {
            var (u, v) = board.ToBoard(h.X, h.Y);
            if (!(u >= 0 && u < 8 && v >= 0 && v < 8)) continue;
            var cell = cells[(int)v * 8 + (int)u];
            cell.Reason ??= "hidden";
        }
        return cells;
    }

    private static Cell Merge(Cell a, Cell b, int index)
    {
        var first = Prefer(a, b, index) ? a : b;
        var other = ReferenceEquals(first, a) ? b : a;
        var m = new Cell { Piece = first.Piece, Sure = a.Sure && b.Sure, Reason = first.Reason ?? other.Reason };
        if (a.Piece != b.Piece)
        {
            m.Reason = "disagree";
            m.Alternatives.Add(other.Piece);
        }
        m.Alternatives.AddRange(first.Alternatives.Concat(other.Alternatives));
        return m;
    }

    private static bool Prefer(Cell a, Cell b, int index)
    {
        // Etwas gesehen schlägt nichts gesehen: übersehen kommt öfter vor als erfunden, und das Feld ist ohnehin markiert.
        if (a.Piece == '.' || b.Piece == '.') return a.Piece != '.' || b.Piece == '.';
        bool badA = IsBackRankPawn(a.Piece, index), badB = IsBackRankPawn(b.Piece, index);
        if (badA != badB) return badB;
        return a.Sure || !b.Sure;
    }

    private static BoardPhotoResultDto Result(Cell[] cells, int offBoard)
    {
        var result = new BoardPhotoResultDto { Placement = Placement(cells) };
        for (var r = 7; r >= 0; r--)
            for (var f = 0; f < 8; f++)
            {
                var c = cells[r * 8 + f];
                if (c.Reason == null) continue;
                result.Uncertain.Add(new BoardPhotoUncertainDto
                {
                    Square = Name(r * 8 + f), Reason = c.Reason,
                    Alternatives = c.Alternatives.Where(x => x != c.Piece).Distinct().Select(x => x.ToString()).ToList(),
                });
            }
        result.Warnings = Check(cells.Select(c => c.Piece).ToArray(), offBoard);
        return result;
    }

    /// <summary>Was an der Stellung nicht stimmen kann. Nur melden — der Benutzer entscheidet.</summary>
    internal static List<BoardPhotoWarningDto> Check(IReadOnlyList<char> cells, int offBoard)
    {
        var w = new List<BoardPhotoWarningDto>();
        List<string> At(Func<char, int, bool> match) =>
            Enumerable.Range(0, 64).Where(i => match(cells[i], i)).Select(Name).ToList();
        void Add(string code, List<string>? squares = null) => w.Add(new() { Code = code, Squares = squares ?? new() });

        if (cells.All(c => c == '.')) { Add("empty"); return w; }
        foreach (var (king, color) in new[] { ('K', "White"), ('k', "Black") })
        {
            var at = At((c, _) => c == king);
            if (at.Count == 0) Add($"no{color}King");
            else if (at.Count > 1) Add($"many{color}Kings", at);
        }
        var back = At(IsBackRankPawn);
        if (back.Count > 0) Add("pawnOnBackRank", back);
        if (At((c, _) => c == 'P').Count > 8) Add("manyWhitePawns");
        if (At((c, _) => c == 'p').Count > 8) Add("manyBlackPawns");
        if (At((c, _) => char.IsUpper(c)).Count > 16) Add("manyWhitePieces");
        if (At((c, _) => char.IsLower(c)).Count > 16) Add("manyBlackPieces");
        if (offBoard > 0) Add("offBoard");
        return w;
    }

    private static bool IsBackRankPawn(char piece, int index) => (piece is 'P' or 'p') && (index / 8 is 0 or 7);

    private static string Name(int index) => $"{(char)('a' + index % 8)}{index / 8 + 1}";

    private static string Placement(Cell[] cells)
    {
        var sb = new System.Text.StringBuilder();
        for (var r = 7; r >= 0; r--)
        {
            var empty = 0;
            for (var f = 0; f < 8; f++)
            {
                var c = cells[r * 8 + f].Piece;
                if (c == '.') { empty++; continue; }
                if (empty > 0) { sb.Append(empty); empty = 0; }
                sb.Append(c);
            }
            if (empty > 0) sb.Append(empty);
            if (r > 0) sb.Append('/');
        }
        return sb.ToString();
    }
}
