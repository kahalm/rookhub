using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Ein AUFGABENBLATT: eine benannte, sortierte Sammlung von Stellungen, die man ausdruckt
/// (6/4/2 Diagramme je A4-Seite, Platz für die Lösung).
///
/// <para>Jeder Nutzer hat genau EIN Blatt mit <see cref="IsClipboard"/> — die „Zwischenablage":
/// der Sammelkorb, in dem alles landet, was man unterwegs an ein Aufgabenblatt schickt (Kapitel,
/// markierte Linien, das zuletzt gelöste Puzzle). Aus der Zwischenablage wird per „Als Aufgabenblatt
/// speichern" ein benanntes Blatt — die Stellungen WANDERN dabei mit, die Ablage ist danach wieder
/// leer und frei fürs nächste Blatt.</para>
/// </summary>
public class Worksheet
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser User { get; set; } = null!;

    /// <summary>Name des Blatts; bei der Zwischenablage leer (die heißt in der UI übersetzt).</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>Die eine Zwischenablage des Nutzers (Sammelkorb) — nicht löschbar, nur leerbar.</summary>
    public bool IsClipboard { get; set; }

    /// <summary>Diagramme je A4-Seite: 1, 2, 4, 6 (Standard), 8, 9, 12 oder 16 — weniger = mehr Platz für Text und Lösung.</summary>
    public int PerPage { get; set; } = 6;

    /// <summary>
    /// Brett-Thema für Ausdruck und geteiltes Blatt (<c>bw</c>, <c>bwgray</c>, <c>brown</c> …);
    /// <c>null</c> = Standard (Schwarzweiß-Schraffur, entscheidet das Frontend).
    /// </summary>
    [MaxLength(16)]
    public string? BoardTheme { get; set; }

    /// <summary>
    /// Notiz NUR für den Besitzer (z. B. „Aus Kurs „…“ (#452), Kapitel „…““) — steht weder auf dem
    /// Ausdruck noch auf der geteilten Seite.
    /// </summary>
    [MaxLength(2000)]
    public string? Description { get; set; }

    /// <summary>
    /// Themen des Blatts als CSV (<c>backRankMate,fork,Turmendspiel</c>) — wonach man ein altes
    /// Blatt wiederfindet. Vorgeschlagen werden die Themen der enthaltenen Aufgaben
    /// (<see cref="WorksheetItem.SourceThemes"/>), eigene Wörter sind erlaubt: ein Trainer sortiert
    /// nach „U12 Mittwoch", nicht nur nach Lichess-Schlagworten.
    /// </summary>
    [MaxLength(300)]
    public string Themes { get; set; } = string.Empty;

    /// <summary>
    /// Token des öffentlichen Links (<c>/w/{token}</c>) — <c>null</c> = nicht geteilt. Wer den Link
    /// hat, darf das Blatt OHNE Anmeldung durchspielen; auf dem Ausdruck steht er als QR-Code.
    /// Teilen aus- und wieder einschalten erzeugt ein NEUES Token (alte Ausdrucke laufen ins Leere —
    /// genau dafür ist das Abschalten da).
    /// </summary>
    [MaxLength(32)]
    public string? ShareToken { get; set; }

    /// <summary>
    /// Darstellung „Alle Stellungen: Weiß am Zug“ (1.143.0): Stellungen mit Schwarz am Zug werden in Ansicht, Druck und
    /// auf der Löseseite FARBGESPIEGELT gezeigt (Brett senkrecht gespiegelt + Farben getauscht, Lösung mitgespiegelt).
    /// Gespeichert bleibt die Original-FEN; gespiegelt wird nur im Frontend (<c>shared/chess/color-mirror.ts</c>).
    /// </summary>
    public bool AllWhiteToMove { get; set; }

    /// <summary>Wann der Link erzeugt wurde (<c>null</c> = nie/nicht mehr geteilt).</summary>
    public DateTime? SharedAt { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>
    /// Änderungszähler (1.144.0): jede Änderung am Blatt oder an seinen Aufgaben zählt ihn um eins hoch. Wer
    /// überschreiben würde (Blatt-Felder, Begleittext, Reihenfolge, Leeren), schickt den Stand mit, auf dem er
    /// gearbeitet hat; passt er nicht, hat ein Mitbearbeiter dazwischen geändert → 409 statt stillem Überschreiben.
    /// </summary>
    public int Version { get; set; }

    public List<WorksheetItem> Items { get; set; } = new();

    /// <summary>Mitbearbeiter: dürfen das Blatt bearbeiten, erweitern und drucken wie der Besitzer (1.144.0).</summary>
    public List<WorksheetCollaborator> Collaborators { get; set; } = new();
}

