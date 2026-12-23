using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RookHub.Api.Models;

public class RepertoireFile
{
    public int Id { get; set; }

    public int RepertoireId { get; set; }
    public Repertoire Repertoire { get; set; } = null!;

    [Required, MaxLength(255)]
    public string FileName { get; set; } = string.Empty;

    /// <summary>Marker der modernen Chessable-Quelle (piratechess ≥ v1.0.39): jede Linie trägt ihre oid. Die
    /// Dienste fragen ihn über <c>StaleContentRule.ModernMarker</c> (= diese Konstante).</summary>
    public const string ChessableOidMarker = "[ChessableOid";

    private string _pgnContent = string.Empty;

    /// <summary>Der PGN-Text. Wer ihn SETZT, setzt <see cref="HasChessableOid"/> mit — EF liest beim Laden über das
    /// Feld <c>_pgnContent</c> (Feldzugriff), dort läuft keine Suche.</summary>
    [Column(TypeName = "LONGTEXT")]
    public string PgnContent
    {
        get => _pgnContent;
        set
        {
            _pgnContent = value ?? string.Empty;
            HasChessableOid = _pgnContent.Contains(ChessableOidMarker, StringComparison.Ordinal);
        }
    }

    /// <summary>
    /// Trägt <see cref="PgnContent"/> den <see cref="ChessableOidMarker"/>? Gespeichert statt per SQL-<c>LIKE</c>
    /// gefragt: Repertoire-Liste und Aktualisieren-Status suchten den Marker bei JEDEM Aufruf im Text aller
    /// veralteten Dateien — Prod 30.11.2026: 180 Dateien / 222 MB je Nutzer, 243 / 310 MB in der Admin-Sicht, bei
    /// 4 GB Pufferpool und 38 GB Daten meist von der Platte: 0,5–4,5 s für die Liste, 14,7 s für den Status.
    /// Gepflegt im Setter von <see cref="PgnContent"/> (eine Stelle, keine Pflege je Schreibstelle); den Altbestand
    /// füllt die Migration <c>RepertoireFileHasChessableOid</c>.
    /// </summary>
    public bool HasChessableOid { get; set; }

    /// <summary>Die Datei mit den eigenen Zügen des Nutzers. Kein Kursweg ersetzt, ergänzt, bereinigt oder löscht sie, und
    /// sie allein lässt ein Repertoire nicht als veraltet gelten.</summary>
    public bool IsOwnLines { get; set; }

    public long FileSize { get; set; }

    /// <summary>
    /// Zwischenspeicher der <c>[ChessableOid "…"]</c>-Kennungen dieses PGN, zeilenweise.
    /// <c>null</c> = noch nicht ermittelt. Existiert, weil das Extension-Overlay bei JEDEM Poll
    /// wissen muss, welche Linien schon importiert sind — dafür wurde bisher das vollständige
    /// PGN geladen und per Regex durchsucht, im Request-Pfad.
    /// </summary>
    public string? ChessableOidsCache { get; set; }

    /// <summary>
    /// Länge des PGN, aus dem <see cref="ChessableOidsCache"/> stammt. Weicht sie von der
    /// aktuellen ab, ist der Zwischenspeicher veraltet und wird neu aufgebaut. BEWUSST so und
    /// nicht per Pflege an jeder Schreibstelle: wird eine davon übersehen, zeigte das Overlay
    /// sonst dauerhaft falsche Haken. Der Chessable-Cache wächst nur, eine Änderung bei exakt
    /// gleicher Länge kann es dort nicht geben.
    /// Randfall: Der Vergleich läuft in SQL über CHAR_LENGTH, in C# über string.Length — bei
    /// Zeichen außerhalb der Basic Multilingual Plane (Emoji in einem Kommentar) zählen die
    /// beiden unterschiedlich. Folge ist dann nur, dass der Zwischenspeicher dauerhaft als
    /// veraltet gilt und das alte Verhalten greift; falsche Kennungen entstehen nicht.
    /// </summary>
    public int? ChessableOidsPgnLength { get; set; }
    /// <summary>
    /// Regelstand der Altlasten-Bereinigung (<see cref="Services.RepertoirePgnCleanup.CurrentVersion"/>), den diese
    /// Datei zuletzt durchlaufen hat; 0 = noch nie. Der Start-Job prüft nur Dateien darunter — sonst läse jeder
    /// Neustart alle Chessable-PGNs (Prod: ~250 MB).
    /// </summary>
    public int CleanupVersion { get; set; }
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
}
