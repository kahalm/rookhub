using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Chess;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Der Inhalt einer Kurs-Linie zwischen <see cref="BookPuzzle"/> und dem Linien-Editor: lesen, prüfen, schreiben. Rein, ohne Datenbank.
/// Geschrieben wird, was ein PGN-Import derselben Linie ergäbe (Texte einzeilig, ohne geschweifte Klammern und Marken); so bleiben Löser,
/// Export und erneuter Import gleich.
/// </summary>
public static partial class CourseLineContent
{
    public const int MaxShapesPerMove = 60;
    public const int MaxAltMovesPerMove = 20;
    private static readonly string[] Brushes = ["green", "red", "blue", "yellow"];

    [GeneratedRegex("^[a-h][1-8]$")]
    private static partial Regex SquareRx();
    [GeneratedRegex(@"\[%\w+[^\]]*\]", RegexOptions.NonBacktracking)]
    private static partial Regex MarkerRx();

    public static string[] MovesOf(BookPuzzle p) => (p.Moves ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries);

    public static T Read<T>(BookPuzzle p, T into) where T : CourseLineContentDto
    {
        var moves = MovesOf(p);
        into.Title = p.Title;
        into.Chapter = ChapterOrder.NormalizeChapter(p.Chapter);
        into.Fen = p.Fen;
        into.Moves = moves.ToList();
        into.StartPly = p.StartPly;
        into.IsInfoOnly = p.IsInfoOnly;
        into.Comments = InRange(Json<string>(p.MoveComments), moves.Length, -1);
        // Altbestand und Linien ohne Züge führen den Text nur in Comment.
        if (into.Comments.Count == 0 && !string.IsNullOrWhiteSpace(p.Comment)) into.Comments[-1] = p.Comment;
        into.Shapes = InRange(Json<List<CourseLineShapeDto>>(p.MoveShapes), moves.Length, -1);
        into.AltMoves = InRange(Json<List<string>>(p.AltMoves), moves.Length, 0);
        return into;
    }

    /// <summary>Kennung des Inhalts für „inzwischen geändert“.</summary>
    public static string VersionOf(BookPuzzle p)
    {
        var parts = new[]
        {
            p.Title, p.Chapter, p.Fen, p.Moves, p.StartPly.ToString(), p.IsInfoOnly ? "1" : "0", p.Comment, p.MoveComments, p.MoveShapes, p.AltMoves,
        };
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\u001f', parts))))[..24];
    }

    /// <summary>Prüft <paramref name="dto"/> und schreibt es in <paramref name="p"/>. Gibt zurück, ob sich die Aufgabe geändert hat
    /// (Stellung, Züge, Trainingsstart, Art).</summary>
    public static bool Apply(CourseLineContentDto dto, BookPuzzle p)
    {
        var moves = dto.Moves.Select(m => (m ?? "").Trim().ToLowerInvariant()).ToList();
        if (moves.Count > PgnImportService.MaxMainlinePlies) throw Invalid("This line is too long.");
        var fen = dto.Fen.Trim();
        var sameLine = p.Id != 0 && fen == p.Fen && moves.SequenceEqual(MovesOf(p));
        var alts = dto.AltMoves.Where(a => a.Value is { Count: > 0 }).ToDictionary(a => a.Key,
            a => a.Value.Select(m => (m ?? "").Trim().ToLowerInvariant()).Distinct().ToList());
        // Unveränderte Züge nicht neu prüfen: Kurslinien stehen auch auf Diagrammen, die keine legale Stellung sind.
        if (!sameLine) fen = FenListParser.NormalizeFen(fen) ?? throw Invalid("This position is not valid.");
        var sameAlts = sameLine && JsonOf(alts) == JsonOf(InRange(Json<List<string>>(p.AltMoves), moves.Count, 0));
        if (!sameAlts) CheckMoves(fen, moves, alts);

        var info = dto.IsInfoOnly || moves.Count == 0;
        var start = info ? -1 : dto.StartPly;
        if (start < -1 || start > moves.Count - 2 && !info) throw Invalid("There must be a move to solve after the training start.");

        var comments = Clean(dto.Comments, moves.Count);
        var shapes = CheckShapes(dto.Shapes, moves.Count);
        var changed = p.Fen != fen || string.Join(' ', MovesOf(p)) != string.Join(' ', moves) || p.StartPly != start || p.IsInfoOnly != info;

        p.Title = Text(dto.Title, 300);
        p.Chapter = Text(ChapterOrder.NormalizeChapter(dto.Chapter), 200);
        p.Fen = fen;
        p.Moves = string.Join(' ', moves);
        p.StartPly = start;
        p.IsInfoOnly = info;
        // Comment steht VOR dem Lösen auf der Kachel und im Löser: nur die Einleitung, nie ein Zugkommentar.
        p.Comment = comments.GetValueOrDefault(-1);
        p.MoveComments = JsonOf(comments);
        p.MoveShapes = JsonOf(shapes);
        p.AltMoves = JsonOf(alts);
        return changed;
    }