/// <summary>
/// Ein Nutzer, mit dem der Besitzer sein Blatt zum MITBEARBEITEN teilt (1.144.0) — anders als der öffentliche Link
/// (<see cref="Worksheet.ShareToken"/>, nur Lösen) darf er Stellungen hinzufügen, ordnen, entfernen, Texte ändern und
/// drucken. Löschen des Blatts, der öffentliche Link und die Liste der Mitbearbeiter bleiben beim Besitzer; die
/// Besitzer-Notiz (<see cref="Worksheet.Description"/>) sieht er nicht.
/// </summary>
public class WorksheetCollaborator
{
    public int Id { get; set; }

    public int WorksheetId { get; set; }
    public Worksheet Worksheet { get; set; } = null!;

    public int UserId { get; set; }
    public AppUser User { get; set; } = null!;

    public DateTime AddedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Woher eine Stellung auf dem Blatt stammt — nur Herkunftsvermerk (Rücksprung in den Kurs).</summary>
public enum WorksheetItemSource
{
    /// <summary>Von Hand eingegeben (FEN eingefügt).</summary>
    Manual = 0,
    /// <summary>Standard-/Endlos-Puzzle (<c>Puzzles.Id</c>).</summary>
    Standard = 1,
    /// <summary>Kurs-/Buch-Linie (<c>BookPuzzles.Id</c>).</summary>
    Book = 2,
}

/// <summary>
/// Eine Aufgabe auf dem Blatt. Die Stellung ist als FEN AUSGESCHRIEBEN und damit unabhängig von
/// ihrer Quelle: ein neu importierter Kurs, ein gelöschtes Puzzle oder eine umsortierte Linie
/// ändern ein einmal zusammengestelltes Blatt nicht mehr. <see cref="Source"/>/<see cref="SourceId"/>
/// sind reiner Herkunftsvermerk (kein FK, bewusst) — für „im Kurs nachsehen".
/// </summary>
public class WorksheetItem
{
    public int Id { get; set; }

    public int WorksheetId { get; set; }
    public Worksheet Worksheet { get; set; } = null!;

    /// <summary>Position auf dem Blatt (aufsteigend, Lücken erlaubt — die Reihenfolge zählt, nicht der Wert).</summary>
    public int SortOrder { get; set; }

    /// <summary>Die gefragte Stellung (Vorspielzüge sind eingerechnet).</summary>
    public string Fen { get; set; } = string.Empty;

    /// <summary>Brett-Ausrichtung beim Druck: <c>white</c> oder <c>black</c> (Sicht des Lösenden).</summary>
    public string Orientation { get; set; } = "white";

    /// <summary>Überschrift über dem Diagramm (vom Nutzer gesetzt; leer = keine).</summary>
    public string Heading { get; set; } = string.Empty;

    /// <summary>Begleittext unter dem Diagramm (vom Nutzer gesetzt; leer = keiner).</summary>
    public string Text { get; set; } = string.Empty;

    /// <summary>
    /// Die LÖSUNG ab dieser Stellung als UCI-Halbzüge (<c>e2e4 e7e5 …</c>, Gegnerzüge eingeschlossen);
    /// leer = keine bekannt (von Hand eingefügte FEN). Sie wird beim Senden aus der Quelllinie
    /// mitgeschrieben, damit das geteilte Blatt LÖSBAR ist statt nur ansehbar — und damit es das
    /// bleibt, wenn der Kurs sich ändert.
    /// </summary>
    [MaxLength(1000)]
    public string SolutionMoves { get; set; } = string.Empty;

    public WorksheetItemSource Source { get; set; } = WorksheetItemSource.Manual;

    /// <summary>ID in der zur <see cref="Source"/> passenden Tabelle; <c>null</c> bei Handeingabe.</summary>
    public int? SourceId { get; set; }

    /// <summary>
    /// Themen des Quell-Puzzles beim Senden (leerzeichengetrennt, wie <c>Puzzles.Themes</c>/
    /// <c>BookPuzzles.Tags</c>). NICHT vom Nutzer gepflegt und nirgends angezeigt — daraus schlägt
    /// der Editor die Themen des BLATTS vor („Gabel (3), Grundreihenmatt (5)").
    /// </summary>
    [MaxLength(200)]
    public string SourceThemes { get; set; } = string.Empty;

    /// <summary>Kurs/Buch der Herkunft (nur bei <see cref="WorksheetItemSource.Book"/>) — für den Rücksprung.</summary>
    public int? BookId { get; set; }

    /// <summary>
    /// Stammt aus einer INFO-Linie des Kurses (<c>BookPuzzle.IsInfoOnly</c>: Erklärdiagramm, keine Frage).
    /// Wandert beim Senden mit (Kursreihenfolge bleibt vollständig), startet aber <see cref="IsDisabled"/>.
    /// </summary>
    public bool IsInfoLine { get; set; }

    /// <summary>
    /// Ausgeschaltet: bleibt in der Bearbeitung sichtbar (ausgegraut), fehlt aber im Druck und auf der
    /// geteilten Seite. Info-Linien starten so; einzeln oder alle zusammen einschaltbar.
    /// </summary>
    public bool IsDisabled { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
