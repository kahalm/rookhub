namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Versuchszähler je Buch für den eigenen Diagramm-Worker (R3-009), die Umwandlung in eine Lesefassung, das Titelbild und die Übersetzung:
/// bringt ein Buch den Prozess hart zum Absturz (OOM-Kill mitten in der Arbeit), stünde es nach dem Neustart wieder an und
/// der Dienst nähme es endlos wieder. Darum legt der Dienst VOR der Arbeit eine Marke an
/// (<c>&lt;Upload-Wurzel&gt;/&lt;Arbeit&gt;/&lt;id&gt;</c>, Inhalt = Zahl der begonnenen Versuche) und löscht sie nach jedem geordneten Ende (Erfolg, Fehler, Abbruch beim Herunterfahren) — nur ein
/// harter Absturz lässt sie stehen. Ab dem <see cref="MaxAttempts"/>. abgebrochenen Versuch gilt das Buch als
/// <c>Failed</c>. Eine Datei statt einer Spalte, weil der Zähler nur Abstürze überdauern muss; ohne Upload-Wurzel zählt
/// nichts.
/// </summary>
public sealed class EbookDiagramAttempts
{
    /// <summary>So viele Versuche, die ohne geordnetes Ende abbrachen, bekommt ein Buch.</summary>
    public const int MaxAttempts = 3;

    private readonly string? _dir;

    /// <summary>Ordner der Marken je Arbeit.</summary>
    /// <remarks><see cref="DiagramFailures"/> zählt anders: geordnet GESCHEITERTE Erkennungen, die wiederholt werden
    /// (<see cref="EbookDiagramResults.FailedAsync"/>); gelöscht nach Erfolg oder dem letzten Versuch.</remarks>
    public const string DiagramFailures = "diagram-failures", Diagrams = "diagram-attempts", Conversion = "conversion-attempts", Cover = "cover-attempts",
        Translation = "translation-attempts";

    public EbookDiagramAttempts(string? uploadRoot, string work = Diagrams) => _dir = uploadRoot == null ? null : Path.Combine(uploadRoot, work);

    private string? FileOf(int ebookId) => _dir == null ? null : Path.Combine(_dir, ebookId.ToString(System.Globalization.CultureInfo.InvariantCulture));

    /// <summary>Wie viele frühere Versuche ohne geordnetes Ende das Buch hatte (0 = keiner).</summary>
    public int Interrupted(int ebookId)
    {
        var f = FileOf(ebookId);
        try { return f != null && File.Exists(f) && int.TryParse(File.ReadAllText(f).Trim(), out var n) ? n : 0; }
        catch (IOException) { return 0; }
    }

    /// <summary>Einen Versuch beginnen: Marke mit Zählerstand schreiben. Gibt <c>false</c> zurück, wenn das Buch schon
    /// <see cref="MaxAttempts"/> abgebrochene Versuche hatte (dann nicht erkennen, sondern als Fehler abschließen).</summary>
    public bool TryBegin(int ebookId)
    {
        var n = Interrupted(ebookId);
        if (n >= MaxAttempts) return false;
        Write(ebookId, n + 1);
        return true;
    }

    private void Write(int ebookId, int count)
    {
        var f = FileOf(ebookId);
        if (f == null) return;
        try
        {
            Directory.CreateDirectory(_dir!);
            File.WriteAllText(f, count.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }
        catch (IOException) { /* ohne Marke wie bisher */ }
        catch (UnauthorizedAccessException) { /* ohne Marke wie bisher */ }
    }

    /// <summary>Der laufende Versuch kommt voran: frühere Abbrüche zählen nicht mehr. Für lange Läufe, die ein Neustart des
    /// Dienstes oft unterbricht, ohne dass das Buch daran schuld ist.</summary>
    public void Progress(int ebookId)
    {
        if (Interrupted(ebookId) > 1) Write(ebookId, 1);
    }

    /// <summary>Geordnetes Ende (Erfolg, Fehler, Abbruch): Marke löschen.</summary>
    public void End(int ebookId)
    {
        var f = FileOf(ebookId);
        if (f == null) return;
        try { File.Delete(f); }
        catch (IOException) { /* egal */ }
        catch (UnauthorizedAccessException) { /* egal */ }
    }
}
