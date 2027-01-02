using System.Security.Cryptography;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using RookHub.Api.DTOs.Engines;

namespace RookHub.Api.Services.Engines.AnalysisRooms;

/// <summary>Ein Kommentar an einem Knoten (Phase 2, 1.084.0): Autor (Teilnehmer-Kennung, bei Konto zusätzlich die Konto-Id),
/// Name zum Zeitpunkt des Schreibens, Zeit.</summary>
public sealed class RoomComment
{
    public string Id { get; set; } = string.Empty;
    /// <summary>Weg des Knotens (<see cref="RoomTree.Key"/>, „“ = Ausgangsstellung).</summary>
    public string Path { get; set; } = string.Empty;
    public string Text { get; set; } = string.Empty;
    public string By { get; set; } = string.Empty;
    /// <summary>Konto des Autors (nie nach außen): dasselbe Konto darf auch von einem anderen Gerät ändern.</summary>
    public int? Uid { get; set; }
    public string Name { get; set; } = string.Empty;
    public DateTime At { get; set; }
    public DateTime? Edited { get; set; }
    /// <summary>Stand schon beim Eröffnen da (aus dem Baum des Bretts).</summary>
    public bool? Seed { get; set; }
}

/// <summary>Die Formen EINES Teilnehmers an EINEM Knoten (Pfeile und Kreise, wie chessground sie zeichnet).</summary>
public sealed class RoomShapeSet
{
    public string Path { get; set; } = string.Empty;
    public string By { get; set; } = string.Empty;
    public List<RoomShapeDto> S { get; set; } = [];
}

