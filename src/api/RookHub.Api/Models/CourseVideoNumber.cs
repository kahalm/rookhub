namespace RookHub.Api.Models;

/// <summary>
/// Gemeinsame Ablage der Vimeo-Kennungen eines Kurses (1.196.0), eine Zeile je Quelle + Kurs + Kapitel + Lektion. Der Anbieter gibt
/// Konten ohne Videozugang die Kennung einer kurzen Vorschau, Konten mit Zugang eine andere (volles Video); beide stehen hier getrennt.
/// <para><b>Nur interne Ablage.</b> Ohne Kontobezug und ohne Endpunkt: eine volle Kennung darf nie an ein Konto gehen, das sie nicht
/// selbst vom Anbieter bekommen hat (nicht in Antworten, Teilen-Links, Exporten, Logs). Gelesen und geschrieben nur über
/// <c>Services/UserVideos/CourseVideoNumberStore</c>, Einordnung in <c>CourseVideoNumberRules</c>.</para>
/// </summary>
public class CourseVideoNumber
{
    public int Id { get; set; }

    public string Source { get; set; } = string.Empty;
    public string CourseId { get; set; } = string.Empty;
    public string ChapterId { get; set; } = string.Empty;

    /// <summary>Leer (nie NULL) = Video hängt am Kapitel. NULL würde den eindeutigen Schlüssel aushebeln.</summary>
    public string LessonId { get; set; } = string.Empty;

    public string? PreviewVimeoId { get; set; }
    public double? PreviewDurationSec { get; set; }

    public string? FullVimeoId { get; set; }
    public double? FullDurationSec { get; set; }

    /// <summary>
    /// Alle gemeldeten Kennungen mit gezählten Belegen, ohne Kontobezug: <c>[{id,facts:{…}}]</c>. Was in keiner der beiden Spalten
    /// steht, ist noch ungeklärt.
    /// </summary>
    public string CandidatesJson { get; set; } = "[]";

    /// <summary>Concurrency-Token: gleichzeitige Meldungen dürfen einander keine Belege überschreiben.</summary>
    public int Version { get; set; }

    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

/// <summary>
/// Was die Video-Liste EINES Kontos schon zu <see cref="CourseVideoNumber"/> beigetragen hat (1.196.0) — damit jedes Konto je Kennung
/// nur einmal zählt. Der Kontobezug steht nur hier (über die private Liste) und geht mit ihr.
/// </summary>
public class UserCourseVideoReport
{
    public int UserCourseVideoListId { get; set; }
    public UserCourseVideoList? List { get; set; }

    /// <summary><c>{ stelle: { kennung: [beleg, …] } }</c></summary>
    public string MarksJson { get; set; } = "{}";

    public int Version { get; set; }
}
