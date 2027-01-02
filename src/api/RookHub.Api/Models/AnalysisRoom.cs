namespace RookHub.Api.Models;

/// <summary>
/// Raum „Gemeinsam analysieren“ (1.079.0, <c>docs/api/analyseraeume.md</c>): mehrere Personen analysieren über einen Link
/// dieselbe Stellung. Der Zugbaum ist für alle gleich (<see cref="TreeJson"/> in der flachen Form des Analyse-Verlaufs,
/// <c>AnalysisTreeDto</c> — trägt schon Stern, Symbol, Bewertung und Kommentar, damit spätere Ausbaustufen ohne Umbau
/// dazukommen). Jede Änderung erhöht <see cref="Version"/>; offene Ströme bekommen sie als nummeriertes Ereignis.
/// Bearbeiten darf das Konto des Erstellers oder wer den Bearbeitungsschlüssel kennt (nur sein Hash steht hier); ohne
/// Schlüssel nur zusehen. Wer gerade im Raum ist, steht NICHT hier, sondern nur im Speicher der API.
/// Räume MIT Besitzer-Konto bleiben dauerhaft (1.103.0, „Meine Analyseräume“), bis der Besitzer sie löscht oder das Konto
/// gelöscht wird; Gast-Räume verfallen nach <c>Retention:AnalysisRoomDays</c> (7) ohne Aktivität.
/// </summary>
public class AnalysisRoom
{
    public int Id { get; set; }
    /// <summary>Kurze, unratbare Kennung im Link (10 Zeichen base62, ~59 bit).</summary>
    public string Token { get; set; } = string.Empty;
    /// <summary>Angemeldeter Ersteller (darf ohne Schlüssel bearbeiten und den Modus umstellen); Gäste: <c>null</c>.</summary>
    public int? OwnerUserId { get; set; }
    /// <summary>Name des Raums (1.103.0), beim Eröffnen vom Einstieg vorgeschlagen („Weiß – Schwarz, Datum“ …), umbenennen darf
    /// das Besitzer-Konto; <c>null</c> = ältere Räume ohne Namen. Höchstens <c>AnalysisRoomService.MaxTitleLength</c> Zeichen.</summary>
    public string? Title { get; set; }
    /// <summary>SHA-256 (hex) des Bearbeitungsschlüssels.</summary>
    public string EditKeyHash { get; set; } = string.Empty;
    /// <summary>Ausgangsstellung des Baums.</summary>
    public string StartFen { get; set; } = string.Empty;
    /// <summary>Zugbaum als JSON (<c>AnalysisTreeDto</c>, flach), schon geprüft: jeder Zug ist in seiner Stellung legal.</summary>
    public string TreeJson { get; set; } = "{}";
    /// <summary>Fortlaufende Nummer der letzten Änderung (Baum, Stellung, Modus, Leiter) — zugleich die SSE-Ereignis-Id.</summary>
    public int Version { get; set; }
    /// <summary>„free“ (jeder bewegt sich selbst, wer will folgt dem Leiter) oder „shared“ (gemeinsames Brett).</summary>
    public string Mode { get; set; } = "free";
    /// <summary>Engine-Stufe für Nicht-Leiter (Phase 3, 1.085.0): „free“, „eval“ (nur „Bewertung zeigen“) oder „off“. Eine
    /// Anzeigeregel für Training („erst selbst denken“), kein Schutz gegen Schummeln.</summary>
    public string EngineMode { get; set; } = "free";
    /// <summary>Regeln des Raums (<c>RoomRules</c>): wie die Leitung wechselt, ob die anderen folgen, wer schreibt.</summary>
    public string LeadRule { get; set; } = "take";
    public string FollowRule { get; set; } = "free";
    public string WriteRule { get; set; } = "link";
    /// <summary>Hauptlinie beim Eröffnen (UCI, durch Leerzeichen), wenn der Raum von einer Seite mit eigener Analyse kommt: dort legt
    /// der Besitzer am Ende ab, was er übernimmt. <c>null</c> = sonst (Übernahme als eigener Eintrag im Verlauf).</summary>
    public string? SourceLine { get; set; }
    /// <summary>Teilnehmer-Kennung des Leiters (vom Browser erzeugt); <c>null</c> = keiner.</summary>
    public string? LeaderId { get; set; }
    /// <summary>Gemeinsame Stellung des Raums als UCI-Weg, durch Leerzeichen getrennt („“ = Ausgangsstellung): im freien
    /// Modus die des Leiters (ihr folgt, wer „Folgen“ an hat), im gemeinsamen Brett die aller.</summary>
    public string PositionPath { get; set; } = string.Empty;
    /// <summary>Anmerkungen außerhalb des Baums (Phase 2, 1.084.0): Kommentare mit Autor und Zeit, Formen je Teilnehmer und
    /// Knoten, feste Farbe je Teilnehmer — JSON von <c>RoomNotes</c>; <c>null</c> = noch keine.</summary>
    public string? NotesJson { get; set; }
    /// <summary>Bytes von <see cref="TreeJson"/> und <see cref="NotesJson"/> zusammen (UTF-8), bei jedem Speichern mitgeführt —
    /// für die Obergrenzen (<c>AnalysisRoomLimits</c>), ohne die großen Spalten zu lesen. 0 = Raum von vor der Spalte, der
    /// Aufräumlauf trägt den Wert nach.</summary>
    public int SizeBytes { get; set; }
    /// <summary>Name dessen, der zuletzt gezogen hat („X hat gezogen“).</summary>
    public string? LastMoveBy { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    /// <summary>Letzte Änderung oder letzter Beitritt (höchstens stündlich nachgeführt) — Grundlage der Frist.</summary>
    public DateTime LastActivityAt { get; set; } = DateTime.UtcNow;
}
