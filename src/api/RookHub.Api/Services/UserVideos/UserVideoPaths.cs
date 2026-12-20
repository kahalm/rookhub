using Microsoft.Extensions.Options;
using RookHub.Api.Exceptions;
using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Die Ordner des Video-Archivs an EINER Stelle: gemeinsame Dateien unter <c>&lt;root&gt;/files/&lt;quelle&gt;/</c> (Altbestand
/// <c>&lt;root&gt;/&lt;userId&gt;/</c>), offene Uploads unter
/// <c>&lt;root&gt;/uploads/&lt;userId&gt;/&lt;uploadId&gt;/</c>. Ids kommen nur geprüft hierher (Ziffern bzw. 32 Hex-Zeichen),
/// so kann kein Pfad aus dem Ordner herausführen.
/// </summary>
public class UserVideoPaths
{
    private readonly UserVideoOptions _options;
    private readonly string? _ebooksRoot;

    public UserVideoPaths(IOptions<UserVideoOptions> options, IOptions<EbookOptions> ebooks)
    {
        _options = options.Value;
        _ebooksRoot = ebooks.Value.Root;
    }

    public UserVideoOptions Options => _options;

    /// <summary>Wurzel oder <c>null</c> (nicht eingerichtet).</summary>
    public string? Root =>
        !string.IsNullOrWhiteSpace(_options.Root) ? _options.Root
        : !string.IsNullOrWhiteSpace(_ebooksRoot) ? Path.Combine(_ebooksRoot!, "user-videos")
        : null;

    public string RequireRoot() => Root ?? throw new VideosNotConfiguredException();

    public static bool IsUploadId(string? id) =>
        id is { Length: 32 } && id.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    public string UploadDir(int userId, string uploadId)
    {
        if (!IsUploadId(uploadId)) throw new NotFoundException("Upload nicht gefunden.");
        return Path.Combine(UserUploadsDir(userId), uploadId);
    }

    public string UserUploadsDir(int userId) =>
        Path.Combine(RequireRoot(), "uploads", userId.ToString(System.Globalization.CultureInfo.InvariantCulture));

    /// <summary>Unterordner der gemeinsamen Dateien (1.181.0): <c>&lt;root&gt;/files/&lt;quelle&gt;/</c>.</summary>
    public const string SharedFolder = "files";

    public string SharedDir(string source) =>
        Path.Combine(RequireRoot(), SharedFolder, UserVideoSources.Normalize(source) ?? throw new NotFoundException("Unbekannte Quelle."));

    /// <summary>Altbestand (vor 1.181.0): <c>&lt;root&gt;/&lt;userId&gt;/</c>.</summary>
    public string UserVideoDir(int userId) =>
        Path.Combine(RequireRoot(), userId.ToString(System.Globalization.CultureInfo.InvariantCulture));

    /// <summary>Absoluter Pfad einer gespeicherten Datei (<see cref="Models.UserVideo.FileName"/>) oder <c>null</c>.</summary>
    public string? Resolve(string? relative)
    {
        var root = Root;
        if (root == null || string.IsNullOrWhiteSpace(relative)) return null;
        var full = Path.GetFullPath(Path.Combine(root, relative));
        var rootFull = Path.GetFullPath(root) + Path.DirectorySeparatorChar;
        return full.StartsWith(rootFull, StringComparison.Ordinal) ? full : null;
    }
}

/// <summary>Kein Speicherort konfiguriert → 503 (der Controller fängt sie über den Filter der Controller).</summary>
public sealed class VideosNotConfiguredException : InvalidOperationException
{
    public VideosNotConfiguredException() : base("Das Video-Archiv ist auf diesem Server nicht eingerichtet.") { }
}
