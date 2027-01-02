using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace RookHub.Api.Models;

public class Repertoire
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser User { get; set; } = null!;

    [Required, MaxLength(200)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(1000)]
    public string? Description { get; set; }

    public bool IsPublic { get; set; }

    /// <summary>Kategorie (z. B. Eroeffnung) — Default <see cref="RepertoireKind.None"/>.</summary>
    public RepertoireKind Kind { get; set; } = RepertoireKind.None;

    /// <summary>
    /// Soll dieses Repertoire von der Browser-Extension/dem Userscript genutzt werden
    /// (Listing + Abweichungsanalyse im Analysemodus)? Default true (bestehendes Verhalten);
    /// per Bearbeiten-Dialog abwaehlbar.
    /// </summary>
    public bool UseForExtension { get; set; } = true;

    /// <summary>Bietet die Spielervorbereitung seine Linien gegen einen Gegner an? Bis Issue #1 galt dafür <see cref="UseForExtension"/>.</summary>
    public bool UseForPreparation { get; set; } = true;

    /// <summary>Zum Wiederholen vorgemerkt: die Übersicht zeigt die Zahl fälliger Linien. Aus = keine Zahl; der Lernstand bleibt, und
    /// trainieren lässt es sich trotzdem.</summary>
    public bool UseForReview { get; set; } = true;

    /// <summary>
    /// „Eigene Änderungen sperren“: der Nutzer kann keine Dateien von Hand hochladen oder löschen (409
    /// <c>own_edits_locked</c>); Kurs-Aktualisierungen laufen weiter. Umschalten ändert <see cref="UpdatedAt"/> nicht.
    /// </summary>
    public bool OwnEditsLocked { get; set; }

    /// <summary>„Ergänzungen erlauben“, nur bei <see cref="OwnEditsLocked"/>: eigene Züge gehen weiter in die eigene Datei
    /// (<see cref="RepertoireFile.IsOwnLines"/>), alle anderen Dateien bleiben geschützt.</summary>
    public bool OwnLinesAllowed { get; set; }

    /// <summary>Empfänger einer Freigabe bekommen die eigene Datei NICHT mit (<see cref="Services.Repertoires.RepertoireAccess.OwnLinesHidden"/>).</summary>
    public bool OwnLinesPrivate { get; set; }

    /// <summary>Gesperrt, und zwar auch für eigene Züge.</summary>
    [System.ComponentModel.DataAnnotations.Schema.NotMapped]
    public bool OwnLinesLocked => OwnEditsLocked && !OwnLinesAllowed;

    /// <summary>
    /// Für welche Trainingsfarben eigene Züge in dieses Repertoire geschrieben werden. Je Nutzer und Farbe höchstens eines
    /// (<see cref="Services.Repertoires.RepertoireWriteTargetService"/>); Umschalten ändert <see cref="UpdatedAt"/> nicht.
    /// </summary>
    public RepertoireWriteTarget WriteTarget { get; set; }

    /// <summary>
    /// Trainingsfarbe, vom Besitzer festgelegt (<c>w</c>/<c>b</c>); <c>null</c> = automatisch je Kapitel. Gilt für alle Leser,
    /// schlägt die erkannte Farbe und weicht einer eigenen Festlegung je Kapitel
    /// (<see cref="Services.Repertoires.RepertoireChapterColors"/>). Umschalten ändert <see cref="UpdatedAt"/> nicht.
    /// </summary>
    [MaxLength(1)]
    public string? Color { get; set; }

    /// <summary>
    /// Version der Import-Pipeline (<see cref="Services.ImportPipeline"/>), mit der der Inhalt
    /// dieses Repertoires zuletzt aufbereitet wurde. <c>&lt; CurrentVersion</c> ⇒ „veraltet".
    /// Default 0 = Altbestand. (Repertoires speichern ihr Roh-PGN selbst in
    /// <see cref="RepertoireFile.PgnContent"/> und werten live aus — es gibt keine abgeleiteten Daten
    /// zu erneuern. Ein veraltetes Chessable-Repertoire mit <c>[ChessableOid]</c> bekommt beim
    /// „Aktualisieren" die Zugtexte seiner Linien aus dem Linien-Cache, siehe
    /// <see cref="Services.StaleContentRule.ActionForRepertoire"/>.)
    /// </summary>
    public int ImportVersion { get; set; }

    /// <summary>
    /// Optionale Chessable-Kurs-ID (numerisch als String, z. B. "12345"), die dieses Repertoire
    /// mit einem Chessable-Kurs verknüpft. Ermöglicht der Browser-Extension, beim Training auf
    /// chessable.com automatisch den richtigen <see cref="Kind"/> (Opening/Endgame/…) zu ermitteln.
    /// </summary>
    [MaxLength(32)]
    public string? ChessableCourseId { get; set; }

    /// <summary>Optionaler Override der 9-Stufen-SR-Intervalle NUR für dieses Repertoire — JSON-Array
    /// mit 9 `{ value, unit }`-Einträgen. Null = globale Nutzer-Defaults verwenden.</summary>
    public string? SrIntervalsJson { get; set; }

    /// <summary>
    /// Wann der „Aktualisieren"-Lauf dieses veraltete Chessable-Repertoire zuletzt aus dem Linien-Cache erneuern
    /// wollte und dabei NICHTS übernehmen konnte, ohne dass es ein vorübergehender Grund war — keine Kurs-Id, keine
    /// einzige Linie im Cache, keine Linie übernehmbar (<c>RepertoireCacheRebuild.RebuildAsync</c>).
    /// Gilt, solange es nicht jünger ist als <see cref="UpdatedAt"/>
    /// (<see cref="Services.StaleContentRule.ActionForRepertoire"/>): dann zählt der Status das Repertoire nicht mehr
    /// als aktualisierbar, sondern als „braucht Re-Import" — sonst verspricht das Banner bei jedem Aufruf ein
    /// Aktualisieren, das der Lauf jedes Mal überspringt (gemeldet 2026-10-06: 5 Repertoires auf Prod). Gegenstück zu
    /// <see cref="Book.CacheMissAt"/>. Ein neuer Import setzt <see cref="UpdatedAt"/> und hebt die Markierung auf;
    /// der Lauf versucht markierte Repertoires trotzdem weiter.
    /// </summary>
    public DateTime? CacheMissAt { get; set; }

    /// <summary>
    /// Gegner eines „Prep: …"-Trainings-Repertoires (Wunsch 2026-11-07) als JSON
    /// (<see cref="DTOs.Repertoires.RepertoireOpponentDto"/>: Schlüssel <c>prep:&lt;Id&gt;</c>/<c>league:&lt;FIDE&gt;</c>, Anzeigename,
    /// meine Farbe, Filter). Gesetzt von <c>POST …/training-repertoire</c> (auch beim Ersetzen); damit zeigt der Trainer Gegner-Zeile
    /// und Reihenfolge, egal von wo er geöffnet wird. <c>null</c> = kein Gegner (alle anderen und ältere „Prep: …").
    /// </summary>
    [MaxLength(1000)]
    public string? OpponentJson { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public ICollection<RepertoireFile> Files { get; set; } = new List<RepertoireFile>();
}

/// <summary>Schreibziel als Bitmaske der Farben (<see cref="Repertoire.WriteTarget"/>). Die JSON-Werte spiegelt das Frontend.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<RepertoireWriteTarget>))]
public enum RepertoireWriteTarget
{
    [JsonStringEnumMemberName("none")] None = 0,
    [JsonStringEnumMemberName("w")] White = 1,
    [JsonStringEnumMemberName("b")] Black = 2,
    [JsonStringEnumMemberName("both")] Both = White | Black,
}
