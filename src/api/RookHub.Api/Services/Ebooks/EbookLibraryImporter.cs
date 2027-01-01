using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Liest die Bibliothek auf dem Server (<see cref="EbookOptions.LibraryRoot"/>) in die Datenbank ein — die Dateien
/// bleiben, wo sie sind. Gleichnamige Dateien eines Ordners (<c>Buch.pdf</c>, <c>Buch.djvu</c>, <c>Buch.epub</c>)
/// werden EIN Buch mit mehreren Formaten; ein Beiblatt <c>Buch.json</c> (Titel, Autor, Jahr, Schlagworte, Elo — so
/// liegt die Bibliothek des Nutzers vor) liefert die Metadaten, sonst Ordnername („Nachname, Vorname") und Dateiname.
///
/// <para><b>Idempotent:</b> schon bekannte Pfade werden übersprungen; taucht neben einem bekannten Buch ein neues
/// Format auf, wird es dem Buch angehängt. Eingelesene Bücher gehören dem einlesenden Admin und sind zunächst nur
/// für Verwalter sichtbar — die Freigabe setzt man danach in der Übersicht (auch für viele auf einmal).</para>
/// </summary>
public class EbookLibraryImporter
{
    private readonly AppDbContext _db;
    private readonly EbookStorage _storage;
    private readonly ILogger<EbookLibraryImporter> _logger;
    private readonly EbookEpubRelinkQueue? _relink;

    public EbookLibraryImporter(AppDbContext db, EbookStorage storage, ILogger<EbookLibraryImporter> logger, EbookEpubRelinkQueue? relink = null)
    {
        _db = db;
        _storage = storage;
        _logger = logger;
        _relink = relink;
    }

    /// <summary>Ordner, die keine Autoren sind: Eingangskörbe und Sync-Reste.</summary>
    internal static bool IsAuthorFolder(string name) =>
        !name.StartsWith('.') && !name.StartsWith("AAA", StringComparison.Ordinal)
        && !IsAuthorPlaceholder(name);

    /// <summary>„Unknown“ steht in Ordnernamen und Beiblättern für „kein Autor bekannt“.</summary>
    private static bool IsAuthorPlaceholder(string name) => name.Trim().Equals("Unknown", StringComparison.OrdinalIgnoreCase);

    /// <summary>„Nachname, Vorname" → „Vorname Nachname"; alles andere unverändert.</summary>
    internal static string AuthorFromFolder(string folder)
    {
        if (!IsAuthorFolder(folder)) return string.Empty;
        var comma = folder.IndexOf(',');
        if (comma <= 0) return folder.Trim();
        var last = folder[..comma].Trim();
        var first = folder[(comma + 1)..].Trim();
        return first.Length == 0 ? last : $"{first} {last}";
    }

    /// <summary>Sammelordner (z. B. „Gemeinfrei“): darin liegt je Autor ein Unterordner „Vorname Nachname“.</summary>
    internal static readonly HashSet<string> CollectionFolders = new(StringComparer.OrdinalIgnoreCase) { "Gemeinfrei" };

    /// <summary>Autor aus dem Ordnerpfad relativ zur Bibliothek: erstes Segment („Nachname, Vorname“); liegt das Buch in
    /// einem Sammelordner, der Unterordner darunter wörtlich („V. M. N. Portilla“, „Georg Marco, Carl Schlechter“) —
    /// „(Turnierbuch)“ und ähnliche Klammer-Platzhalter sind kein Autor.</summary>
    internal static string AuthorFromSegments(IReadOnlyList<string> segments)
    {
        if (segments.Count == 0 || segments[0] == ".") return string.Empty;
        if (!CollectionFolders.Contains(segments[0])) return AuthorFromFolder(segments[0]);
        if (segments.Count < 2) return string.Empty;
        var sub = segments[1].Trim();
        return sub.StartsWith('(') || !IsAuthorFolder(sub) ? string.Empty : sub;
    }

