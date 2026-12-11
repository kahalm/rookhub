using System.ComponentModel.DataAnnotations;
using RookHub.Api.Models;

namespace RookHub.Api.DTOs.Courses;

/// <summary>Ein Aufgabenblatt in der Übersicht (ohne Stellungen).</summary>
public class WorksheetSummaryDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public bool IsClipboard { get; set; }
    public int PerPage { get; set; }
    /// <summary>Brett-Thema; <c>null</c> = Standard (Schwarzweiß).</summary>
    public string? BoardTheme { get; set; }
    /// <summary>Besitzer-Notiz (nicht auf dem Blatt).</summary>
    public string? Description { get; set; }
    public int ItemCount { get; set; }
    /// <summary>Themen des Blatts (Filter der Übersicht); leer = keine.</summary>
    public List<string> Themes { get; set; } = new();
    /// <summary>Token des öffentlichen Links (<c>/w/{token}</c>); <c>null</c> = nicht geteilt.</summary>
    public string? ShareToken { get; set; }
    /// <summary>Darstellung „Alle Stellungen: Weiß am Zug“ (Schwarz-am-Zug-Stellungen farbgespiegelt).</summary>
    public bool AllWhiteToMove { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    /// <summary>Gehört das Blatt dem Anfragenden? <c>false</c> = mit ihm zum Mitbearbeiten geteilt (1.144.0).</summary>
    public bool IsOwner { get; set; } = true;
    /// <summary>Besitzer (Anzeigename, sonst Benutzername) — nur bei geteilten Blättern gesetzt.</summary>
    public string? OwnerName { get; set; }
    /// <summary>Anzahl der Mitbearbeiter.</summary>
    public int CollaboratorCount { get; set; }
    /// <summary>Änderungsstand; zurückschicken als <c>baseVersion</c>, damit nichts still überschrieben wird.</summary>
    public int Version { get; set; }
}

/// <summary>Ein Aufgabenblatt mit seinen Stellungen (Bearbeiten + Drucken).</summary>
public class WorksheetDto : WorksheetSummaryDto
{
    public List<WorksheetItemDto> Items { get; set; } = new();
}

/// <summary>Eine Aufgabe des Blatts.</summary>
public class WorksheetItemDto
{
    public int Id { get; set; }
    public int SortOrder { get; set; }
    public string Fen { get; set; } = string.Empty;
    public string Orientation { get; set; } = "white";
    public string Heading { get; set; } = string.Empty;
    public string Text { get; set; } = string.Empty;
    /// <summary>Lösung ab dieser Stellung (UCI-Halbzüge); leer = keine bekannt.</summary>
    public string SolutionMoves { get; set; } = string.Empty;
    /// <summary>Themen des Quell-Puzzles (leerzeichengetrennt) — Vorschlagsquelle für die Blatt-Themen.</summary>
    public string SourceThemes { get; set; } = string.Empty;
    public string Source { get; set; } = nameof(WorksheetItemSource.Manual);
    public int? SourceId { get; set; }
    public int? BookId { get; set; }
    /// <summary>Aus einer Info-Linie des Kurses (Erklärdiagramm, keine Frage).</summary>
    public bool IsInfoLine { get; set; }
    /// <summary>Ausgeschaltet: nicht im Druck, nicht auf der geteilten Seite.</summary>
    public bool IsDisabled { get; set; }
}

