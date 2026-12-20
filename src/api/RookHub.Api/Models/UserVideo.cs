namespace RookHub.Api.Models;

/// <summary>
/// Ein privates Lernvideo eines Kontos (Video-Archiv, 1.178.0): RepCheck lädt das Video einer gekauften Kurs-Lektion
/// (chessly.com, Chessable) im Browser des Nutzers und schickt die Spuren an RookHub; der Server muxt sie zu einer mp4.
/// Sehen und abspielen darf es NUR das hochladende Konto — keine Teilen-Links, kein Admin-Zugriff, nicht öffentlich.
/// <para>Identität je Konto: <see cref="Source"/> + <see cref="VimeoId"/> (eindeutiger Index). Die Datei liegt unter
/// <c>UserVideos:Root</c> als <see cref="FileName"/> (relativ, <c>&lt;userId&gt;/&lt;guid&gt;.mp4</c>), Untertitel daneben.</para>
/// </summary>
public class UserVideo
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary><c>chessly</c> oder <c>chessable</c> (<c>UserVideoSources.All</c>).</summary>
    public string Source { get; set; } = string.Empty;

    /// <summary>Vimeo-Kennung (nur Ziffern).</summary>
    public string VimeoId { get; set; } = string.Empty;

    public string Title { get; set; } = string.Empty;

    /// <summary>Kurs auf der Quellseite (chessly: Kurs-UUID, Chessable: bid).</summary>
    public string? CourseId { get; set; }
    public string? CourseTitle { get; set; }
    public string? ChapterId { get; set; }
    public string? ChapterTitle { get; set; }
    public int? ChapterNo { get; set; }
    public string? LessonId { get; set; }
    public string? LessonTitle { get; set; }
    public int? LessonNo { get; set; }

    /// <summary>Gemessene Länge der fertigen Datei (ffprobe) in Sekunden.</summary>
    public double DurationSec { get; set; }
    public int? Height { get; set; }
    public long SizeBytes { get; set; }

    /// <summary>Relativ zu <c>UserVideos:Root</c>.</summary>
    public string FileName { get; set; } = string.Empty;

    /// <summary>Sprachen der mitgeschickten Untertitel, Komma-Liste; die erste ist die Hauptspur (Transkript).</summary>
    public string? SubtitleLangs { get; set; }

    /// <summary>Klartext der Hauptspur (aus dem VTT, ohne Zeitmarken) für die Anzeige neben dem Video.</summary>
    public string? Transcript { get; set; }

    /// <summary>Optionale Sprungmarken als JSON <c>[{id,title,startSec,endSec}]</c> (Chessable: Varianten im Kapitelvideo).</summary>
    public string? MarkersJson { get; set; }

    public DateTime CreatedAt { get; set; }
}