    /// <summary>Titel (und Jahr) aus einem Dateinamen MIT Endung. Endet der Name auf „[Autor, Jahr]“ (Sammelordner),
    /// wird die Klammer abgetrennt und das Jahr übernommen: „Chess Problems [V. M. N. Portilla, 1890].pdf“ →
    /// („Chess Problems“, 1890).</summary>
    internal static (string Title, int? Year) TitleAndYearFromFileName(string fileName)
    {
        var title = EbookFormats.TitleFromFileName(fileName);
        var m = System.Text.RegularExpressions.Regex.Match(title, @"^(?<t>.+?)\s*\[[^\[\]]*?,\s*(?<y>\d{4})\]$");
        if (!m.Success) return (title, null);
        return (m.Groups["t"].Value.Trim(), int.Parse(m.Groups["y"].Value, System.Globalization.CultureInfo.InvariantCulture));
    }

    /// <summary>Metadaten aus dem Beiblatt — jedes Feld optional, Autor als Liste oder Text.</summary>
    internal sealed record Sidecar(string? Title, string? Author, int? Year, List<string> Tags, int? TargetMinElo);

    internal static Sidecar? ParseSidecar(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return null;
            string? title = root.TryGetProperty("title", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
            string? author = null;
            if (root.TryGetProperty("author", out var a))
            {
                if (a.ValueKind == JsonValueKind.String) author = a.GetString();
                else if (a.ValueKind == JsonValueKind.Array)
                    author = string.Join(", ", a.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!.Trim()).Where(x => x.Length > 0 && !IsAuthorPlaceholder(x)));
                if (author != null && IsAuthorPlaceholder(author)) author = null;
            }
            int? year = root.TryGetProperty("year", out var y) && y.ValueKind == JsonValueKind.Number && y.TryGetInt32(out var yi) ? yi : null;
            var tags = new List<string>();
            if (root.TryGetProperty("tags", out var tg) && tg.ValueKind == JsonValueKind.Array)
                tags.AddRange(tg.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!));
            int? elo = root.TryGetProperty("targetMinElo", out var e) && e.ValueKind == JsonValueKind.Number && e.TryGetInt32(out var ei) ? ei : null;
            return new Sidecar(string.IsNullOrWhiteSpace(title) ? null : title.Trim(), string.IsNullOrWhiteSpace(author) ? null : author.Trim(), year, tags, elo);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public async Task<EbookLibraryImportResultDto> ImportAsync(int adminUserId, CancellationToken ct = default)
    {
        var result = new EbookLibraryImportResultDto { Configured = _storage.LibraryEnabled };
        if (!_storage.LibraryEnabled) return result;
        var root = _storage.LibraryRoot!;

        // Alle zugelassenen Dateien, gruppiert nach Ordner + Name ohne Endung.
        var groups = new Dictionary<string, List<FileInfo>>(StringComparer.Ordinal);
        foreach (var path in EnumerateFiles(root))
        {
            ct.ThrowIfCancellationRequested();
            var format = EbookFormats.FormatOf(path);
            if (format == null) continue;
            result.FilesSeen++;
            var key = Path.Combine(Path.GetDirectoryName(path) ?? string.Empty, Path.GetFileNameWithoutExtension(path));
            if (!groups.TryGetValue(key, out var list)) groups[key] = list = new List<FileInfo>();
            list.Add(new FileInfo(path));
        }

        var known = (await _db.EbookFiles.Where(f => f.Ebook.Source == EbookSource.Library)
                .Select(f => new { f.RelativePath, f.EbookId }).ToListAsync(ct))
            .ToDictionary(x => x.RelativePath, x => x.EbookId, StringComparer.Ordinal);

        var pending = 0;
        // Bekannte Bücher, denen ein echtes EPUB angehängt wurde (1.073.0): ihre schon erkannten PDF-Diagramme danach verknüpfen.
        var epubAdded = new List<int>();
        foreach (var (key, files) in groups.OrderBy(g => g.Key, StringComparer.Ordinal))
        {
            ct.ThrowIfCancellationRequested();
            var relPaths = files.Select(f => (File: f, Rel: _storage.LibraryRelativePath(f.FullName))).Where(x => x.Rel != null).ToList();
            if (relPaths.Count == 0) { result.Unreadable++; continue; }

            var existingId = relPaths.Select(x => known.TryGetValue(x.Rel!, out var id) ? id : (int?)null).FirstOrDefault(id => id != null);
            var newFiles = relPaths.Where(x => !known.ContainsKey(x.Rel!)).ToList();
            if (newFiles.Count == 0) { result.Skipped++; continue; }

            Ebook ebook;
            if (existingId != null)
            {
                ebook = await _db.Ebooks.Include(b => b.Files).FirstAsync(b => b.Id == existingId, ct);
            }
            else
            {
                var sidecar = ReadSidecar(key + ".json");
                var segments = Path.GetRelativePath(root, Path.GetDirectoryName(key) ?? root).Split(Path.DirectorySeparatorChar);
                // d3-rk-reader-titel-ohne-ellipse: der Schlüssel hat KEINE Endung mehr — der Titel kommt aus dem echten
                // Dateinamen (mit Endung), sonst schnitt ein zweites „ohne Endung“ alles ab dem letzten Punkt ab
                // („Chess Problems [V. M. N. Portilla, 1890]“ → „Chess Problems [V. M. N“).
                var (fileTitle, fileYear) = TitleAndYearFromFileName(files[0].Name);
                var year = sidecar?.Year ?? fileYear;
                ebook = new Ebook
                {
                    Title = Clip(sidecar?.Title ?? fileTitle, 300),
                    Author = Clip(sidecar?.Author ?? AuthorFromSegments(segments), 300),
                    Year = year is >= 1400 and <= 2200 ? year : null,
                    Tags = EbookFormats.JoinTags(EbookFormats.NormalizeTags(sidecar?.Tags)),
                    TargetMinElo = sidecar?.TargetMinElo is >= 100 and <= 3500 ? sidecar.TargetMinElo : null,
                    OwnerUserId = adminUserId,
                    Source = EbookSource.Library,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow,
                };
                _db.Ebooks.Add(ebook);
                result.Added++;
            }

            foreach (var (file, rel) in newFiles)
            {
                var format = EbookFormats.FormatOf(file.Name)!;
                if (ebook.Files.Any(f => f.Format == format)) continue;   // zwei Dateien gleichen Formats (Buch.PDF + Buch.pdf) — die erste gewinnt
                ebook.Files.Add(new EbookFile
                {
                    Format = format,
                    RelativePath = rel!,
                    FileName = Clip(file.Name, 300),
                    SizeBytes = SafeLength(file),
                });
                known[rel!] = ebook.Id;
                result.FilesAdded++;
                if (existingId != null && format == "epub") epubAdded.Add(existingId.Value);
            }
            if (EbookFormats.NeedsPdfConversion(ebook.Files) && ebook.ConversionState == EbookConversionState.NotNeeded)
                ebook.ConversionState = EbookConversionState.Pending;
            ebook.CoverState = ebook.CoverState == EbookCoverState.Done ? EbookCoverState.Done
                : ebook.Files.Any(f => EbookFormats.WithCover.Contains(f.Format)) ? EbookCoverState.Pending : EbookCoverState.Unsupported;

            if (++pending >= 100)
            {
                await _db.SaveChangesAsync(ct);
                pending = 0;
            }
        }
        await _db.SaveChangesAsync(ct);
        await RequeueStaleCoversAsync(ct);
        await QueueEpubRelinkAsync(epubAdded, ct);
        _logger.LogInformation("E-Book-Bibliothek eingelesen: {Added} neue Bücher, {FilesAdded} Dateien, {Skipped} schon bekannt, {Seen} Dateien gesehen",
            result.Added, result.FilesAdded, result.Skipped, result.FilesSeen);
        return result;
    }

