using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Repertoires;

/// <summary>Ein Intervall-Eintrag der SR-Leiter: Zahlenwert + Einheit ("h" Stunden, "d" Tage,
/// "w" Wochen, "mo" Monate = 30 Tage). Wird serverseitig in Stunden umgerechnet.</summary>
public record SrLevelDto(double Value, string Unit);

/// <summary>SR-Zustand EINER Repertoire-Linie (an das Frontend geliefert). Level 0 = neu/nie geübt.</summary>
public record LineStateDto(
    string LineKey,
    int Level,
    int Reps,
    int Lapses,
    DateTime DueAt,
    DateTime? LastReviewedAt,
    bool InPool,
    bool Paused)
{
    /// <summary>Niedrigste Stufe und früheste Fälligkeit der Stellungen dieser Linie; <c>null</c> = es gilt der Stand der Linie.</summary>
    public int? PositionLevel { get; init; }
    public DateTime? PositionDueAt { get; init; }
}

/// <summary>Lernstand einer Stellung samt eigenem Zug (UCI), über alle Repertoires des Nutzers.</summary>
public record PositionStateDto(string Fen, string Move, int Level, DateTime DueAt);

/// <summary>Ein eigener Zug der geübten Linie. Der Trainer schickt alle, auch die nicht abgefragten (<c>keep</c>).</summary>
public class PositionReviewDto
{
    /// <summary>Stellung vor und nach dem Zug; gezählt werden Brett, Zugrecht und Rochade.</summary>
    [Required, MaxLength(90)]
    public string Fen { get; set; } = string.Empty;
    [Required, MaxLength(90)]
    public string After { get; set; } = string.Empty;
    [Required, RegularExpression("^[a-h][1-8][a-h][1-8][qrbn]?$")]
    public string Move { get; set; } = string.Empty;
    /// <summary><c>correct</c>, <c>hinted</c>, <c>wrong</c> oder <c>keep</c>. Die ersten beiden nur für fällige Stellungen.</summary>
    [Required, RegularExpression("^(correct|hinted|wrong|keep)$")]
    public string Result { get; set; } = "keep";
    /// <summary>Stand, von dem aus gewertet wird, wenn die Stellung noch keinen eigenen hat (aus ihren Linien); 0 = keiner.</summary>
    [Range(0, 9)]
    public int Level { get; set; }
    public DateTime? DueAt { get; set; }
}

/// <summary>Anderes eigenes Repertoire, das einen Zug in dieser Stellung vorsieht; <c>Name = null</c> = keines.</summary>
public record MoveElsewhereDto(string? Name);

/// <summary>
/// Deckel für die Linien-Schlüssel-Listen des Repertoire-Trainers (promote/pause/make-due/reset-lines): höchstens
/// <see cref="MaxKeys"/> Einträge, jeder höchstens <see cref="MaxKeyLength"/> Zeichen (= Spalte
/// <c>RepertoireCardState.CardKey</c>). Ohne Deckel baute ein 15-MB-Rumpf ein SQL-IN mit
/// Hunderttausenden Werten und (promote/pause) ebenso viele INSERTs; ein überlanger Schlüssel endete als
/// 500 an der Spaltenlänge. Leere/Whitespace-Einträge bleiben erlaubt — der Dienst filtert sie wie bisher.
/// </summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class LineKeyListAttribute : ValidationAttribute
{
    /// <summary>Wie <c>RepertoireLineSource.MaxGamesPerUser</c>: mehr Linien hat kein reales Repertoire —
    /// „ganzer Kurs" schickt alle Schlüssel eines Repertoires in einem Aufruf.</summary>
    public const int MaxKeys = 20_000;
    public const int MaxKeyLength = 120;

    /// <summary>Mindestens ein nicht-leerer Schlüssel verlangt (reset-lines): eine leere Liste ist dort ein Fehler.</summary>
    public bool RequireAny { get; set; }

    protected override ValidationResult? IsValid(object? value, ValidationContext validationContext)
    {
        if (value is not IReadOnlyCollection<string?> keys) return ValidationResult.Success;   // null meldet [Required]
        if (keys.Count > MaxKeys)
            return new ValidationResult($"At most {MaxKeys} line keys per request.");
        if (keys.Any(k => k is { Length: > MaxKeyLength }))
            return new ValidationResult($"A line key must not exceed {MaxKeyLength} characters.");
        if (RequireAny && keys.All(string.IsNullOrWhiteSpace))
            return new ValidationResult("At least one line key is required.");
        return ValidationResult.Success;
    }
}