/// <summary>Eine zu ergänzende Stellung (Stellung wird ausgeschrieben, nicht verlinkt).</summary>
public class NewWorksheetItemDto
{
    [Required, MaxLength(120)]
    public string Fen { get; set; } = string.Empty;
    public string Orientation { get; set; } = "white";
    [MaxLength(200)]
    public string? Heading { get; set; }
    [MaxLength(2000)]
    public string? Text { get; set; }
    /// <summary>Lösung ab dieser Stellung als UCI-Halbzüge (mit Gegnerzügen); leer = keine.</summary>
    [MaxLength(1000)]
    public string? SolutionMoves { get; set; }
    /// <summary>Themen des Quell-Puzzles (leerzeichengetrennt) — nur als Vorschlagsquelle.</summary>
    [MaxLength(200)]
    public string? SourceThemes { get; set; }
    public WorksheetItemSource Source { get; set; } = WorksheetItemSource.Manual;
    public int? SourceId { get; set; }
    public int? BookId { get; set; }
    /// <summary>Info-Linie des Kurses — landet ausgeschaltet auf dem Blatt.</summary>
    public bool IsInfoLine { get; set; }
}

/// <summary>„An Aufgabenblatt senden" — Ziel <c>null</c>/<c>0</c> ist die Zwischenablage.</summary>
public class AddWorksheetItemsDto
{
    public int? WorksheetId { get; set; }
    public List<NewWorksheetItemDto> Items { get; set; } = new();
}

/// <summary>Antwort des Sendens: wohin es ging und wie viel ankam (für die Snackbar).</summary>
public class AddWorksheetItemsResultDto
{
    public int WorksheetId { get; set; }
    public string Name { get; set; } = string.Empty;
    public bool IsClipboard { get; set; }
    /// <summary>Tatsächlich hinzugefügte Stellungen (Duplikate/unbrauchbare FENs fallen weg).</summary>
    public int Added { get; set; }
    /// <summary>Übersprungen, weil schon auf dem Blatt (gleiche Stellung + Ausrichtung).</summary>
    public int Skipped { get; set; }
    /// <summary>Gesamtzahl der Stellungen auf dem Blatt nach dem Senden.</summary>
    public int Total { get; set; }
    /// <summary>Das Blatt ist voll (Obergrenze erreicht) — der Rest kam NICHT an.</summary>
    public bool Full { get; set; }
    /// <summary>Stand des Blatts nach dem Senden.</summary>
    public int Version { get; set; }
}

/// <summary>Blatt anlegen bzw. die Zwischenablage unter einem Namen sichern.</summary>
public class CreateWorksheetDto
{
    [Required, MaxLength(120)]
    public string Name { get; set; } = string.Empty;
    public int? PerPage { get; set; }
    /// <summary>Besitzer-Notiz, z. B. die Herkunft („Aus Kurs …, Kapitel …“); nur beim Anlegen.</summary>
    [MaxLength(2000)]
    public string? Description { get; set; }
}

/// <summary>Umbenennen / Dichte ändern (beides optional).</summary>
public class UpdateWorksheetDto
{
    [MaxLength(120)]
    public string? Name { get; set; }
    public int? PerPage { get; set; }
    /// <summary>Themen des Blatts; <c>null</c> lässt sie unberührt, leere Liste löscht sie.</summary>
    public List<string>? Themes { get; set; }
    /// <summary>Brett-Thema; unbekannte Werte werden ignoriert.</summary>
    [MaxLength(16)]
    public string? BoardTheme { get; set; }
    /// <summary>Besitzer-Notiz; leerer Text löscht sie, <c>null</c> lässt sie unberührt.</summary>
    [MaxLength(2000)]
    public string? Description { get; set; }
    /// <summary>Alle Info-Linien des Blatts ein- (<c>true</c>) bzw. ausschalten; <c>null</c> = unberührt.</summary>
    public bool? InfoLinesEnabled { get; set; }
    /// <summary>„Alle Stellungen: Weiß am Zug“ ein-/ausschalten; <c>null</c> = unberührt.</summary>
    public bool? AllWhiteToMove { get; set; }
    /// <summary>Stand, auf dem der Client gearbeitet hat; abweichend → 409 <c>worksheet_conflict</c>. <c>null</c> = ohne Prüfung.</summary>
    public int? BaseVersion { get; set; }
}

