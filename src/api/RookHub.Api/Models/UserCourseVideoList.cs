namespace RookHub.Api.Models;

/// <summary>
/// Video-Liste eines Kurses je Konto bzw. Gastprofil (1.190.0): welche Vimeo-Videos der Kurs beim Anbieter hat (Kennung, Titel,
/// Kapitel, Lektion, Reihenfolge, Abschnitte). RepCheck füllt sie nebenbei beim „Kurs holen“, damit „Ganzer Kurs“ die Videos
/// später ohne erneutes Durchlaufen des Kurses einreihen kann.
/// <para><b>Nur für das eigene Konto.</b> Die Vimeo-Kennung erfährt man beim Anbieter nur mit eigenem Kurszugang; die Liste geht
/// deshalb nie an andere Nutzer, nicht in Teilen-Links, Kursseiten, PGN-Exporte oder Logs. Gelesen und geschrieben wird sie
/// ausschließlich über <c>Services/UserVideos/UserCourseVideoListService</c>. Gesicherte Videos (<see cref="UserVideo"/>)
/// und Abspielstände hängen nicht an ihr.</para>
/// </summary>
public class UserCourseVideoList
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary>Quelle und Kurs-Kennung wie bei <see cref="UserVideo"/>.</summary>
    public string Source { get; set; } = string.Empty;
    public string CourseId { get; set; } = string.Empty;
    public string? CourseTitle { get; set; }

    /// <summary>Alle Kapitel des Kurses in Reihenfolge: <c>[{chapterId,chapterTitle,chapterNo,seen}]</c>.</summary>
    public string ChaptersJson { get; set; } = "[]";

    /// <summary>Videos in Kursreihenfolge, Felder wie beim Upload; ohne <c>vimeoId</c> = Video bekannt, Kennung noch nicht.</summary>
    public string ItemsJson { get; set; } = "[]";

    /// <summary>Zahl verschiedener Vimeo-Kennungen in <see cref="ItemsJson"/>.</summary>
    public int VideoCount { get; set; }

    /// <summary>Alle Kapitel gesehen und jede Kennung bekannt.</summary>
    public bool Complete { get; set; }

    public DateTime UpdatedAt { get; set; }
}