/// <summary>
/// Anmerkungen eines Analyseraums außerhalb des Zugbaums (Phase 2): Kommentare mit Autor und Zeit, gezeichnete Formen je
/// Teilnehmer und Knoten und die feste Farbe jedes Teilnehmers. Spalte <c>AnalysisRooms.NotesJson</c>. Warum nicht im Baum:
/// dessen Kommentarfeld (<c>C</c>) ist EIN Text ohne Autor und Zeit — genutzt wird es nur beim Export (Kommentare werden dort
/// zusammengefasst). Das Zug-Symbol steht dagegen im Baum (<c>G</c>), es gehört dem Knoten, nicht einer Person.
/// Knoten heißen über ihren Weg (UCI): Hochstufen ändert ihn nicht, Löschen räumt mit <see cref="Prune"/> ab.
/// </summary>
public sealed partial class RoomNotes
{
    /// <summary>Kommentarlänge. Kürzer als im Analyse-Verlauf: in einem Raum schreiben auch Gäste, bis zu <see cref="MaxComments"/> Stück.</summary>
    public const int MaxCommentLength = 500;
    public const int MaxCommentsPerNode = 50;
    public const int MaxComments = 2000;
    /// <summary>Formen je Teilnehmer und Knoten.</summary>
    public const int MaxShapesPerSet = 32;
    public const int MaxShapeSets = 3000;
    /// <summary>So viele Farben hat die Palette des Browsers; Teilnehmer bekommen sie der Reihe nach.</summary>
    public const int Palette = 8;
    /// <summary>So viele Beteiligte (Farbe und Token) speichert ein Raum höchstens — nur Leute mit Bearbeitungsrecht, Zuschauer
    /// stehen nur im Speicher (<see cref="AnalysisRoomHub"/>). Ist die Liste voll, macht <see cref="FreeSeat"/> Platz.</summary>
    public const int MaxColors = 500;
    /// <summary>Erlaubte Zug-Symbole (wie Kalkulations-Modus und Analysebrett).</summary>
    public static readonly IReadOnlySet<string> Glyphs = new HashSet<string>(StringComparer.Ordinal) { "!", "?", "!!", "??", "!?", "?!" };

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,   // nur Ablage: Umlaute bleiben zwei Bytes statt sechs
    };

    public List<RoomComment> Comments { get; set; } = [];
    public List<RoomShapeSet> Shapes { get; set; } = [];
    public Dictionary<string, int> Colors { get; set; } = new(StringComparer.Ordinal);
    /// <summary>Phase 3 (1.085.0): SHA-256 (hex) des geheimen Teilnehmer-Tokens je öffentlicher Kennung — wer eine Kennung zuerst
    /// mit einem Token benutzt, dem gehört sie in diesem Raum (nie nach außen, nicht im Vollstand).</summary>
    public Dictionary<string, string> Secrets { get; set; } = new(StringComparer.Ordinal);

    [GeneratedRegex(@"\A[a-h][1-8]\z", RegexOptions.CultureInvariant)]
    private static partial Regex SquareRegex();

    public static RoomNotes Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new RoomNotes();
        try
        {
            var notes = JsonSerializer.Deserialize<RoomNotes>(json, Json) ?? new RoomNotes();
            notes.Colors = new Dictionary<string, int>(notes.Colors ?? [], StringComparer.Ordinal);
            notes.Secrets = new Dictionary<string, string>(notes.Secrets ?? [], StringComparer.Ordinal);
            notes.Comments ??= [];
            notes.Shapes ??= [];
            return notes;
        }
        catch (JsonException) { return new RoomNotes(); }
    }

    public string Serialize() => JsonSerializer.Serialize(this, Json);

    /// <summary>Bytes, die Farben und Hashes der Teilnehmer in der Ablage belegen (<c>"kennung":3,</c> bzw.
    /// <c>"kennung":"hash",</c>) — sie zählen gegen <see cref="AnalysisRoomLimits.ParticipantReserveBytes"/>, nicht gegen den
    /// Platz für Züge und Kommentare.</summary>
    [JsonIgnore]
    public int ParticipantBytes => Colors.Sum(c => c.Key.Length + 4 + (c.Value < 10 ? 1 : c.Value < 100 ? 2 : 3)) + Secrets.Sum(s => s.Key.Length + s.Value.Length + 6);

    /// <summary>Feste Farbe eines Teilnehmers (Index in die Palette); neue bekommen <paramref name="shown"/> (die Farbe, unter der
    /// sie im Raum schon zu sehen sind), sonst die nächste. <c>Changed</c> = neu vergeben.</summary>
    public (int Color, bool Changed) ColorOf(string pid, int? shown = null)
    {
        if (Colors.TryGetValue(pid, out var c)) return (c, false);
        var color = shown ?? NextColor([]);
        if (Colors.Count >= MaxColors) return (color, false);
        Colors[pid] = color;
        return (color, true);
    }

    /// <summary>Die erste Farbe, die gerade am seltensten vergeben ist (bei acht Leuten jede einmal, danach von vorn);
    /// <paramref name="others"/> = Farben der Zuschauer, die nur im Speicher stehen.</summary>
    public int NextColor(IEnumerable<int> others)
    {
        var used = new int[Palette];
        foreach (var v in Colors.Values.Concat(others)) if (v >= 0 && v < Palette) used[v]++;
        var color = 0;
        for (var i = 1; i < Palette; i++) if (used[i] < used[color]) color = i;
        return color;
    }

    /// <summary>
    /// Platz für einen weiteren Beteiligten: ist die Liste voll, gehen Kennungen ohne Beitrag (kein Kommentar, keine Formen), die
    /// <paramref name="keep"/> nicht hält (Leiter, gerade anwesend). <c>false</c> = alle haben beigetragen.
    /// </summary>
    public bool FreeSeat(Func<string, bool> keep)
    {
        if (Secrets.Count < MaxColors && Colors.Count < MaxColors) return true;
        var contributed = Comments.Select(c => c.By).Concat(Shapes.Select(s => s.By)).ToHashSet(StringComparer.Ordinal);
        foreach (var pid in Secrets.Keys.Union(Colors.Keys, StringComparer.Ordinal).ToList())
        {
            if (Secrets.Count < MaxColors && Colors.Count < MaxColors) break;
            if (contributed.Contains(pid) || keep(pid)) continue;
            Secrets.Remove(pid);
            Colors.Remove(pid);
        }
        return Secrets.Count < MaxColors && Colors.Count < MaxColors;
    }

    public enum ClaimResult { Ok, Claimed, Mismatch, Missing, Full }

    /// <summary>
    /// Teilnehmer-Token prüfen (Phase 3): gehört die Kennung schon einem Token, muss es dasselbe sein; sonst bekommt sie dieses
    /// (<c>Claimed</c> = neu, speichern). Ohne gültiges Token <c>Missing</c> — die öffentliche Kennung allein reicht nicht mehr.
    /// </summary>
    public ClaimResult Claim(string pid, string? secret)
    {
        if (!AnalysisRoomService.IsParticipantSecret(secret)) return ClaimResult.Missing;
        var hash = AnalysisRoomService.Hash(secret!);
        if (Secrets.TryGetValue(pid, out var known))
            return CryptographicOperations.FixedTimeEquals(System.Text.Encoding.ASCII.GetBytes(known), System.Text.Encoding.ASCII.GetBytes(hash))
                ? ClaimResult.Ok : ClaimResult.Mismatch;
        if (Secrets.Count >= MaxColors) return ClaimResult.Full;
        Secrets[pid] = hash;
        return ClaimResult.Claimed;
    }

    /// <summary>Kommentartext säubern: Zeilenumbrüche/Tabs zu Leerzeichen, andere Steuerzeichen weg, getrimmt. Leer = null.</summary>
    public static string? CleanText(string? text)
    {
        if (text is null) return null;
        var chars = text.Select(ch => ch is '\r' or '\n' or '\t' ? ' ' : ch).Where(ch => !char.IsControl(ch)).ToArray();
        var s = Regex.Replace(new string(chars), " {2,}", " ").Trim();
        return s.Length == 0 ? null : s;
    }

    public static string NewId() => RandomNumberGenerator.GetString("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", 10);

    public RoomComment? Comment(string? id) => id is null ? null : Comments.Find(c => c.Id == id);

    public int CommentsAt(string path) => Comments.Count(c => c.Path == path);

    /// <summary>Formen prüfen: Felder a1–h8, Pfeil mit Ziel ≠ Start, Kreis ohne Ziel; doppelte fallen weg. <c>null</c> = ungültig.</summary>
    public static List<RoomShapeDto>? CleanShapes(IEnumerable<RoomShapeDto>? shapes)
    {
        var list = new List<RoomShapeDto>();
        foreach (var s in shapes ?? [])
        {
            if (s is null || !IsSquare(s.O)) return null;
            var d = string.IsNullOrEmpty(s.D) || s.D == s.O ? null : s.D;
            if (d is not null && !IsSquare(d)) return null;
            if (list.Any(x => x.O == s.O && x.D == d)) continue;
            if (list.Count >= MaxShapesPerSet) return null;   // gleich aufhören: der Vergleich oben läuft über die ganze Liste
            list.Add(new RoomShapeDto { O = s.O, D = d });
        }
        return list;
    }

    private static bool IsSquare(string? s) => s is not null && SquareRegex().IsMatch(s);

    /// <summary>Formen eines Teilnehmers an einem Knoten ersetzen (leer = löschen). <c>false</c>, wenn der Raum voll ist.</summary>
    public bool SetShapes(string path, string by, List<RoomShapeDto> shapes)
    {
        var i = Shapes.FindIndex(s => s.Path == path && s.By == by);
        if (shapes.Count == 0)
        {
            if (i >= 0) Shapes.RemoveAt(i);
            return true;
        }
        if (i >= 0) { Shapes[i].S = shapes; return true; }
        if (Shapes.Count >= MaxShapeSets) return false;
        Shapes.Add(new RoomShapeSet { Path = path, By = by, S = shapes });
        return true;
    }

    /// <summary>Alle Formen an einem Knoten löschen (Leiter/Besitzer).</summary>
    public int ClearShapes(string path) => Shapes.RemoveAll(s => s.Path == path);

    private static bool Under(string key, string top) =>
        key == top || (key.Length > top.Length && key.StartsWith(top, StringComparison.Ordinal) && key[top.Length] == ' ');

    /// <summary>Kommentare und Formen des gelöschten Teilbaums (Knoten <paramref name="top"/> und alles dahinter) entfernen.</summary>
    public void Prune(string top)
    {
        Comments.RemoveAll(c => Under(c.Path, top));
        Shapes.RemoveAll(s => Under(s.Path, top));
    }

    public RoomNotesDto ToDto() => new(
        [.. Comments.Select(ToDto)],
        [.. Shapes.Select(s => new RoomShapeSetDto(RoomTree.ParseKey(s.Path), s.By, ColorFor(s.By), s.S))],
        new Dictionary<string, int>(Colors, StringComparer.Ordinal));

    public int ColorFor(string pid) =>
        Colors.TryGetValue(pid, out var c) ? c : Math.Abs(StringComparer.Ordinal.GetHashCode(pid)) % Palette;

    public static RoomCommentDto ToDto(RoomComment c) =>
        new(c.Id, RoomTree.ParseKey(c.Path), c.Text, c.By, c.Name, c.At, c.Edited, c.Seed == true);
}
