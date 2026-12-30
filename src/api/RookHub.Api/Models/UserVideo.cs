namespace RookHub.Api.Models;

/// <summary>
/// Ein privates Lernvideo eines Kontos (Video-Archiv, 1.178.0): RepCheck lädt das Video einer gekauften Kurs-Lektion
/// (chessly.com, Chessable) im Browser des Nutzers und schickt die Spuren an RookHub; der Server muxt sie zu einer mp4.
/// Sehen und abspielen darf es das verknüpfte Konto und, wer dessen Kurs bzw. Repertoire dazu geteilt bekommen hat
/// (<c>UserVideoAccess</c>) — keine Teilen-Links, kein Admin-Zugriff, nicht öffentlich.
/// <para>Seit 1.181.0 ist das die VERKNÜPFUNG eines Kontos mit der gemeinsamen Datei (<see cref="VideoFile"/>): Datei,
/// Länge, Größe, Untertitel und Transkript stehen dort, die Kurs-/Lektionsangaben und Sprungmarken je Konto hier.
/// Identität je Konto: <see cref="Source"/> + <see cref="VimeoId"/> (eindeutiger Index).</para>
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

    /// <summary>Die gemeinsame Datei (Datei, Länge, Untertitel, Transkript).</summary>
    public int VideoFileId { get; set; }
    public VideoFile? File { get; set; }

    /// <summary>Optionale Sprungmarken als JSON <c>[{id,title,startSec,endSec}]</c> (Chessable: Varianten im Kapitelvideo).</summary>
    public string? MarkersJson { get; set; }

    public DateTime CreatedAt { get; set; }
}