/// <summary>Überschrift/Begleittext/Ausrichtung einer Aufgabe ändern (nur gesetzte Felder wirken).</summary>
public class UpdateWorksheetItemDto
{
    [MaxLength(200)]
    public string? Heading { get; set; }
    [MaxLength(2000)]
    public string? Text { get; set; }
    public string? Orientation { get; set; }
    /// <summary>Aufgabe aus- (<c>true</c>) bzw. einschalten; <c>null</c> = unberührt.</summary>
    public bool? IsDisabled { get; set; }
    /// <summary>Stand des Blatts, auf dem der Client gearbeitet hat; abweichend → 409. <c>null</c> = ohne Prüfung.</summary>
    public int? BaseVersion { get; set; }
}

/// <summary>Neue Reihenfolge: die Item-IDs des Blatts in der gewünschten Abfolge.</summary>
public class ReorderWorksheetDto
{
    public List<int> ItemIds { get; set; } = new();
    /// <summary>Stand des Blatts, auf dem der Client gearbeitet hat; abweichend → 409. <c>null</c> = ohne Prüfung.</summary>
    public int? BaseVersion { get; set; }
}

/// <summary>Antwort nach einer Änderung an einer Aufgabe: die Aufgabe und der neue Stand des Blatts.</summary>
public class WorksheetItemUpdateResultDto : WorksheetItemDto
{
    public int SheetVersion { get; set; }
}

/// <summary>Mitbearbeiter hinzufügen (beliebige RookHub-Nutzer, nicht nur Freunde).</summary>
public class AddWorksheetCollaboratorsDto
{
    [Required, MaxLength(50)]
    public List<int> UserIds { get; set; } = new();
}

/// <summary>Ein Mitbearbeiter des Blatts (gleiche Form wie die Empfänger beim Kurs-/Repertoire-Teilen).</summary>
public class WorksheetCollaboratorDto
{
    public int UserId { get; set; }
    public string Username { get; set; } = string.Empty;
    public string? DisplayName { get; set; }
    public DateTime SharedAt { get; set; }
}

/// <summary>Ergebnis des Hinzufügens: wie viele neu, wer übersprungen wurde (self / not_found / duplicate).</summary>
public class AddWorksheetCollaboratorsResultDto
{
    public int Shared { get; set; }
    public List<WorksheetCollaboratorSkipDto> Skipped { get; set; } = new();
}

public class WorksheetCollaboratorSkipDto
{
    public int UserId { get; set; }
    public string Reason { get; set; } = string.Empty;
}

/// <summary>Ein geteiltes Aufgabenblatt, wie es OHNE Anmeldung hinter dem Link steht.</summary>
public class SharedWorksheetDto
{
    public string Name { get; set; } = string.Empty;
    /// <summary>Brett-Thema des Blatts (wie auf dem Ausdruck); die Beschreibung bleibt privat.</summary>
    public string? BoardTheme { get; set; }
    /// <summary>„Alle Stellungen: Weiß am Zug“ — die Löseseite spiegelt Schwarz-am-Zug-Stellungen wie der Ausdruck.</summary>
    public bool AllWhiteToMove { get; set; }
    public List<SharedWorksheetItemDto> Items { get; set; } = new();
}

/// <summary>Eine Aufgabe des geteilten Blatts — Stellung, Worte, Lösung; keine Besitzer-Daten.</summary>
public class SharedWorksheetItemDto
{
    public string Fen { get; set; } = string.Empty;
    public string Orientation { get; set; } = "white";
    public string Heading { get; set; } = string.Empty;
    public string Text { get; set; } = string.Empty;
    /// <summary>Lösung ab der Stellung (UCI); leer = die Aufgabe ist nur zum Rechnen.</summary>
    public string SolutionMoves { get; set; } = string.Empty;
}

/// <summary>Antwort auf „Teilen einschalten": das Token des öffentlichen Links.</summary>
public class WorksheetShareDto
{
    public string? ShareToken { get; set; }
}
