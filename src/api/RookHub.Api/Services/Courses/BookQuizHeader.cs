using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Auswahl-/Felderfrage einer Kurs-Linie (1.176.0, Chessly-Nicht-Eröffnungskurse über RepCheck ≥ 1.83.0). Kommt als PGN-
/// Kopfzeile <c>[RookHubQuiz "&lt;Base64 von UTF-8-JSON&gt;"]</c> und wird geprüft, gekappt und kompakt in
/// <see cref="Models.BookPuzzle.Quiz"/> gespeichert. Zwei Arten:
/// <list type="bullet">
/// <item><c>choice</c> — Frage + Antworten (<c>options[]</c>: <c>text</c>, <c>correct</c>, <c>feedback</c>, <c>shapes</c>,
///   optional <c>move</c> = UCI-Zug der Antwort, den das Brett nach der Wahl zeigt). Chessly SAN_QUIZ/VANILLA_QUIZ.</item>
/// <item><c>squares</c> — Felder auf dem Brett anklicken (<c>squares[]</c> = Lösung, Reihenfolge egal) mit
///   <c>feedbackCorrect</c>/<c>feedbackWrong</c> und je eigenen Markierungen. Chessly SPOTTER_QUIZ.</item>
/// </list>
/// Markierungen (<c>shapes</c>) haben die Form von <see cref="Models.BookPuzzle.MoveShapes"/>: <c>{ o, d?, b }</c>.
/// Gestellt wird die Frage in der Stellung nach dem Vorspiel (<c>StartPly</c>); die Zuglinie bleibt wie gehabt.
/// </summary>
public static partial class BookQuizHeader
{
    /// <summary>Name der PGN-Kopfzeile.</summary>
    public const string Header = "RookHubQuiz";

    public const int MaxBase64Length = 200_000;
    public const int MaxOptions = 12;
    public const int MaxTextLength = 600;
    public const int MaxLongTextLength = 5_000;
    public const int MaxShapes = 40;

    private static readonly HashSet<string> Brushes = new(StringComparer.Ordinal) { "green", "red", "blue", "yellow" };

    [GeneratedRegex("^[a-h][1-8]$")]
    private static partial Regex SquareRegex();
    [GeneratedRegex("^[a-h][1-8][a-h][1-8][qrbn]?$")]
    private static partial Regex UciRegex();

    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public sealed class Shape
    {
        public string? O { get; set; }
        public string? D { get; set; }
        public string? B { get; set; }
    }

    public sealed class Option
    {
        public string? Text { get; set; }
        public bool Correct { get; set; }
        public string? Feedback { get; set; }
        public List<Shape>? Shapes { get; set; }
        public string? Move { get; set; }
    }

    public sealed class Quiz
    {
        public int V { get; set; } = 1;
        public string? Kind { get; set; }
        public string? Question { get; set; }
        public List<Shape>? Shapes { get; set; }
        public List<Option>? Options { get; set; }
        public List<string>? Squares { get; set; }
        public string? FeedbackCorrect { get; set; }
        public string? FeedbackWrong { get; set; }
        public List<Shape>? ShapesCorrect { get; set; }
        public List<Shape>? ShapesWrong { get; set; }
    }

    /// <summary>Kopfzeilen-Wert → geprüftes, kompaktes JSON; <c>null</c> bei fehlendem, kaputtem oder unbrauchbarem Wert
    /// (die Linie bleibt dann eine gewöhnliche Linie).</summary>
    public static string? Parse(string? base64)
    {
        if (string.IsNullOrWhiteSpace(base64) || base64.Length > MaxBase64Length) return null;
        Quiz? q;
        try
        {
            var json = Encoding.UTF8.GetString(Convert.FromBase64String(base64.Trim()));
            q = JsonSerializer.Deserialize<Quiz>(json, Json);
        }
        catch (Exception e) when (e is FormatException or JsonException or ArgumentException) { return null; }
        if (q is null) return null;
        var clean = Normalize(q);
        return clean is null ? null : JsonSerializer.Serialize(clean, Json);
    }

    private static Quiz? Normalize(Quiz q)
    {
        var kind = (q.Kind ?? "").Trim().ToLowerInvariant();
        var outQ = new Quiz { V = 1, Kind = kind, Question = Cut(q.Question, MaxLongTextLength) ?? "", Shapes = Shapes(q.Shapes) };
        if (kind == "choice")
        {
            var options = (q.Options ?? []).Where(o => o is not null && !string.IsNullOrWhiteSpace(o.Text)).Take(MaxOptions)
                .Select(o => new Option
                {
                    Text = Cut(o.Text, MaxTextLength),
                    Correct = o.Correct,
                    Feedback = Cut(o.Feedback, MaxLongTextLength),
                    Shapes = Shapes(o.Shapes),
                    Move = o.Move is { } m && UciRegex().IsMatch(m.Trim().ToLowerInvariant()) ? m.Trim().ToLowerInvariant() : null,
                }).ToList();
            if (options.Count < 2 || !options.Any(o => o.Correct)) return null;
            outQ.Options = options;
            return outQ;
        }
        if (kind == "squares")
        {
            var squares = (q.Squares ?? []).Select(s => (s ?? "").Trim().ToLowerInvariant()).Where(s => SquareRegex().IsMatch(s))
                .Distinct().Take(64).ToList();
            if (squares.Count == 0) return null;
            outQ.Squares = squares;
            outQ.FeedbackCorrect = Cut(q.FeedbackCorrect, MaxLongTextLength);
            outQ.FeedbackWrong = Cut(q.FeedbackWrong, MaxLongTextLength);
            outQ.ShapesCorrect = Shapes(q.ShapesCorrect);
            outQ.ShapesWrong = Shapes(q.ShapesWrong);
            return outQ;
        }
        return null;
    }

    private static string? Cut(string? s, int max)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;
        var t = s.Replace("\r\n", "\n").Replace('\r', '\n').Trim();
        return t.Length <= max ? t : t[..max];
    }

    private static List<Shape>? Shapes(List<Shape>? list)
    {
        if (list is null) return null;
        var outL = new List<Shape>();
        foreach (var s in list)
        {
            if (s is null || outL.Count >= MaxShapes) continue;
            var o = (s.O ?? "").Trim().ToLowerInvariant();
            var d = (s.D ?? "").Trim().ToLowerInvariant();
            var b = (s.B ?? "green").Trim().ToLowerInvariant();
            if (!SquareRegex().IsMatch(o) || !Brushes.Contains(b)) continue;
            outL.Add(new Shape { O = o, D = SquareRegex().IsMatch(d) && d != o ? d : null, B = b });
        }
        return outL.Count == 0 ? null : outL;
    }
}
