namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Konfiguration des Video-Archivs (Abschnitt <c>UserVideos</c>, ENV <c>UserVideos__Root</c> usw.).
/// <para><see cref="Root"/> leer → <c>&lt;Ebooks:Root&gt;/user-videos</c> (das E-Book-Volume ist auf Dev und Prod schon
/// beschreibbar auf der Medienplatte eingehängt); ist auch das leer, antworten alle Endpunkte 503
/// <c>videos_not_configured</c>.</para>
/// </summary>
public class UserVideoOptions
{
    public const string Section = "UserVideos";

    /// <summary>Beschreibbarer Ordner für fertige Videos (<c>&lt;userId&gt;/…</c>) und offene Uploads (<c>uploads/…</c>).</summary>
    public string? Root { get; set; }

    /// <summary>Größte Spur (Video bzw. Ton) eines Uploads; die fertige mp4 ist etwa so groß wie beide zusammen.</summary>
    public long MaxTrackBytes { get; set; } = 4L * 1024 * 1024 * 1024;

    /// <summary>So viel muss auf dem Datenträger frei bleiben; darunter werden keine Stücke mehr angenommen.</summary>
    public long MinFreeBytes { get; set; } = 20L * 1024 * 1024 * 1024;

    /// <summary>Offene (nicht abgeschlossene) Uploads werden nach so vielen Tagen ohne neues Stück verworfen.</summary>
    public int UploadTtlDays { get; set; } = 7;

    /// <summary>Pfad zu ffmpeg/ffprobe (im API-Image über apt installiert).</summary>
    public string FfmpegPath { get; set; } = "ffmpeg";
    public string FfprobePath { get; set; } = "ffprobe";
}

/// <summary>Feste Grenzen des Upload-Protokolls (RepCheck hält dieselben Werte).</summary>
public static class UserVideoLimits
{
    /// <summary>Ein Stück einer Spur: höchstens 8 MiB je PUT.</summary>
    public const int MaxChunkBytes = 8 * 1024 * 1024;

    /// <summary>Kestrel-Grenze der Stück-Anfrage (etwas Luft über dem Stück).</summary>
    public const long ChunkRequestLimit = MaxChunkBytes + 64 * 1024;

    /// <summary>Eine Untertitel-Datei (VTT).</summary>
    public const int MaxSubtitleBytes = 2 * 1024 * 1024;

    public const int MaxSubtitleTracks = 5;
    public const int MaxMarkers = 2000;
    public const int MaxKnownIds = 500;

    /// <summary>Video-Liste eines Kurses (1.190.0): Kapitel, Videos und Größe der Anfrage.</summary>
    public const int MaxListChapters = 1000;
    public const int MaxListItems = 2000;
    public const long ListRequestLimit = 4 * 1024 * 1024;

    /// <summary>Erlaubte Abweichung der gemessenen von der erwarteten Länge: max(3 s, 2 %).</summary>
    public static bool DurationMatches(double measured, double? expected)
    {
        if (measured <= 0) return false;
        if (expected is not > 0) return measured > 1;
        return Math.Abs(measured - expected.Value) <= Math.Max(3.0, 0.02 * expected.Value);
    }
}

/// <summary>Bekannte Quellseiten.</summary>
public static class UserVideoSources
{
    public const string Chessly = "chessly";
    public const string Chessable = "chessable";
    public static readonly IReadOnlyList<string> All = [Chessly, Chessable];

    public static string? Normalize(string? source)
    {
        var s = source?.Trim().ToLowerInvariant();
        return s != null && All.Contains(s) ? s : null;
    }
}
