namespace RookHub.Api.Models;

/// <summary>
/// Die EINE physische Datei eines Kursvideos (Video-Archiv geteilt, 1.181.0): je Quelle + Vimeo-Kennung (+ Spur/Qualität:
/// eine weitere Datei nur, wenn der Spur-Anfang nicht passt) liegt das Video nur einmal auf der Platte; Nutzer bekommen eine
/// Verknüpfung (<see cref="UserVideo"/>) mit eigenen Kurs-/Lektionsangaben. Die Datei geht erst, wenn keine Verknüpfung
/// mehr auf sie zeigt (<see cref="Services.UserVideos.UserVideoFileStore"/> bzw. der Aufräumlauf).
/// <para>Wer die Datei hochgeladen hat, steht bewusst NIRGENDS: ein zweiter Nutzer bekommt sie nur mit eigenem
/// Zugriffsnachweis (SHA-256 des ersten Teils der Spur + Länge), nie mit Angaben über andere Konten.</para>
/// </summary>
public class VideoFile
{
    public int Id { get; set; }

    /// <summary><c>chessly</c> oder <c>chessable</c> (<c>UserVideoSources.All</c>).</summary>
    public string Source { get; set; } = string.Empty;

    /// <summary>Vimeo-Kennung (nur Ziffern).</summary>
    public string VimeoId { get; set; } = string.Empty;

    /// <summary>Relativ zu <c>UserVideos:Root</c>: neu <c>files/&lt;quelle&gt;/&lt;guid&gt;.mp4</c>, übernommene <c>&lt;userId&gt;/&lt;guid&gt;.mp4</c>.</summary>
    public string FileName { get; set; } = string.Empty;

    /// <summary>Gemessene Länge der fertigen Datei (ffprobe) in Sekunden.</summary>
    public double DurationSec { get; set; }
    public int? Height { get; set; }
    public long SizeBytes { get; set; }

    /// <summary>Sprachen der Untertitel, Komma-Liste; die erste ist die Hauptspur (Transkript). Gilt für alle Verknüpften.</summary>
    public string? SubtitleLangs { get; set; }

    /// <summary>Klartext der Hauptspur (aus dem VTT, ohne Zeitmarken).</summary>
    public string? Transcript { get; set; }

    /// <summary>
    /// Länge des Spur-Anfangs, der als <c>&lt;stamm&gt;.head</c> neben der Datei liegt (die ersten Bytes der hochgeladenen,
    /// noch nicht gemuxten Video-Spur, höchstens 16 MiB). Daraus rechnet der Server den Nachweis eines zweiten Kontos
    /// nach (SHA-256 der ersten <c>firstSegmentBytes</c> Bytes). <c>null</c> = kein Anfang gespeichert.
    /// </summary>
    public long? HeadBytes { get; set; }

    /// <summary>
    /// Fester Nachweis statt Spur-Anfang (Import-Werkzeug, nur Admin): SHA-256 (hex, klein) der ersten
    /// <see cref="ProofBytes"/> Bytes der Vimeo-Spur. Ohne <see cref="HeadBytes"/> und ohne diesen Wert ist die Datei nicht
    /// teilbar (Altbestand).
    /// </summary>
    public string? ProofSha256 { get; set; }
    public long? ProofBytes { get; set; }

    public DateTime CreatedAt { get; set; }
}