    private static void CheckMoves(string fen, List<string> moves, Dictionary<int, List<string>> alts)
    {
        ChessBoard board;
        try { board = ChessBoard.LoadFromFen(fen); }
        catch (Exception) { throw Invalid("This position is not valid."); }
        foreach (var key in alts.Keys)
            if (key < 0 || key >= moves.Count) throw Invalid("An alternative move does not belong to any move of the line.");
        for (var i = 0; i < moves.Count; i++)
        {
            Move[] legal;
            try { legal = board.Moves(generateSan: false); }
            catch (Exception) { throw Invalid($"Move {i + 1} is not legal."); }
            var byUci = legal.GroupBy(PgnParser.ToUci).ToDictionary(g => g.Key, g => g.First());
            if (!byUci.TryGetValue(moves[i], out var move)) throw Invalid($"Move {i + 1} is not legal.");
            if (alts.TryGetValue(i, out var list))
            {
                list.Remove(moves[i]);
                if (list.Count > MaxAltMovesPerMove) throw Invalid("Too many alternative moves.");
                if (list.Any(a => !byUci.ContainsKey(a))) throw Invalid($"An alternative to move {i + 1} is not legal.");
                if (list.Count == 0) alts.Remove(i);
            }
            board.Move(move);
        }
    }

    private static Dictionary<int, List<CourseLineShapeDto>> CheckShapes(Dictionary<int, List<CourseLineShapeDto>> shapes, int moves)
    {
        var result = new Dictionary<int, List<CourseLineShapeDto>>();
        foreach (var (ply, list) in shapes)
        {
            if (list is not { Count: > 0 } || ply < -1 || ply >= moves) continue;
            if (list.Count > MaxShapesPerMove) throw Invalid("Too many arrows on one position.");
            if (list.Any(s => !SquareRx().IsMatch(s.O ?? "") || s.D is not null && !SquareRx().IsMatch(s.D) || !Brushes.Contains(s.B)))
                throw Invalid("An arrow or square is not valid.");
            result[ply] = list.Select(s => s.D == s.O ? s with { D = null } : s).Distinct().ToList();
        }
        return result;
    }

    private static Dictionary<int, string> Clean(Dictionary<int, string> comments, int moves)
    {
        var result = new Dictionary<int, string>();
        foreach (var (ply, text) in comments)
            if (ply >= -1 && ply < moves && Text(text, PgnParser.MaxCommentLength) is { } clean) result[ply] = clean;
        return result;
    }

    private static string? Text(string? value, int max)
    {
        var text = PgnWriter.CleanComment(MarkerRx().Replace((value ?? "").Replace('{', '('), " "));
        return text.Length == 0 ? null : PgnParser.Truncate(text, max);
    }

    internal static Dictionary<int, T> Json<T>(string? json) where T : class
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try { return JsonSerializer.Deserialize<Dictionary<int, T>>(json) ?? []; }
        catch (JsonException) { return []; }
    }

    private static string? JsonOf<T>(Dictionary<int, T> map) => map.Count == 0 ? null
        : JsonSerializer.Serialize(map.OrderBy(x => x.Key).ToDictionary(x => x.Key, x => x.Value));

    private static Dictionary<int, T> InRange<T>(Dictionary<int, T> map, int moves, int from)
        => map.Where(x => x.Key >= from && x.Key < moves && x.Value is not null).ToDictionary(x => x.Key, x => x.Value);

    private static DomainValidationException Invalid(string message) => new(message) { Code = ApiErrorCodes.CourseLineInvalid };
}