/// <summary>Nimmt einen Satz Linien in den Übungspool auf (Learn/manuell) — sofort fällig. Für
/// „ganzer Kurs"/„Kapitel" schickt das Frontend die jeweiligen Linien-Schlüssel.</summary>
public class PromoteLinesRequest
{
    [Required, LineKeyList]
    public List<string> LineKeys { get; set; } = new();
    /// <summary>Die Linien wurden eben gelernt (nicht nur aufgenommen): das zählt als geübt.</summary>
    public bool Learned { get; set; }
}

/// <summary>Pausiert/aktiviert einen Satz Linien (Kapitel = alle seine Linien-Schlüssel).</summary>
public class SetPausedRequest
{
    [Required, LineKeyList]
    public List<string> LineKeys { get; set; } = new();
    public bool Paused { get; set; }
}

/// <summary>Macht einen Satz Linien sofort fällig (und hebt eine Pause auf). Leere Liste = ganzer Kurs.</summary>
public class MakeDueRequest
{
    [LineKeyList]
    public List<string> LineKeys { get; set; } = new();
}

/// <summary>Setzt den Fortschritt eines Satzes Linien zurück (Kapitel = alle seine Linien-Schlüssel). Eine leere Liste
/// wird abgelehnt — sie hieße bei make-due „ganzer Kurs", hier ginge damit der ganze Fortschritt verloren.</summary>
public class ResetLinesRequest
{
    [Required, LineKeyList(RequireAny = true)]
    public List<string> LineKeys { get; set; } = new();
}

/// <summary>Ergebnis einer geübten Linie: korrekt (alle Züge richtig; geduldete zählen neutral) →
/// +1 Stufe, sonst zurück auf Stufe 1.</summary>
public class LineReviewRequest
{
    [Required, MaxLength(120)]
    public string LineKey { get; set; } = string.Empty;

    /// <summary>Optionales Anzeige-Label der Linie (White-Header).</summary>
    [MaxLength(120)]
    public string Label { get; set; } = string.Empty;

    public bool Correct { get; set; }

    /// <summary>Fehlerfrei, aber mit Tipp (Trainer-Knopf 💡, 0.886.0): die Karte rückt NICHT vor (Stufe bleibt, mindestens 1),
    /// wird nach dem Intervall ihrer Stufe wieder fällig; weder Wiederholung noch Fehlversuch. Ohne Wirkung bei <c>Correct = false</c>.</summary>
    public bool Hinted { get; set; }

    /// <summary>Die eigenen Züge der Linie mit ihrem Urteil; ohne sie wird nur die Linie gewertet (ältere Oberfläche).</summary>
    [MaxLength(300)]
    public List<PositionReviewDto>? Positions { get; set; }
}

