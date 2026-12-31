using System.Text.RegularExpressions;

namespace RookHub.Api.Services.Repertoires;

/// <summary>Was der Nutzer an einen eigenen Zug schreibt.</summary>
/// <param name="Sign">Eines der sechs Zugzeichen („!“ … „?!“) oder <c>null</c>.</param>
/// <param name="Evaluation">„=“, „∞“, „⩲“, „⩱“, „±“, „∓“, „+−“, „−+“ oder <c>null</c>.</param>
/// <param name="Comment">Bereinigt (<see cref="OwnLineNotes.Clean"/>) oder <c>null</c>.</param>
public sealed record MoveNote(string? Sign, string? Evaluation, string? Comment)
{
    public static readonly MoveNote Empty = new(null, null, null);
}

/// <summary>
/// Zeichen und Kommentare der eigenen Datei lesen und schreiben, die einzige Stelle dafür. Die Form ist fest: nach dem Zug erst das Zugzeichen und
/// die Bewertung als NAG (<c>$1 $16</c>), dann höchstens ein Kommentar. Alle Leser des Repertoires überspringen das, der Linien-Schlüssel ändert sich nicht.
/// Schlüssel ist jeweils der Halbzug, ab 0.
/// </summary>
public static partial class OwnLineNotes
{
    public const int MaxCommentLength = 2000;

    /// <summary>Kopfzeile einer Notiz an einem Kurszug: eine Partie, die nur Zeichen und Kommentare trägt. Als Info-Linie
    /// (<see cref="RepertoireChapterColors.IsInfo"/>) fragt sie niemand ab, und in den Stellungsindex kommt sie nicht. Steht immer am Ende der eigenen Datei.</summary>
    public const string NoteTag = "RookHubNote";

    public static bool IsNoteLine(string game) => game.Contains($"[{NoteTag} \"", StringComparison.Ordinal);

    [GeneratedRegex(@"\{(?<c>[^}]*)\}|\$(?<n>\d{1,9})|(?<t>[^\s{}]+)|(?<x>[{}])", RegexOptions.NonBacktracking)]
    private static partial Regex Token();

    [GeneratedRegex(@"^\d+\.+")]
    private static partial Regex Number();

    /// <summary>Ist die Eingabe eines, das hier geschrieben werden kann?</summary>
    public static bool IsKnown(string? sign, string? evaluation) =>
        (sign == null || MoveSignNags.Signs.ContainsKey(sign)) && (evaluation == null || MoveSignNags.Evaluations.ContainsKey(evaluation));

    /// <summary>Freitext für einen Kommentar: eine Zeile, ohne eckige und geschweifte Klammern (<c>[Event </c> trennte die Partie,
    /// <c>[%…]</c> wäre ein Befehl, <c>}</c> beendete ihn). <c>null</c> = nichts übrig.</summary>
    public static string? Clean(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var text = PgnWriter.CleanComment(new string(value.Select(c => c switch
        {
            '[' or '{' => '(',
            ']' or '}' => ')',
            _ => char.IsControl(c) ? ' ' : c,
        }).ToArray()));
        if (text.Length > MaxCommentLength)
            text = text[..(char.IsHighSurrogate(text[MaxCommentLength - 1]) ? MaxCommentLength - 1 : MaxCommentLength)].TrimEnd();
        return text.Length == 0 ? null : text;
    }

    /// <summary>Der Zugtext einer Linie mit ihren Notizen.</summary>
    public static string MoveText(IReadOnlyList<string> sans, IReadOnlyDictionary<int, MoveNote> notes) =>
        PgnWriter.MoveText(
            sans.Select((san, ply) => notes.TryGetValue(ply, out var n) ? san + Nag(MoveSignNags.Signs, n.Sign) + Nag(MoveSignNags.Evaluations, n.Evaluation) : san).ToList(),
            comments: notes.Where(n => n.Value.Comment != null).ToDictionary(n => n.Key, n => n.Value.Comment!));

    private static string Nag(Dictionary<string, int> nags, string? value) => value == null ? "" : $" ${nags[value]}";

    /// <summary>Die Züge, wie sie dastehen, und ihre Notizen. Was diese Klasse nie schreibt, fällt weg.</summary>
    public static (List<string> Moves, Dictionary<int, MoveNote> Notes) Read(string moveText)
    {
        var moves = new List<string>();
        var notes = new Dictionary<int, MoveNote>();
        void Add(Func<MoveNote, MoveNote> change)
        {
            var at = moves.Count - 1;
            if (at < 0) return;
            var note = change(notes.GetValueOrDefault(at, MoveNote.Empty));
            if (note != MoveNote.Empty) notes[at] = note;
        }

        foreach (Match m in Token().Matches(moveText))
        {
            if (m.Groups["c"].Success) Add(n => n with { Comment = n.Comment ?? Clean(m.Groups["c"].Value) });
            else if (m.Groups["n"].Success)
            {
                var nag = int.Parse(m.Groups["n"].Value);
                Add(n => n with { Sign = n.Sign ?? MoveSignNags.ValueOf(MoveSignNags.Signs, nag), Evaluation = n.Evaluation ?? MoveSignNags.ValueOf(MoveSignNags.Evaluations, nag) });
            }
            else if (Number().Replace(m.Value, "") is var token && PgnMoveTree.IsMoveToken(token)) moves.Add(token);
        }
        return (moves, notes);
    }

    /// <summary>Kopfzeilen einer Partie und ihr Zugtext.</summary>
    public static (string Headers, string MoveText) Split(string game)
    {
        var lines = game.Split('\n');
        var headers = lines.TakeWhile(l => l.Trim() is var t && (t.Length == 0 || (t.StartsWith('[') && t.EndsWith(']')))).Count();
        return (string.Join('\n', lines.Take(headers)).Trim(), string.Join('\n', lines.Skip(headers)).Trim());
    }

    /// <summary>Kann dieser Server den Text so geschrieben haben? Dann übersteht er auch das nächste Speichern und Entfernen.
    /// Kopfzeilen sind frei, damit ein Undo auch nach einer Änderung ihrer Form gilt.</summary>
    public static bool IsOwnForm(string pgn) =>
        PgnMoveTree.EventHeaderSplit.Split(pgn).Where(game => !string.IsNullOrWhiteSpace(game)).All(game =>
        {
            var text = Split(game).MoveText;
            var (moves, notes) = Read(text);
            return moves.All(san => san.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '=' or '+' or '#'))
                   && text == MoveText(moves, notes);
        });
}