    /// <summary>Buchdatei neuer als das Titelbild (ersetzt oder beim ersten Mal noch unvollständig, dann war das Bild halb grau):
    /// neu vormerken. Verglichen wird das Datum, nicht die Größe — die stimmt bei einer unvollständigen Datei oft schon.</summary>
    private async Task RequeueStaleCoversAsync(CancellationToken ct)
    {
        if (_storage.Root == null) return;
        var books = await _db.Ebooks.Include(b => b.Files)
            .Where(b => b.Source == EbookSource.Library && b.CoverState == EbookCoverState.Done).ToListAsync(ct);
        var stale = books.Where(CoverIsStale).ToList();
        if (stale.Count == 0) return;
        foreach (var b in stale)
        {
            b.CoverState = EbookCoverState.Pending;
            b.UpdatedAt = DateTime.UtcNow;   // steht in der Bildadresse, sonst zeigt der Browser das alte Bild weiter
        }
        await _db.SaveChangesAsync(ct);
        _logger.LogInformation("E-Book-Bibliothek: {Count} Titelbilder älter als ihre Buchdatei, neu vorgemerkt", stale.Count);
    }

    private bool CoverIsStale(Ebook book)
    {
        if (EbookCoverRenderer.PickSource(book.Files) is not { } source || !_storage.CoverExists(book.Id)) return false;
        try
        {
            var input = _storage.ResolveFile(book, source);
            return File.Exists(input) && File.GetLastWriteTimeUtc(input) > File.GetLastWriteTimeUtc(_storage.CoverPath(book.Id));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException or Exceptions.DomainValidationException)
        {
            return false;
        }
    }

