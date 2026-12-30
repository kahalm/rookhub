using System.Diagnostics;
using System.Globalization;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Zwischenordner der Seitenbilder und das Aufräumen nach einem harten Ende: ein geordneter Lauf löscht seine Dateien selbst,
/// ein abgeschossener Prozess lässt sie liegen — im Temp-Ordner des Containers wie neben den Lesefassungen und Titelbildern.
/// </summary>
public static class EbookTempFiles
{
    /// <summary>Neuer Ordner <c>rh-&lt;Zweck&gt;-&lt;Prozessnummer&gt;-…</c> im Temp-Ordner.</summary>
    public static string CreateDirectory(string purpose)
    {
        var dir = Path.Combine(Path.GetTempPath(),
            string.Create(CultureInfo.InvariantCulture, $"rh-{purpose}-{Environment.ProcessId}-{Guid.NewGuid():N}"));
        Directory.CreateDirectory(dir);
        return dir;
    }

    /// <summary>Beim Start: Reste aus der Zeit vor <paramref name="before"/> (Prozessstart) löschen. Ordner eines anderen, noch
    /// laufenden Prozesses bleiben. Antwort = Zahl der gelöschten Ordner und Dateien; Fehler halten den Start nicht auf.</summary>
    public static int CleanUp(string? uploadRoot, DateTime before, ILogger logger)
    {
        var deleted = 0;
        foreach (var pattern in new[] { "rh-scan-*", "rh-page-*" })
            Each(Path.GetTempPath(), pattern, p => !RunsElsewhere(Path.GetFileName(p)));
        if (uploadRoot != null)
        {
            Each(Path.Combine(uploadRoot, "converted"), "*.part*", _ => true);
            foreach (var pattern in new[] { "*.cover.tmp", "*.cover.head.pdf*", "*.cover.p?.jpg" })
                Each(Path.Combine(uploadRoot, "covers"), pattern, _ => true);
        }
        if (deleted > 0) logger.LogInformation("E-Books: {Count} Zwischendateien eines früheren Laufs gelöscht", deleted);
        return deleted;

        void Each(string folder, string pattern, Func<string, bool> mayDelete)
        {
            try
            {
                if (!Directory.Exists(folder)) return;
                foreach (var path in Directory.GetFileSystemEntries(folder, pattern))
                {
                    if (File.GetLastWriteTimeUtc(path) >= before || !mayDelete(path)) continue;
                    if (Directory.Exists(path)) Directory.Delete(path, recursive: true); else File.Delete(path);
                    deleted++;
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                logger.LogWarning(ex, "E-Books: Zwischendateien {Pattern} nicht gelöscht", pattern);
            }
        }
    }

    /// <summary>Zwischendateien löschen, die ein Werkzeug NEBEN seiner Ausgabe anlegt: <c>ddjvu</c> schreibt erst
    /// <c>&lt;Ausgabe&gt;.XXXXXX</c> und räumt sie nicht weg, wenn es beendet wird.</summary>
    public static void DeleteBeside(string output)
    {
        try
        {
            // MatchType.Simple: sonst träfe „name.*“ auch die Ausgabe „name“ selbst.
            foreach (var f in Directory.GetFiles(Path.GetDirectoryName(output)!, Path.GetFileName(output) + ".*", new EnumerationOptions { MatchType = MatchType.Simple }))
                File.Delete(f);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* beim nächsten Start */ }
    }

    /// <summary>Gehört der Ordner einem anderen Prozess, der noch läuft?</summary>
    private static bool RunsElsewhere(string name)
    {
        var parts = name.Split('-');
        if (parts.Length != 4 || !int.TryParse(parts[2], NumberStyles.None, CultureInfo.InvariantCulture, out var pid) || pid == Environment.ProcessId) return false;
        try
        {
            using var p = Process.GetProcessById(pid);
            return true;
        }
        catch (ArgumentException) { return false; }
    }
}