/// <summary>Effektive SR-Konfiguration für ein Repertoire: die tatsächlich wirksamen Intervalle
/// plus die globalen Nutzer-Defaults und der optionale pro-Repertoire-Override (null = keiner),
/// damit das Frontend beide bearbeiten kann.</summary>
public record SrConfigDto(
    List<SrLevelDto> Effective,
    List<SrLevelDto> User,
    List<SrLevelDto>? Repertoire,
    string Source)   // "repertoire" | "user" | "default"
{
    /// <summary>Reihenfolge der Linien im Trainer, die DIESER Nutzer für dieses Repertoire gewählt hat (0.996.0) — einer
    /// der Werte aus <c>RepertoireLineOrders.All</c>; <c>null</c> = nichts gewählt (das Frontend nimmt die Vorgabe
    /// bzw. den alten Geräte-Schalter „Häufigste zuerst“).</summary>
    public string? LineOrder { get; init; }

    /// <summary>Das Repertoire hat einen gespeicherten Gegner („Prep: …“, <c>Repertoire.OpponentJson</c>) — nur dann bietet
    /// die Auswahl der Reihenfolge den Wert <c>opponent</c> („Nach dem Gegner“) an (0.999.3).</summary>
    public bool HasOpponent { get; init; }

    /// <summary>Eigene Trainingsfarbe je Kapitel (Kapitelname → <c>w</c>/<c>b</c>, <c>auto</c> = ausdrücklich zurückgesetzt), die DIESER Nutzer gesetzt hat
    /// (1.020.2) — schlägt die Auto-Erkennung. Vorher nur im localStorage des Geräts.</summary>
    public Dictionary<string, string>? ChapterColors { get; init; }

    /// <summary>Kapitel, die beim Lernen ausgelassen werden (Wahl DIESES Nutzers); <c>null</c> = keine.</summary>
    public List<string>? SkippedChapters { get; init; }

    /// <summary>Entscheidungen zwischen mehreren eigenen Zügen (DIESES Nutzers); <c>null</c> = keine.</summary>
    public RepertoireDecisionsDto? Decisions { get; init; }

    /// <summary>Festgelegte Farbe des Repertoires (<c>w</c>/<c>b</c>), <c>null</c> = automatisch.</summary>
    public string? RepertoireColor { get; init; }
}

/// <summary>Eigene Trainingsfarben je Kapitel setzen (zusammengeführt mit den gespeicherten: übergebene Kapitel
/// überschreiben, die übrigen bleiben).</summary>
public class SetChapterColorsRequest
{
    [Required]
    public Dictionary<string, string> Colors { get; set; } = new();
}

/// <summary>Setzt die beim Lernen ausgelassenen Kapitel (ersetzt die gespeicherte Liste; leer = alle Kapitel lernen).</summary>
public class SetSkippedChaptersRequest
{
    [Required]
    public List<string> Chapters { get; set; } = new();
}

/// <summary>Was der Nutzer spielt, wo das Repertoire mehrere eigene Züge hat (ersetzt die gespeicherten Entscheidungen).</summary>
public class RepertoireDecisionsDto
{
    /// <summary>Stellung (Farbe, Brett, Zugrecht, Rochade) → gewählte Züge in UCI, mit Leerzeichen getrennt; leer = ausdrücklich alle lernen.</summary>
    [Required]
    public Dictionary<string, string> Choices { get; set; } = new();

    /// <summary>Einzelne Linien (Schlüssel wie beim Lernstand) abweichend davon: <c>true</c> = trotzdem lernen, <c>false</c> = ruht.</summary>
    [Required]
    public Dictionary<string, bool> Lines { get; set; } = new();
}

/// <summary>Einzelne Entscheidungen ändern; <c>null</c> = aufheben. Alles übrige bleibt.</summary>
public class PatchDecisionsRequest
{
    [Required]
    public Dictionary<string, string?> Choices { get; set; } = new();
}

/// <summary>Setzt die Reihenfolge der Linien im Trainer für den anfragenden Nutzer und dieses Repertoire.</summary>
public class SetLineOrderRequest
{
    /// <summary>Einer der Werte aus <c>RepertoireLineOrders.All</c>; alles andere → 400. <c>opponent</c> nur für ein
    /// Repertoire mit gespeichertem Gegner.</summary>
    [Required, MaxLength(20)]
    public string Order { get; set; } = string.Empty;
}

/// <summary>Setzt Intervalle. Bei null wird der (pro-Repertoire) Override gelöscht bzw. für die
/// globale Route auf die Defaults zurückgesetzt.</summary>
public class SetSrConfigRequest
{
    public List<SrLevelDto>? Levels { get; set; }
}