    /// <summary>EPUB an ein Buch gehängt, dessen Diagramme schon aus dem PDF erkannt sind: die Erkennung läuft dafür nicht neu
    /// (sie verknüpft PDF und EPUB nur, wenn beide schon beim Erkennen da sind) — darum die Nachverknüpfung einreihen
    /// (<see cref="EbookEpubRelinker"/>). Bücher, deren Erkennung noch aussteht, verknüpft die Erkennung selbst.</summary>
    private async Task QueueEpubRelinkAsync(List<int> ebookIds, CancellationToken ct)
    {
        if (_relink == null || ebookIds.Count == 0) return;
        var ids = ebookIds.Distinct().ToList();
        var due = await EbookEpubRelinker.AffectedIds(_db).Where(id => ids.Contains(id)).ToListAsync(ct);
        if (due.Count == 0) return;
        _relink.EnqueueAuto(due);
        _logger.LogInformation("E-Book-Bibliothek: {Count} Bücher mit neuem EPUB zur Diagramm-Verknüpfung eingereiht ({Ids})",
            due.Count, string.Join(",", due));
    }

    private static IEnumerable<string> EnumerateFiles(string root)
    {
        var stack = new Stack<string>();
        stack.Push(root);
        while (stack.Count > 0)
        {
            var dir = stack.Pop();
            IEnumerable<string> subDirs, files;
            try
            {
                subDirs = Directory.EnumerateDirectories(dir);
                files = Directory.EnumerateFiles(dir);
            }
            catch (Exception ex) when (ex is UnauthorizedAccessException or IOException)
            {
                continue;
            }
            foreach (var sub in subDirs)
                if (!Path.GetFileName(sub).StartsWith('.')) stack.Push(sub);
            foreach (var f in files) yield return f;
        }
    }

    private static Sidecar? ReadSidecar(string path)
    {
        try
        {
            return File.Exists(path) ? ParseSidecar(File.ReadAllText(path)) : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private static long SafeLength(FileInfo f)
    {
        try { return f.Length; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return 0; }
    }

    private static string Clip(string s, int max) => s.Length <= max ? s : s[..max];
}
